import { useEffect, useId, useState, type KeyboardEvent } from 'react';
import {
  APPROVAL_LEVELS,
  BOT_ABOUT_MAX,
  BOT_AVATARS,
  BOT_DESCRIPTION_MAX,
  BOT_ENGINE_CHOICES,
  INSTALLED_ONLY_ENGINES,
  BOT_FALLBACKS_MAX,
  BOT_NAME_MAX,
  BOT_PACK_TITLE_MAX,
  BOT_ROLE_PROMPT_MAX,
  MAX_BOTS,
  type ApprovalLevel,
  type BotAvatar,
  type BotEngineChoice,
  type BotSummary,
  type MajarraBridge,
  API_ENGINE_IDS,
  type ApiEngineId,
} from '../bridge';
import { ENGINE_NAME } from './engineNames';
import { installedEngines } from '../engines/api';
import { PcAppsSection } from '../pc/PcAppsSection';
import { BotFilesSection } from './BotFilesSection';
import { MachinePicker } from '../settings/MachinePicker';
import { fillTemplate } from '../galaxy/model';
import { RunCostLine, useEngineUsage } from '../usage/RunCostLine';
import { useT, type MessageKey } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { Planet } from '../planets/Planet';
import { useReducedMotion } from '../motion/reducedMotion';
import { SuhailNote } from '../states/SuhailNote';
import { createBot, deleteBot, draftBotFromWords, exportBotPack, updateBot } from './api';
import { BotPackImport, packErrorKey } from './BotPackImport';
import { BotTitle } from './BotTitle';
import { Choice, ChoiceRow, EditorPart, EditorSheet, FieldCount, useSheetFocus } from './EditorSheet';
import { PlanRoom, usePlans } from './PlanRoom';
import { useHiddenBots } from '../shell/hiddenBots';
import {
  botSpendsMoney,
  createPayload,
  draftFor,
  draftProblems,
  ENGINE_OWN_MODEL,
  fromSuggestion,
  isApiEngineChoice,
  modelChoicesFor,
  offersPlanSpread,
  pickedModel,
  patchFor,
  runsOnPlan,
  settleCap,
  spendsMoney,
  withEngine,
  type BotDraft,
  type DraftProblem,
  type FallbackDraft,
  type ModelChoice,
  type ToneChoice,
} from './draft';

export const PLANET_NAME: Readonly<Record<BotAvatar, MessageKey>> = {
  sky: 'planetSky',
  oasis: 'planetOasis',
  rose: 'planetRose',
  gold: 'planetGold',
  ember: 'planetEmber',
  violet: 'planetViolet',
  silver: 'planetSilver',
  sulphur: 'planetSulphur',
};

const LOCAL_API_ENGINES: readonly ApiEngineId[] = ['ollama', 'lmstudio'];

/** One message for the cloud model APIs and one for the model servers on this PC (P3-F1). */
function apiEngineKeys(cloud: MessageKey, local: MessageKey): Record<ApiEngineId, MessageKey> {
  return Object.fromEntries(API_ENGINE_IDS.map((id) => [id, LOCAL_API_ENGINES.includes(id) ? local : cloud])) as Record<ApiEngineId, MessageKey>;
}

const isApiEngine = (e: BotEngineChoice): e is ApiEngineId => (API_ENGINE_IDS as readonly string[]).includes(e);
/** Coding agents that work in their own machine in the cloud, not on this PC (Devin). */
const CLOUD_AGENTS: readonly BotEngineChoice[] = ['devin'];

/** The engine pickers in four kinds, so 15 engines never sit in one row. */
const ENGINE_GROUPS: readonly { key: string; label: MessageKey; has: (e: BotEngineChoice) => boolean }[] = [
  { key: 'tools', label: 'botEngineGroupTools', has: (e) => !isApiEngine(e) && !CLOUD_AGENTS.includes(e) },
  { key: 'cloud', label: 'botEngineGroupCloud', has: (e) => CLOUD_AGENTS.includes(e) },
  { key: 'apis', label: 'botEngineGroupApis', has: (e) => isApiEngine(e) && !LOCAL_API_ENGINES.includes(e) },
  { key: 'local', label: 'botEngineGroupLocal', has: (e) => isApiEngine(e) && LOCAL_API_ENGINES.includes(e) },
];

/** What the model field says on each engine: Claude has aliases; the others take their default or a typed id. */
const MODEL_HINT: Readonly<Record<BotEngineChoice, MessageKey>> = {
  claude: 'botModelHint',
  codex: 'botModelHintCodex',
  copilot: 'botModelHintCopilot',
  opencode: 'botModelHintOpenCode',
  devin: 'botModelHintDevin',
  antigravity: 'botModelHintAntigravity',
  grok: 'botModelHintAgent',
  cursor: 'botModelHintAgent',
  ...apiEngineKeys('botModelHintApi', 'botModelHintLocal'),
};
const ENGINE_DEFAULT_MODEL: Readonly<Record<BotEngineChoice, MessageKey>> = {
  claude: 'modelDefault',
  codex: 'modelDefaultCodex',
  copilot: 'modelDefaultCopilot',
  opencode: 'modelDefaultOpenCode',
  devin: 'modelDefaultDevin',
  antigravity: 'modelDefaultAgent',
  grok: 'modelDefaultAgent',
  cursor: 'modelDefaultAgent',
  ...apiEngineKeys('modelDefaultApi', 'modelDefaultApi'),
};

const MODEL_LABEL: Readonly<Record<ModelChoice, MessageKey>> = {
  default: 'modelDefault',
  opus: 'modelOpus',
  sonnet: 'modelSonnet',
  haiku: 'modelHaiku',
  other: 'modelOther',
};

const APPROVAL: Readonly<Record<ApprovalLevel, { label: MessageKey; hint: MessageKey }>> = {
  ask_always: { label: 'approvalAskAlways', hint: 'approvalAskAlwaysHint' },
  ask_risky: { label: 'approvalAskRisky', hint: 'approvalAskRiskyHint' },
  just_do_it: { label: 'approvalJustDo', hint: 'approvalJustDoHint' },
};

const TONES: readonly { value: ToneChoice; label: MessageKey }[] = [
  { value: 'default', label: 'toneDefault' },
  { value: 'brief', label: 'toneBrief' },
];

const PROBLEM_TEXT: Readonly<Record<DraftProblem, MessageKey>> = {
  nameBlank: 'botNameBlank',
  nameUnsafe: 'botNameUnsafe',
  modelInvalid: 'botModelInvalid',
  budgetInvalid: 'botBudgetInvalid',
  fallbackInvalid: 'botFallbackInvalid',
  fallbackRepeat: 'botFallbackRepeat',
  lightInvalid: 'botLightInvalid',
  lightSame: 'botLightSame',
};

/** The first planet colour no live bot wears yet; with every colour taken, the next in order. */
export function freePlanet(bots: readonly BotSummary[]): BotAvatar {
  const used = new Set(bots.map((b) => b.avatar));
  return BOT_AVATARS.find((a) => !used.has(a)) ?? BOT_AVATARS[bots.length % BOT_AVATARS.length] ?? 'sky';
}

export type BotEditorDone =
  | { kind: 'created'; bot: BotSummary }
  | { kind: 'saved'; bot: BotSummary }
  | { kind: 'deleted'; bot: BotSummary; archived: boolean }
  /** P12-B13: a pack's bots were added, every one at Ask every time. */
  | { kind: 'imported'; title: string; bots: BotSummary[] }
  /** The bot was deleted elsewhere: the owner re-reads the list. */
  | { kind: 'gone' };

interface BotEditorProps {
  bridge: MajarraBridge;
  /** null: a new bot. */
  bot: BotSummary | null;
  /** Live bots now, for the count and the first free planet. */
  bots: readonly BotSummary[];
  /** Something changed in main; the owner refreshes its list. The page closes for every kind. */
  onDone: (done: BotEditorDone) => void;
  /** Asks the owner to unmount the sheet. Focus is already back on the opener (or the rail) by then. */
  onClose: () => void;
  /** Edit mode: start a new chat with this bot (the sheet closes first). */
  onNewChat?: (bot: BotSummary) => void;
  /** Dec 17 tidy-up: skills are listed in the Skills pop-up only; the editor links there. */
  onOpenSkills?: () => void;
}

/**
 * Bot editor (P2-F2): one page. The bot's planet, alive, with its name and the planet picker
 * beside it; then what it does, what it runs on and when to ask. "More options" folds the rest.
 * Create, edit, delete (a bot with chats is archived: they stay, it leaves its rooms). Mount it
 * only while open: it remembers what had focus and gives it back on close.
 */
export function BotEditor({ bridge, bot, bots, onDone, onClose, onNewChat, onOpenSkills }: BotEditorProps) {
  const t = useT();
  const still = useReducedMotion();
  const { sheet, opener, focusOn, giveBack } = useSheetFocus('name', '[data-bot-add]');
  const { hide: hideBot } = useHiddenBots();
  const ids = {
    title: useId(),
    name: useId(),
    nameHint: useId(),
    nameCount: useId(),
    nameError: useId(),
    avatar: useId(),
    role: useId(),
    roleHint: useId(),
    roleCount: useId(),
    modelOther: useId(),
    modelError: useId(),
    light: useId(),
    lightHint: useId(),
    lightError: useId(),
    fallbackHint: useId(),
    fallbackError: useId(),
    planSpreadHint: useId(),
    budget: useId(),
    budgetHint: useId(),
    budgetError: useId(),
    groupStart: useId(),
    groupWhat: useId(),
    groupRuns: useId(),
    groupAsk: useId(),
    groupBot: useId(),
    warning: useId(),
    full: useId(),
    confirm: useId(),
    describe: useId(),
    about: useId(),
    aboutHint: useId(),
    aboutCount: useId(),
    describeHint: useId(),
    drafted: useId(),
  };

  const [draft, setDraft] = useState<BotDraft>(() => draftFor(bot, freePlanet(bots)));
  /** Show field problems only once the person tried to save. */
  const [tried, setTried] = useState(false);
  // UX-13: budget, backups, tone and files wait under one "More options" fold.
  const [moreOpen, setMoreOpen] = useState(false);
  /** The name main refused as taken (BOT_NAME_TAKEN), until the name changes. */
  const [takenName, setTakenName] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<MessageKey | null>(null);
  const [confirming, setConfirming] = useState(false);
  /** P12-B10: the person's words for a new bot, and where the last draft came from. */
  const [description, setDescription] = useState('');
  const [drafting, setDrafting] = useState(false);
  const [pickedPlanet, setPickedPlanet] = useState(false);
  const [drafted, setDrafted] = useState<'model' | 'words' | null>(null);
  /** P3-F1: runs and cost per engine and model over the last 30 days, for the cost line. */
  const engineUsage = useEngineUsage(bridge);
  const plans = usePlans(bridge);
  /** P3-B6: engines offered only once installed that main found on PATH. */
  const [installed, setInstalled] = useState<readonly BotEngineChoice[]>([]);
  useEffect(() => {
    let live = true;
    void installedEngines(bridge).then((found) => {
      if (live) setInstalled(found);
    });
    return () => {
      live = false;
    };
  }, [bridge]);
  /** What the pickers offer: every engine, but an installed-only one only when found or already in use. */
  const inUse = new Set<BotEngineChoice>([
    ...(bot ? [bot.engine, ...bot.fallbacks.map((f) => f.engine)] : []),
    draft.engine,
    ...draft.fallbacks.map((f) => f.engine),
  ]);
  const offered = BOT_ENGINE_CHOICES.filter((e) => !INSTALLED_ONLY_ENGINES.includes(e) || installed.includes(e) || inUse.has(e));

  const creating = bot === null;
  const full = creating && bots.length >= MAX_BOTS;
  const problems = draftProblems(draft);
  const nameProblem = tried ? problems.name : undefined;
  const nameTaken = takenName !== null && takenName === draft.name.trim();
  const nameError = nameProblem ? t(PROBLEM_TEXT[nameProblem]) : nameTaken ? fillTemplate(t('botNameTaken'), { name: takenName }) : null;
  const modelError = tried && problems.model ? t(PROBLEM_TEXT[problems.model]) : null;
  const budgetError = tried && problems.budget ? t(PROBLEM_TEXT[problems.budget]) : null;
  const fallbackError = tried && problems.fallbacks ? t(PROBLEM_TEXT[problems.fallbacks]) : null;
  const lightError = tried && problems.light ? t(PROBLEM_TEXT[problems.light]) : null;

  const set = <K extends keyof BotDraft>(key: K, value: BotDraft[K]) => {
    setDraft((d) => ({ ...d, [key]: value }));
    setNote(null);
  };
  const setFallbacks = (fallbacks: FallbackDraft[]) => {
    setDraft((d) => settleCap({ ...d, fallbacks }));
    setNote(null);
  };
  const setFallback = (index: number, next: Partial<FallbackDraft>) => setFallbacks(draft.fallbacks.map((f, i) => (i === index ? { ...f, ...next } : f)));
  const addFallback = () => {
    if (draft.fallbacks.length >= BOT_FALLBACKS_MAX) return;
    // A cloud agent (Devin) bills per session on its own servers, so it is never picked for the person.
    const engine = offered.find((e) => e !== draft.engine && !CLOUD_AGENTS.includes(e) && !draft.fallbacks.some((f) => f.engine === e)) ?? draft.engine;
    focusOn(`fallback-${draft.fallbacks.length}`);
    setFallbacks([...draft.fallbacks, { engine, model: '' }]);
  };
  const removeFallback = (index: number) => {
    focusOn(draft.fallbacks.length > 1 ? `fallback-${Math.max(0, index - 1)}` : 'fallback-add');
    setFallbacks(draft.fallbacks.filter((_, i) => i !== index));
  };
  const setEngine = (engine: BotEngineChoice) => {
    setDraft((d) => withEngine(d, engine));
    setNote(null);
  };

  /** Back to the opener; if it left the page (or is about to: the bot is gone), to New bot. */
  const close = (openerGone = false) => {
    giveBack(openerGone);
    onClose();
  };
  const finish = (done: BotEditorDone) => {
    // A deleted bot's row leaves the list with it.
    const gone = done.kind === 'deleted' || done.kind === 'gone';
    close(gone && opener.current?.closest('.orbit-bot, .side-item') != null);
    onDone(done);
  };

  const save = async () => {
    if (busy || full) return;
    setTried(true);
    setNote(null);
    const first = (['name', 'model', 'light', 'fallbacks', 'budget'] as const).find((f) => problems[f]);
    if (first) {
      // A problem inside the fold opens it, so its field can take focus.
      if (first === 'fallbacks' || (first === 'budget' && !spendsMoney(draft.engine))) setMoreOpen(true);
      focusOn(first === 'model' ? 'model-other' : first === 'fallbacks' ? 'fallback-0' : first === 'light' ? 'light-model' : first);
      return;
    }
    if (bot) {
      const patch = patchFor(bot, draft);
      if (!patch) return close();
      setBusy(true);
      const result = await updateBot(bridge, { botId: bot.id, ...patch });
      setBusy(false);
      if (result.ok) return finish({ kind: 'saved', bot: result.value });
      return failed(result.code);
    }
    setBusy(true);
    const result = await createBot(bridge, createPayload(draft));
    setBusy(false);
    if (result.ok) return finish({ kind: 'created', bot: result.value });
    failed(result.code);
  };

  /** P12-B10: fill the form from the person's words. Nothing is created until they press Create. */
  const draftFromWords = async () => {
    const words = description.trim();
    if (drafting || busy || full || words === '') return;
    setDrafting(true);
    setNote(null);
    const result = await draftBotFromWords(bridge, words);
    setDrafting(false);
    if (!result.ok) {
      setNote('botDraftError');
      return;
    }
    // A name or a planet the person picked before asking for a draft stays theirs.
    const suggested = fromSuggestion(result.value);
    setDraft((d) => ({ ...suggested, ...(d.name.trim() === '' ? {} : { name: d.name }), ...(pickedPlanet ? { avatar: d.avatar } : {}) }));
    setDrafted(result.value.source);
    setTakenName(null);
    setTried(false);
    focusOn('name');
  };

  const failed = (code: string) => {
    if (code === 'BOT_NAME_TAKEN') {
      setTakenName(draft.name.trim());
      focusOn('name');
    } else if (code === 'NOT_FOUND') {
      finish({ kind: 'gone' });
    } else if (code === 'BOT_LIMIT') {
      setNote('botsFull');
    } else {
      setNote('botSaveError');
    }
  };

  const remove = async () => {
    if (!bot || busy) return;
    setBusy(true);
    const result = await deleteBot(bridge, bot.id);
    setBusy(false);
    if (result.ok) return finish({ kind: 'deleted', bot, archived: result.value.archived });
    if (result.code === 'NOT_FOUND') return finish({ kind: 'gone' });
    setConfirming(false);
    setNote('botDeleteError');
    focusOn('delete');
  };

  /** P12-B13: this bot as pack text on the clipboard, to share. Main refuses one whose text holds a secret. */
  const copyPack = async () => {
    if (!bot || busy) return;
    setBusy(true);
    setNote(null);
    const result = await exportBotPack(bridge, [bot.id], bot.name.slice(0, BOT_PACK_TITLE_MAX));
    if (!result.ok) {
      setBusy(false);
      if (result.code === 'NOT_FOUND') return finish({ kind: 'gone' });
      setNote(result.code === 'BOT_PACK_SECRET' ? 'botPackExportSecret' : packErrorKey(result.code));
      return;
    }
    try {
      await navigator.clipboard.writeText(result.value);
      setNote('botPackCopied');
    } catch {
      setNote('botPackCopyError');
    }
    setBusy(false);
  };

  const keepIt = () => {
    setConfirming(false);
    focusOn('delete');
  };
  const pickPlanet = (avatar: BotAvatar) => {
    set('avatar', avatar);
    setPickedPlanet(true);
  };

  // Planet picker: a radio group with roving focus.
  const onPlanetKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const at = BOT_AVATARS.indexOf(draft.avatar);
    const n = BOT_AVATARS.length;
    const to: Record<string, number> = {
      ArrowRight: (at + 1) % n,
      ArrowDown: (at + 1) % n,
      ArrowLeft: (at - 1 + n) % n,
      ArrowUp: (at - 1 + n) % n,
      Home: 0,
      End: n - 1,
    };
    const index = to[e.key];
    const next = index === undefined ? undefined : BOT_AVATARS[index];
    if (next === undefined) return;
    e.preventDefault();
    pickPlanet(next);
    focusOn(`planet:${next}`);
  };

  const describe = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' ') || undefined;
  const count = (used: number, max: number) => fillTemplate(t('fieldCount'), { count: String(used), max: String(max) });
  const money = spendsMoney(draft.engine);

  /** The daily cap: only a bot on a key has one, right where the key is picked (P2-B5). */
  const cap = (
    <fieldset className="field-group">
      <legend className="field-label">{t('botBudgetLabel')}</legend>
      <p className="field-hint">{t('botSpendingHint')}</p>
      <div className="choices">
        <Choice name={`${ids.title}-budget`} checked={draft.noCap} onChange={() => set('noCap', true)}>
          {t('botBudgetNoCap')}
        </Choice>
        <Choice
          name={`${ids.title}-budget`}
          checked={!draft.noCap}
          onChange={() => {
            set('noCap', false);
            focusOn('budget');
          }}
        >
          {t('botBudgetCap')}
        </Choice>
      </div>
      {!draft.noCap && (
        <div className="field-group">
          <label htmlFor={ids.budget} className="field-label">
            {t('botBudgetAmount')}
          </label>
          <div className="editor-money">
            <span aria-hidden="true">$</span>
            <input
              id={ids.budget}
              className="field num-small"
              inputMode="decimal"
              autoComplete="off"
              value={draft.budget}
              data-focus="budget"
              aria-invalid={budgetError !== null || undefined}
              aria-describedby={describe(budgetError !== null && ids.budgetError, ids.budgetHint)}
              onChange={(e) => set('budget', e.target.value)}
            />
            <p id={ids.budgetHint} className="field-hint">
              {t('botBudgetHint')}
            </p>
          </div>
          {budgetError !== null && (
            <p id={ids.budgetError} className="field-error">
              {budgetError}
            </p>
          )}
        </div>
      )}
    </fieldset>
  );

  return (
    <EditorSheet
      sheet={sheet}
      titleId={ids.title}
      title={creating ? t('botEditorNew') : <BotTitle template={t('botEditorEdit')} name={bot.name} />}
      aside={
        creating ? <p className="editor-aside num-small">{fillTemplate(t('botsCountOf'), { count: String(bots.length), max: String(MAX_BOTS) })}</p> : undefined
      }
      veilId="bot-backdrop"
      color={draft.avatar}
      className="bot-editor"
      onSave={() => void save()}
      onClose={() => close()}
      onBack={() => {
        if (!confirming) return false;
        keepIt();
        return true;
      }}
      foot={
        confirming && bot ? (
          <div className="confirm" role="group" aria-labelledby={ids.confirm}>
            <p id={ids.confirm} className="fact-forget-title">
              <BotTitle template={t('botDeleteTitle')} name={bot.name} />
            </p>
            <p className="fact-forget-body">{t('botDeleteBody')}</p>
            <div className="editor-actions">
              <button type="button" className="btn btn-small" data-focus="keep" onClick={keepIt}>
                {t('botDeleteKeep')}
              </button>
              <button type="button" className="btn btn-bad-fill btn-small" aria-disabled={busy || undefined} onClick={() => void remove()}>
                {t('botDeleteConfirm')}
              </button>
            </div>
          </div>
        ) : (
          <>
            {note && (
              <SuhailNote tone={note === 'botPackCopied' ? 'notice' : 'error'}>
                <p className="suhail-note-text">{t(note)}</p>
              </SuhailNote>
            )}
            <div className="editor-actions">
              <button type="submit" className="btn btn-primary" aria-disabled={busy || full || undefined} aria-describedby={full ? ids.full : undefined}>
                {creating ? t('botCreate') : t('botSave')}
              </button>
              <button type="button" className="btn btn-quiet" onClick={() => close()}>
                {t('botCancel')}
              </button>
            </div>
          </>
        )
      }
    >
      {/* The bot itself: its planet, alive, beside the name it goes by. */}
      <div className="bot-hero">
        <span key={draft.avatar} className="bot-hero-planet" data-motion={still ? 'still' : 'ease'} aria-hidden="true">
          <Planet color={draft.avatar} size={168} id={bot?.id} />
        </span>
        <div className="bot-hero-fields">
          <div className="field-group">
            <label htmlFor={ids.name} className="field-hint">
              {t('botNameLabel')}
            </label>
            <input
              id={ids.name}
              className="editor-name"
              placeholder={t('botNamePlaceholder')}
              dir="auto"
              autoComplete="off"
              spellCheck={false}
              maxLength={BOT_NAME_MAX}
              value={draft.name}
              data-focus="name"
              aria-invalid={nameError !== null || undefined}
              aria-describedby={describe(nameError !== null && ids.nameError, ids.nameCount)}
              onChange={(e) => set('name', e.target.value)}
            />
            {nameError !== null && (
              <p id={ids.nameError} className="field-error">
                {nameError}
              </p>
            )}
            <FieldCount id={ids.nameCount} text={count(draft.name.length, BOT_NAME_MAX)} used={draft.name.length} max={BOT_NAME_MAX} />
          </div>
          <div className="planet-pick">
            <div role="radiogroup" aria-label={t('botAvatarLabel')} className="planet-picker" onKeyDown={onPlanetKey}>
              {BOT_AVATARS.map((avatar) => {
                const checked = draft.avatar === avatar;
                return (
                  <button
                    key={avatar}
                    type="button"
                    role="radio"
                    aria-checked={checked}
                    tabIndex={checked ? 0 : -1}
                    className="planet-choice"
                    title={t(PLANET_NAME[avatar])}
                    data-focus={`planet:${avatar}`}
                    onClick={() => pickPlanet(avatar)}
                  >
                    <Planet color={avatar} size={42} reducedMotion />
                    <span className="sr-only">{t(PLANET_NAME[avatar])}</span>
                  </button>
                );
              })}
            </div>
            <span className="field-hint" aria-hidden="true">
              {t(PLANET_NAME[draft.avatar])}
            </span>
          </div>
        </div>
      </div>

      {full && (
        <div id={ids.full}>
          <SuhailNote>
            <p className="suhail-note-text">{t('botsFull')}</p>
          </SuhailNote>
        </div>
      )}

      {/* P12-B10: a new bot can start from a sentence, a template, or a pack someone shared (P12-B13). */}
      {creating && !full && (
        <EditorPart id={ids.groupStart} title={t('botGroupStart')}>
          <div className="field-group">
            <label htmlFor={ids.describe} className="field-label">
              {t('botDescribeLabel')}
            </label>
            <textarea
              id={ids.describe}
              className="field bot-describe-input"
              dir="auto"
              rows={2}
              maxLength={BOT_DESCRIPTION_MAX}
              value={description}
              data-focus="describe"
              aria-describedby={describe(ids.describeHint, drafted !== null && ids.drafted)}
              onChange={(e) => setDescription(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void draftFromWords();
                }
              }}
            />
            <p id={ids.describeHint} className="field-hint">
              {t('botDescribeHint')}
            </p>
          </div>
          {drafted !== null && (
            <p id={ids.drafted} className="field-hint" role="status">
              {t(drafted === 'model' ? 'botDraftedModel' : 'botDraftedWords')}
            </p>
          )}
          <BotPackImport
            bridge={bridge}
            onImported={(title, added) => finish({ kind: 'imported', title, bots: added })}
            before={
              <button
                type="button"
                className="btn btn-small"
                disabled={drafting || description.trim() === ''}
                aria-busy={drafting || undefined}
                onClick={() => void draftFromWords()}
              >
                {drafting ? t('botDrafting') : t('botDraftIt')}
              </button>
            }
          />
        </EditorPart>
      )}

      <EditorPart id={ids.groupWhat} title={t('botGroupWhat')}>
        <div className="field-group">
          <label htmlFor={ids.role} className="field-label">
            {t('botRoleLabel')}
          </label>
          <textarea
            id={ids.role}
            className="field bot-role"
            dir="auto"
            rows={5}
            maxLength={BOT_ROLE_PROMPT_MAX}
            value={draft.rolePrompt}
            data-focus="role"
            aria-describedby={describe(ids.roleHint, ids.roleCount)}
            onChange={(e) => set('rolePrompt', e.target.value)}
          />
          <div className="editor-under">
            <p id={ids.roleHint} className="field-hint">
              {t('botRoleHint')}
            </p>
            <FieldCount
              id={ids.roleCount}
              text={count(draft.rolePrompt.length, BOT_ROLE_PROMPT_MAX)}
              used={draft.rolePrompt.length}
              max={BOT_ROLE_PROMPT_MAX}
            />
          </div>
        </div>

        {/* P12-B12: how the bot describes itself; it answers "who are you?" from this. */}
        <div className="field-group">
          <label htmlFor={ids.about} className="field-label">
            {t('botAboutLabel')}
          </label>
          <input
            id={ids.about}
            className="field"
            dir="auto"
            autoComplete="off"
            maxLength={BOT_ABOUT_MAX}
            value={draft.description}
            data-focus="about"
            aria-describedby={describe(ids.aboutHint, ids.aboutCount)}
            onChange={(e) => set('description', e.target.value)}
          />
          <div className="editor-under">
            <p id={ids.aboutHint} className="field-hint">
              {t('botAboutHint')}
            </p>
            <FieldCount id={ids.aboutCount} text={count(draft.description.length, BOT_ABOUT_MAX)} used={draft.description.length} max={BOT_ABOUT_MAX} />
          </div>
        </div>
      </EditorPart>

      {/* D26: the coding tool on this PC, or the model API, that runs the bot's turns. */}
      <EditorPart id={ids.groupRuns} title={t('botGroupRuns')}>
        <div role="group" aria-labelledby={ids.groupRuns} className="bot-engines">
          {ENGINE_GROUPS.map((group) => {
            const engines = offered.filter(group.has);
            if (engines.length === 0) return null;
            const labelId = `${ids.title}-engines-${group.key}`;
            return (
              <div key={group.key} className="bot-engine-group" role="group" aria-labelledby={labelId}>
                <p id={labelId} className="field-hint">
                  {t(group.label)}
                </p>
                <div className="choices">
                  {engines.map((engine) => (
                    <Choice key={engine} name={`${ids.title}-engine`} checked={draft.engine === engine} onChange={() => setEngine(engine)}>
                      {ENGINE_NAME[engine]}
                    </Choice>
                  ))}
                </div>
              </div>
            );
          })}
          {/* Devin works on Cognition's servers and bills in ACUs: said where the engine is picked. */}
          {draft.engine === 'devin' && (
            <p className="field-hint" data-engine-note="devin">
              {t('botEngineDevinNote')}
            </p>
          )}
        </div>

        <fieldset className="field-group">
          <legend className="field-label">{t('botModelLabel')}</legend>
          <p className="field-hint">{t(MODEL_HINT[draft.engine])}</p>
          <div className="choices">
            {modelChoicesFor(draft.engine).map((choice) => (
              <Choice key={choice} name={`${ids.title}-model`} checked={draft.model === choice} onChange={() => set('model', choice)}>
                {t(choice === 'default' ? ENGINE_DEFAULT_MODEL[draft.engine] : MODEL_LABEL[choice])}
              </Choice>
            ))}
          </div>
          {draft.model === 'other' && (
            <div className="field-group">
              <label htmlFor={ids.modelOther} className="field-label">
                {t('botModelOtherLabel')}
              </label>
              <input
                id={ids.modelOther}
                className="field"
                autoComplete="off"
                spellCheck={false}
                maxLength={100}
                value={draft.modelOther}
                data-focus="model-other"
                aria-invalid={modelError !== null || undefined}
                aria-describedby={modelError !== null ? ids.modelError : undefined}
                onChange={(e) => set('modelOther', e.target.value)}
              />
              {modelError !== null && (
                <p id={ids.modelError} className="field-error">
                  {modelError}
                </p>
              )}
            </div>
          )}
        </fieldset>

        {/* What a run costs: a plan's own limits, or what the ledger says a run on this key cost (P3-F1). */}
        {runsOnPlan(draft.engine) ? (
          <PlanRoom read={plans} engine={draft.engine} />
        ) : (
          <RunCostLine rows={engineUsage} engine={draft.engine} model={pickedModel(draft)} />
        )}

        {/* P3-B7 / P9-B8: only an API engine may switch models between turns; a subscription CLI never is. */}
        {isApiEngineChoice(draft.engine) && (
          <div className="field-group">
            <label htmlFor={ids.light} className="field-label">
              {t('botLightLabel')}
            </label>
            <input
              id={ids.light}
              className="field"
              autoComplete="off"
              spellCheck={false}
              maxLength={100}
              value={draft.lightModel}
              placeholder={t('botLightBlank')}
              data-focus="light-model"
              aria-invalid={lightError !== null || undefined}
              aria-describedby={describe(ids.lightHint, lightError !== null ? ids.lightError : undefined)}
              onChange={(e) => set('lightModel', e.target.value)}
            />
            <p id={ids.lightHint} className="field-hint">
              {t('botLightHint')}
            </p>
            {lightError !== null && (
              <p id={ids.lightError} className="field-error">
                {lightError}
              </p>
            )}
          </div>
        )}

        {money && cap}
        {/* A cap from before still holds on a plan, so it is said, and can go. */}
        {!botSpendsMoney(draft) && !draft.noCap && (
          <div className="bot-kept-cap">
            <p>{fillTemplate(t('botCapKept'), { amount: draft.budget.trim() })}</p>
            <button
              type="button"
              className="btn btn-small"
              onClick={() => {
                setDraft((d) => ({ ...d, noCap: true, budget: '' }));
                setNote(null);
                focusOn('more');
              }}
            >
              {t('botCapRemove')}
            </button>
          </div>
        )}
      </EditorPart>

      {/* Read by core at each run start (P2-B8, approval-policy.ts); the hints say what each level asks for. */}
      <EditorPart id={ids.groupAsk} title={t('botApprovalLabel')}>
        <div role="group" aria-labelledby={ids.groupAsk} className="choice-rows">
          {APPROVAL_LEVELS.map((level) => (
            <ChoiceRow
              key={level}
              name={`${ids.title}-approval`}
              checked={draft.approvalLevel === level}
              onChange={() => set('approvalLevel', level)}
              describedBy={level === 'just_do_it' && draft.approvalLevel === level ? ids.warning : undefined}
              label={t(APPROVAL[level].label)}
              hint={t(APPROVAL[level].hint)}
            />
          ))}
        </div>
        {draft.approvalLevel === 'just_do_it' && (
          <p id={ids.warning} className="note bot-warning" data-tone="bad">
            {t('botJustDoWarning')}
          </p>
        )}
      </EditorPart>

      {/* UX-13: everything a bot works without. The fold keeps its fields mounted, so nothing typed is lost when it closes. */}
      <details className="editor-more" open={moreOpen} onToggle={(e) => setMoreOpen(e.currentTarget.open)}>
        <summary className="row" data-focus="more">
          <LineIcon name="chevron" size={16} className="editor-more-mark" />
          <span className="row-text">
            <span>{t('botMoreOptions')}</span>
            <span>{t(creating ? 'botMoreHint' : 'botMoreHintEdit')}</span>
          </span>
        </summary>
        <div className="editor-more-body">
          {/* P3-B7: core tries these in order when the bot's own engine fails before it answers. */}
          <fieldset className="field-group" aria-describedby={describe(ids.fallbackHint, fallbackError !== null ? ids.fallbackError : undefined)}>
            <legend className="field-label">{t('botFallbackLabel')}</legend>
            <p id={ids.fallbackHint} className="field-hint">
              {t('botFallbackHint')}
            </p>
            {draft.fallbacks.length > 0 && (
              <ol className="bot-fallbacks">
                {draft.fallbacks.map((f, index) => {
                  const n = String(index + 1);
                  return (
                    <li key={index} className="bot-fallback">
                      <label className="field-group">
                        <span className="field-hint">{fillTemplate(t('botFallbackEngine'), { n })}</span>
                        <select
                          className="field"
                          value={f.engine}
                          data-focus={`fallback-${index}`}
                          aria-invalid={fallbackError !== null || undefined}
                          onChange={(e) => {
                            const picked = BOT_ENGINE_CHOICES.find((c) => c === e.target.value);
                            // P3-B6: a backup on OpenCode runs on OpenCode's own model.
                            if (picked) setFallback(index, ENGINE_OWN_MODEL.includes(picked) ? { engine: picked, model: '' } : { engine: picked });
                          }}
                        >
                          {ENGINE_GROUPS.map((group) => {
                            const engines = offered.filter(group.has);
                            return engines.length === 0 ? null : (
                              <optgroup key={group.key} label={t(group.label)}>
                                {engines.map((engine) => (
                                  <option key={engine} value={engine}>
                                    {ENGINE_NAME[engine]}
                                  </option>
                                ))}
                              </optgroup>
                            );
                          })}
                        </select>
                      </label>
                      <label className="field-group">
                        <span className="field-hint">{fillTemplate(t('botFallbackModel'), { n })}</span>
                        <input
                          className="field"
                          autoComplete="off"
                          spellCheck={false}
                          maxLength={100}
                          placeholder={t(ENGINE_OWN_MODEL.includes(f.engine) ? ENGINE_DEFAULT_MODEL[f.engine] : 'botFallbackModelBlank')}
                          disabled={ENGINE_OWN_MODEL.includes(f.engine)}
                          value={f.model}
                          aria-invalid={fallbackError !== null || undefined}
                          onChange={(e) => setFallback(index, { model: e.target.value })}
                        />
                      </label>
                      <button
                        type="button"
                        className="btn btn-icon"
                        aria-label={fillTemplate(t('botFallbackRemove'), { n })}
                        title={fillTemplate(t('botFallbackRemove'), { n })}
                        onClick={() => removeFallback(index)}
                      >
                        <LineIcon name="close" size={16} />
                      </button>
                    </li>
                  );
                })}
              </ol>
            )}
            {fallbackError !== null && (
              <p id={ids.fallbackError} className="field-error">
                {fallbackError}
              </p>
            )}
            {draft.fallbacks.length < BOT_FALLBACKS_MAX && (
              <button type="button" className="btn btn-small editor-add" data-focus="fallback-add" onClick={addFallback}>
                <LineIcon name="plus" size={16} />
                {t('botFallbackAdd')}
              </button>
            )}
            {/* P3-B12: with a backup, a bot on a subscription tool may skip its own plan while it is out of room. */}
            {offersPlanSpread(draft) && (
              <>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={draft.skipFullPlan}
                    aria-describedby={ids.planSpreadHint}
                    onChange={(e) => set('skipFullPlan', e.target.checked)}
                  />
                  <span>{t('botSkipFullPlanLabel')}</span>
                </label>
                <p id={ids.planSpreadHint} className="field-hint">
                  {t('botSkipFullPlanHint')}
                </p>
              </>
            )}
          </fieldset>

          {/* The bot's own tool runs on a plan, but a backup is on a key: the cap is for that key. */}
          {!money && botSpendsMoney(draft) && cap}

          <fieldset className="field-group">
            <legend className="field-label">{t('botToneLabel')}</legend>
            <div className="choices">
              {TONES.map(({ value, label }) => (
                <Choice key={value} name={`${ids.title}-tone`} checked={draft.tone === value} onChange={() => set('tone', value)}>
                  {t(label)}
                </Choice>
              ))}
            </div>
          </fieldset>

          {bot && <MachinePicker bridge={bridge} botId={bot.id} />}
          {bot && <PcAppsSection bridge={bridge} botId={bot.id} />}
          {bot && <BotFilesSection bridge={bridge} botId={bot.id} />}
        </div>
      </details>

      {bot && (
        <EditorPart id={ids.groupBot} title={t('botGroupBot')}>
          <div className="field-group">
            <div className="editor-actions">
              {onNewChat && (
                <button
                  type="button"
                  className="btn btn-small"
                  onClick={() => {
                    onClose();
                    onNewChat(bot);
                  }}
                >
                  <span>
                    <BotTitle template={t('botChatWith')} name={bot.name} />
                  </span>
                </button>
              )}
              {/* Dec 17 tidy-up: skills are listed in the Skills window only; the editor links there. */}
              {onOpenSkills && (
                <button
                  type="button"
                  className="btn btn-small"
                  onClick={() => {
                    close();
                    onOpenSkills();
                  }}
                >
                  {t('skillsOpenPopup')}
                </button>
              )}
              <button type="button" className="btn btn-small" aria-busy={busy || undefined} onClick={() => void copyPack()}>
                {t('botPackCopy')}
              </button>
              <button
                type="button"
                className="btn btn-small"
                onClick={() => {
                  // GU-2: a view choice on this PC; the row leaves the list, so focus goes to New bot.
                  close(true);
                  hideBot(bot.id);
                }}
              >
                {t('botHide')}
              </button>
              <button
                type="button"
                className="btn btn-small btn-bad"
                data-focus="delete"
                onClick={() => {
                  setNote(null);
                  setConfirming(true);
                  focusOn('keep');
                }}
              >
                {t('botDelete')}
              </button>
            </div>
            <p className="field-hint">{t('botsHiddenHint')}</p>
          </div>
        </EditorPart>
      )}
    </EditorSheet>
  );
}
