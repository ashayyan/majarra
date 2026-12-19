import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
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
import { LOCALE_DIR, useLocale, useT, type MessageKey } from '../i18n';
import { SHORTCUTS } from '../keymap/keymap';
import { Keys } from '../palette/CommandPalette';
import { Planet, Starfield, Suhail, useReducedMotion } from '../sprites';
import { SuhailNote } from '../states/SuhailNote';
import { createBot, deleteBot, draftBotFromWords, exportBotPack, updateBot } from './api';
import { BotPackImport, packErrorKey } from './BotPackImport';
import { BotTitle } from './BotTitle';
import { useHiddenBots } from '../shell/hiddenBots';
import {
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
  { value: 'fusha', label: 'toneFusha' },
  { value: 'khaleeji', label: 'toneKhaleeji' },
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

/** Elements Tab can reach inside the sheet, in document order. */
const TABBABLE = 'button:not([disabled]), textarea:not([disabled]), input:not([disabled]), [tabindex]';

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
  /** Something changed in main; the owner refreshes the rail. The sheet closes for every kind. */
  onDone: (done: BotEditorDone) => void;
  /** Asks the owner to unmount the sheet. Focus is already back on the opener (or the rail) by then. */
  onClose: () => void;
  /** Edit mode: start a new chat with this bot (the sheet closes first). */
  onNewChat?: (bot: BotSummary) => void;
  /** Dec 17 tidy-up: skills are listed in the Skills pop-up only; the editor links there. */
  onOpenSkills?: () => void;
}

/**
 * Bot editor (P2-F2): name a planet in your sky. A modal sheet from the inline-start side, the
 * same one the memory panel uses, with the planet you are naming on top. Create, edit, delete
 * (a bot with chats is archived: they stay, it leaves its rooms). Mount it only while open: it
 * remembers what had focus and gives it back on close.
 */
export function BotEditor({ bridge, bot, bots, onDone, onClose, onNewChat, onOpenSkills }: BotEditorProps) {
  const t = useT();
  const locale = useLocale();
  const still = useReducedMotion();
  const { hide: hideBot } = useHiddenBots();
  const ids = {
    title: useId(),
    name: useId(),
    nameHint: useId(),
    nameCount: useId(),
    nameError: useId(),
    avatar: useId(),
    avatarHint: useId(),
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
    groupName: useId(),
    groupWhat: useId(),
    groupRuns: useId(),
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
  const sheet = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const focusNext = useRef<string | null>(null);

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
  const [drafted, setDrafted] = useState<'model' | 'words' | null>(null);
  /** P3-F1: runs and cost per engine and model over the last 30 days, for the cost line. */
  const engineUsage = useEngineUsage(bridge);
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
  const inUse = new Set<BotEngineChoice>([...(bot ? [bot.engine, ...bot.fallbacks.map((f) => f.engine)] : []), draft.engine, ...draft.fallbacks.map((f) => f.engine)]);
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

  useLayoutEffect(() => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    focusNext.current = 'name';
  }, []);

  // Move focus where the last action asked, once the element is on screen.
  useEffect(() => {
    const key = focusNext.current;
    if (!key) return;
    const target = sheet.current?.querySelector<HTMLElement>(`[data-focus="${CSS.escape(key)}"]`);
    if (!target) return;
    focusNext.current = null;
    target.focus();
  });

  const set = <K extends keyof BotDraft>(key: K, value: BotDraft[K]) => {
    setDraft((d) => ({ ...d, [key]: value }));
    setNote(null);
  };
  const setFallback = (index: number, next: Partial<FallbackDraft>) =>
    set(
      'fallbacks',
      draft.fallbacks.map((f, i) => (i === index ? { ...f, ...next } : f)),
    );
  const addFallback = () => {
    if (draft.fallbacks.length >= BOT_FALLBACKS_MAX) return;
    // A cloud agent (Devin) bills per session on its own servers, so it is never picked for the person.
    const engine =
      offered.find((e) => e !== draft.engine && !CLOUD_AGENTS.includes(e) && !draft.fallbacks.some((f) => f.engine === e)) ?? draft.engine;
    focusNext.current = `fallback-${draft.fallbacks.length}`;
    set('fallbacks', [...draft.fallbacks, { engine, model: '' }]);
  };
  const removeFallback = (index: number) => {
    focusNext.current = draft.fallbacks.length > 1 ? `fallback-${Math.max(0, index - 1)}` : 'fallback-add';
    set(
      'fallbacks',
      draft.fallbacks.filter((_, i) => i !== index),
    );
  };
  const setEngine = (engine: BotEngineChoice) => {
    setDraft((d) => withEngine(d, engine));
    setNote(null);
  };

  /** Back to the opener; if it left the page (or is about to: the bot is gone), to the rail's New bot. */
  const close = (openerGone = false) => {
    const back =
      !openerGone && opener.current?.isConnected
        ? opener.current
        : document.querySelector<HTMLElement>('[data-bot-add]');
    back?.focus();
    onClose();
  };
  const finish = (done: BotEditorDone) => {
    // A deleted bot's row leaves the rail with it.
    const gone = done.kind === 'deleted' || done.kind === 'gone';
    close(gone && opener.current?.closest('.orbit-bot') !== null);
    onDone(done);
  };

  const save = async () => {
    if (busy || full) return;
    setTried(true);
    setNote(null);
    const first = (['name', 'model', 'light', 'fallbacks', 'budget'] as const).find((f) => problems[f]);
    if (first) {
      // A problem inside the fold opens it, so its field can take focus.
      if (first === 'fallbacks' || first === 'budget') setMoreOpen(true);
      focusNext.current = first === 'model' ? 'model-other' : first === 'fallbacks' ? 'fallback-0' : first === 'light' ? 'light-model' : first;
      // Re-render so the focus effect runs even when nothing else changed.
      setDraft((d) => ({ ...d }));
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
    setDraft(fromSuggestion(result.value));
    setDrafted(result.value.source);
    setTakenName(null);
    setTried(false);
    focusNext.current = 'name';
  };

  const failed = (code: string) => {
    if (code === 'BOT_NAME_TAKEN') {
      setTakenName(draft.name.trim());
      focusNext.current = 'name';
      setDraft((d) => ({ ...d }));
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
    focusNext.current = 'delete';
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

  const onSheetKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (confirming) {
        setConfirming(false);
        focusNext.current = 'delete';
      } else close();
    } else if (e.key === 'Tab') {
      // Modal: Tab and Shift+Tab wrap inside the sheet.
      const stops = Array.from(sheet.current?.querySelectorAll<HTMLElement>(TABBABLE) ?? []).filter(
        (el) => el.tabIndex >= 0,
      );
      const first = stops[0];
      const last = stops.at(-1);
      if (!first || !last) return;
      if (e.shiftKey && (document.activeElement === first || !sheet.current?.contains(document.activeElement))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  };

  // Planet picker: a radio group with roving focus; arrows follow the reading direction.
  const onPlanetKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const rtl = LOCALE_DIR[locale] === 'rtl';
    const at = BOT_AVATARS.indexOf(draft.avatar);
    const n = BOT_AVATARS.length;
    const to: Record<string, number> = {
      [rtl ? 'ArrowLeft' : 'ArrowRight']: (at + 1) % n,
      ArrowDown: (at + 1) % n,
      [rtl ? 'ArrowRight' : 'ArrowLeft']: (at - 1 + n) % n,
      ArrowUp: (at - 1 + n) % n,
      Home: 0,
      End: n - 1,
    };
    const index = to[e.key];
    const next = index === undefined ? undefined : BOT_AVATARS[index];
    if (next === undefined) return;
    e.preventDefault();
    set('avatar', next);
    focusNext.current = `planet:${next}`;
  };

  const shownName = draft.name.trim();
  const count = fillTemplate(t('botsCountLabel'), { count: String(bots.length), max: String(MAX_BOTS) });
  const describe = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' ') || undefined;

  return createPortal(
    <div className="memory-layer bot-layer">
      <div className="memory-backdrop" data-testid="bot-backdrop" onClick={() => close()} />
      <div
        ref={sheet}
        role="dialog"
        aria-modal="true"
        aria-labelledby={ids.title}
        className="memory-sheet bot-sheet"
        data-motion={still ? 'still' : 'step'}
        onKeyDown={onSheetKey}
      >
        <header className="memory-head">
          <Suhail scale={3} className="memory-suhail" />
          <h2 id={ids.title} className="memory-title">
            {creating ? t('botEditorNew') : <BotTitle template={t('botEditorEdit')} name={bot.name} />}
          </h2>
          <button
            type="button"
            className="btn btn-ghost btn-small memory-close"
            aria-keyshortcuts={SHORTCUTS.cancelRun.aria}
            onClick={() => close()}
          >
            {t('memoryClose')}
            <span aria-hidden="true">
              <Keys keys={SHORTCUTS.cancelRun.keys} />
            </span>
          </button>
        </header>

        <form
          className="bot-form"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div className="bot-body">
            {/* The planet being named, in its own patch of sky: the one picture that changes as you type. */}
            <div className="bot-hero">
              <Starfield scale={2} className="bot-hero-stars" />
              <span className="bot-hero-sun" aria-hidden="true">
                <Suhail scale={2} reducedMotion />
              </span>
              <span className="bot-hero-path" aria-hidden="true" />
              <span key={draft.avatar} className="bot-hero-planet" data-motion={still ? 'still' : 'step'} aria-hidden="true">
                <Planet color={draft.avatar} scale={4} reducedMotion />
              </span>
              <span className="bot-hero-name" dir="auto" aria-hidden="true" data-empty={shownName === '' || undefined}>
                {shownName === '' ? t('botPreviewUnnamed') : shownName}
              </span>
            </div>
            <p className="bot-count num-small">{count}</p>

            {full && (
              <div id={ids.full}>
                <SuhailNote>
                  <p className="suhail-note-text">{t('botsFull')}</p>
                </SuhailNote>
              </div>
            )}

            {creating && !full && (
              <div className="bot-field bot-describe">
                <label htmlFor={ids.describe} className="field-label">
                  {t('botDescribeLabel')}
                </label>
                <textarea
                  id={ids.describe}
                  className="memory-input bot-describe-input"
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
                <div className="bot-field-row">
                  <p id={ids.describeHint} className="field-hint">
                    {t('botDescribeHint')}
                  </p>
                  <button
                    type="button"
                    className="btn btn-ghost btn-small bot-draft-button"
                    disabled={drafting || description.trim() === ''}
                    aria-busy={drafting || undefined}
                    onClick={() => void draftFromWords()}
                  >
                    {drafting ? t('botDrafting') : t('botDraftIt')}
                  </button>
                </div>
                {drafted !== null && (
                  <p id={ids.drafted} className="field-hint bot-drafted" role="status">
                    {t(drafted === 'model' ? 'botDraftedModel' : 'botDraftedWords')}
                  </p>
                )}
              </div>
            )}

            {/* P12-B13: or add bots someone shared, as a pack. */}
            {creating && !full && (
              <BotPackImport bridge={bridge} onImported={(title, added) => finish({ kind: 'imported', title, bots: added })} />
            )}

            {/* UX-13 (DESIGN §5): three short groups, then one "More options" fold for budget, backups,
                tone and files. The fold keeps its fields mounted, so nothing typed is lost when it closes. */}
            <section className="bot-group" aria-labelledby={ids.groupName}>
              <h3 id={ids.groupName} className="bot-group-title">
                {t('botGroupName')}
              </h3>
              <div className="bot-field">
                <label htmlFor={ids.name} className="field-label">
                  {t('botNameLabel')}
                </label>
                <input
                  id={ids.name}
                  className="bot-input bot-input--name"
                  dir="auto"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={BOT_NAME_MAX}
                  value={draft.name}
                  data-focus="name"
                  aria-invalid={nameError !== null || undefined}
                  aria-describedby={describe(nameError !== null && ids.nameError, ids.nameHint, ids.nameCount)}
                  onChange={(e) => set('name', e.target.value)}
                />
                {nameError !== null && (
                  <p id={ids.nameError} className="field-error">
                    {nameError}
                  </p>
                )}
                <div className="bot-field-row">
                  <p id={ids.nameHint} className="field-hint">
                    {t('botNameHint')}
                  </p>
                  <span id={ids.nameCount} className="field-count num-small" dir="ltr">
                    {fillTemplate(t('fieldCount'), { count: String(draft.name.length), max: String(BOT_NAME_MAX) })}
                  </span>
                </div>
              </div>

              <div className="bot-field">
                <span id={ids.avatar} className="field-label">
                  {t('botAvatarLabel')}
                </span>
                <div
                  role="radiogroup"
                  aria-labelledby={ids.avatar}
                  aria-describedby={ids.avatarHint}
                  className="planet-picker"
                  onKeyDown={onPlanetKey}
                >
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
                        data-focus={`planet:${avatar}`}
                        onClick={() => set('avatar', avatar)}
                      >
                        <Planet color={avatar} scale={2} reducedMotion />
                        <span className="planet-choice-name">{t(PLANET_NAME[avatar])}</span>
                      </button>
                    );
                  })}
                </div>
                <p id={ids.avatarHint} className="field-hint">
                  {t('botAvatarHint')}
                </p>
              </div>
            </section>

            <section className="bot-group" aria-labelledby={ids.groupWhat}>
              <h3 id={ids.groupWhat} className="bot-group-title">
                {t('botGroupWhat')}
              </h3>
              <div className="bot-field">
                <label htmlFor={ids.role} className="field-label">
                  {t('botRoleLabel')}
                </label>
                <textarea
                  id={ids.role}
                  className="memory-input bot-role"
                  dir="auto"
                  rows={4}
                  maxLength={BOT_ROLE_PROMPT_MAX}
                  value={draft.rolePrompt}
                  data-focus="role"
                  aria-describedby={describe(ids.roleHint, ids.roleCount)}
                  onChange={(e) => set('rolePrompt', e.target.value)}
                />
                <div className="bot-field-row">
                  <p id={ids.roleHint} className="field-hint">
                    {t('botRoleHint')}
                  </p>
                  <span id={ids.roleCount} className="field-count num-small" dir="ltr">
                    {fillTemplate(t('fieldCount'), {
                      count: String(draft.rolePrompt.length),
                      max: String(BOT_ROLE_PROMPT_MAX),
                    })}
                  </span>
                </div>
              </div>

              {/* P12-B12: how the bot describes itself; it answers "who are you?" from this. */}
              <div className="bot-field">
                <label htmlFor={ids.about} className="field-label">
                  {t('botAboutLabel')}
                </label>
                <input
                  id={ids.about}
                  className="bot-input bot-about"
                  dir="auto"
                  autoComplete="off"
                  maxLength={BOT_ABOUT_MAX}
                  value={draft.description}
                  data-focus="about"
                  aria-describedby={describe(ids.aboutHint, ids.aboutCount)}
                  onChange={(e) => set('description', e.target.value)}
                />
                <div className="bot-field-row">
                  <p id={ids.aboutHint} className="field-hint">
                    {t('botAboutHint')}
                  </p>
                  <span id={ids.aboutCount} className="field-count num-small" dir="ltr">
                    {fillTemplate(t('fieldCount'), { count: String(draft.description.length), max: String(BOT_ABOUT_MAX) })}
                  </span>
                </div>
              </div>

              {/* D26: the coding tool on this PC that runs the bot's turns. */}

              {/* Read by core at each run start (P2-B8, approval-policy.ts); the hints say what each level asks for. */}
              <fieldset className="bot-field bot-choices">
                <legend className="field-label">{t('botApprovalLabel')}</legend>
                <div className="approval-choices">
                  {APPROVAL_LEVELS.map((level) => (
                    <label key={level} className="approval-choice" data-level={level}>
                      <input
                        type="radio"
                        name={`${ids.title}-approval`}
                        checked={draft.approvalLevel === level}
                        onChange={() => set('approvalLevel', level)}
                        aria-describedby={level === 'just_do_it' && draft.approvalLevel === level ? ids.warning : undefined}
                      />
                      <span className="approval-choice-text">
                        <span className="approval-choice-label">{t(APPROVAL[level].label)}</span>
                        <span className="approval-choice-hint">{t(APPROVAL[level].hint)}</span>
                      </span>
                    </label>
                  ))}
                </div>
                {draft.approvalLevel === 'just_do_it' && (
                  <p id={ids.warning} className="bot-warning">
                    {t('botJustDoWarning')}
                  </p>
                )}
              </fieldset>
            </section>

            <section className="bot-group" aria-labelledby={ids.groupRuns}>
              <h3 id={ids.groupRuns} className="bot-group-title">
                {t('botGroupRuns')}
              </h3>
              <fieldset className="bot-field bot-choices">
                <legend className="field-label">{t('botEngineLabel')}</legend>
                <p className="field-hint">{t('botEngineHint')}</p>
                {ENGINE_GROUPS.map((group) => {
                  const engines = offered.filter(group.has);
                  if (engines.length === 0) return null;
                  const labelId = `${ids.title}-engines-${group.key}`;
                  return (
                    <div key={group.key} className="bot-engine-group" role="group" aria-labelledby={labelId}>
                      <p id={labelId} className="field-hint bot-engine-group-label">
                        {t(group.label)}
                      </p>
                      <div className="chip-row">
                        {engines.map((engine) => (
                          <Choice
                            key={engine}
                            name={`${ids.title}-engine`}
                            checked={draft.engine === engine}
                            onChange={() => setEngine(engine)}
                            lang="en"
                          >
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
              </fieldset>

              <fieldset className="bot-field bot-choices">
                <legend className="field-label">{t('botModelLabel')}</legend>
                <p className="field-hint">{t(MODEL_HINT[draft.engine])}</p>
                <div className="chip-row">
                  {modelChoicesFor(draft.engine).map((choice) => (
                    <Choice
                      key={choice}
                      name={`${ids.title}-model`}
                      checked={draft.model === choice}
                      onChange={() => set('model', choice)}
                      lang={choice === 'default' || choice === 'other' ? undefined : 'en'}
                    >
                      {t(choice === 'default' ? ENGINE_DEFAULT_MODEL[draft.engine] : MODEL_LABEL[choice])}
                    </Choice>
                  ))}
                </div>
                {draft.model === 'other' && (
                  <div className="bot-subfield">
                    <label htmlFor={ids.modelOther} className="field-label">
                      {t('botModelOtherLabel')}
                    </label>
                    <input
                      id={ids.modelOther}
                      className="bot-input"
                      dir="ltr"
                      lang="en"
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
                {/* P3-F1: what a run on this engine and model really cost lately, from the usage ledger. */}
                <RunCostLine rows={engineUsage} engine={draft.engine} model={pickedModel(draft)} />
              </fieldset>

              {/* P3-B7 / P9-B8: only an API engine may switch models between turns; a subscription CLI never is. */}
              {isApiEngineChoice(draft.engine) && (
                <div className="bot-field">
                  <label htmlFor={ids.light} className="field-label">
                    {t('botLightLabel')}
                  </label>
                  <p id={ids.lightHint} className="field-hint">
                    {t('botLightHint')}
                  </p>
                  <input
                    id={ids.light}
                    className="bot-input"
                    dir="ltr"
                    lang="en"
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
                  {lightError !== null && (
                    <p id={ids.lightError} className="field-error">
                      {lightError}
                    </p>
                  )}
                </div>
              )}

              {/* P3-B7: core tries these in order when the bot's own engine fails before it answers. */}
            </section>

            <details className="bot-more" open={moreOpen} onToggle={(e) => setMoreOpen(e.currentTarget.open)}>
              <summary className="bot-more-summary" data-focus="more">{t('botMoreOptions')}</summary>
              <div className="bot-more-body">
                <fieldset className="bot-field bot-fallbacks" aria-describedby={describe(ids.fallbackHint, fallbackError !== null ? ids.fallbackError : undefined)}>
                  <legend className="field-label">{t('botFallbackLabel')}</legend>
                  <p id={ids.fallbackHint} className="field-hint">
                    {t('botFallbackHint')}
                  </p>
                  {draft.fallbacks.length > 0 && (
                    <ol className="bot-fallback-list">
                      {draft.fallbacks.map((f, index) => {
                        const n = String(index + 1);
                        return (
                          <li key={index} className="bot-fallback">
                            <label className="bot-fallback-part">
                              <span className="field-label">{fillTemplate(t('botFallbackEngine'), { n })}</span>
                              <select
                                className="bot-input"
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
                                        <option key={engine} value={engine} lang="en">
                                          {ENGINE_NAME[engine]}
                                        </option>
                                      ))}
                                    </optgroup>
                                  );
                                })}
                              </select>
                            </label>
                            <label className="bot-fallback-part">
                              <span className="field-label">{fillTemplate(t('botFallbackModel'), { n })}</span>
                              <input
                                className="bot-input"
                                dir="ltr"
                                lang="en"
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
                            <button type="button" className="btn btn-ghost btn-small" onClick={() => removeFallback(index)}>
                              {fillTemplate(t('botFallbackRemove'), { n })}
                            </button>
                          </li>
                        );
                      })}
                    </ol>
                  )}
                  {draft.fallbacks.length < BOT_FALLBACKS_MAX && (
                    <button type="button" className="btn btn-ghost btn-small" data-focus="fallback-add" onClick={addFallback}>
                      {t('botFallbackAdd')}
                    </button>
                  )}
                  {/* P3-B12: with a backup, a bot on a subscription tool may skip its own plan while it is out of room. */}
                  {offersPlanSpread(draft) && (
                    <>
                      <label className="bot-plan-spread phone-check">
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
                  {fallbackError !== null && (
                    <p id={ids.fallbackError} className="field-error">
                      {fallbackError}
                    </p>
                  )}
                </fieldset>

                <fieldset className="bot-field bot-choices">
                  <legend className="field-label">{t('botBudgetLabel')}</legend>
                  <div className="chip-row">
                    <Choice name={`${ids.title}-budget`} checked={draft.noCap} onChange={() => set('noCap', true)}>
                      {t('botBudgetNoCap')}
                    </Choice>
                    <Choice
                      name={`${ids.title}-budget`}
                      checked={!draft.noCap}
                      onChange={() => {
                        set('noCap', false);
                        focusNext.current = 'budget';
                      }}
                    >
                      {t('botBudgetCap')}
                    </Choice>
                  </div>
                  {!draft.noCap && (
                    <div className="bot-subfield bot-budget">
                      <label htmlFor={ids.budget} className="field-label">
                        {t('botBudgetAmount')}
                      </label>
                      <div className="bot-budget-row" dir="ltr">
                        <span className="bot-budget-unit" aria-hidden="true">
                          $
                        </span>
                        <input
                          id={ids.budget}
                          className="bot-input bot-input--money num-small"
                          inputMode="decimal"
                          autoComplete="off"
                          value={draft.budget}
                          data-focus="budget"
                          aria-invalid={budgetError !== null || undefined}
                          aria-describedby={describe(budgetError !== null && ids.budgetError, ids.budgetHint)}
                          onChange={(e) => set('budget', e.target.value)}
                        />
                      </div>
                      <p id={ids.budgetHint} className="field-hint">
                        {t('botBudgetHint')}
                      </p>
                      {budgetError !== null && (
                        <p id={ids.budgetError} className="field-error">
                          {budgetError}
                        </p>
                      )}
                    </div>
                  )}
                </fieldset>

                <fieldset className="bot-field bot-choices">
                  <legend className="field-label">{t('botToneLabel')}</legend>
                  <div className="chip-row">
                    {TONES.map(({ value, label }) => (
                      <Choice
                        key={value}
                        name={`${ids.title}-tone`}
                        checked={draft.tone === value}
                        onChange={() => set('tone', value)}
                      >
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

            {bot && onOpenSkills && (
              <div className="bot-field bot-skills-link">
                <span className="field-label">{t('skillsTitle')}</span>
                <p className="field-hint">
                  {t('skillsLiveInPopup')}{' '}
                  <button
                    type="button"
                    className="btn btn-ghost btn-small"
                    onClick={() => {
                      close();
                      onOpenSkills();
                    }}
                  >
                    {t('skillsOpenPopup')}
                  </button>
                </p>
              </div>
            )}

            {note && (
              <SuhailNote tone={note === 'botPackCopied' ? 'notice' : 'error'}>
                <p className="suhail-note-text">{t(note)}</p>
              </SuhailNote>
            )}
          </div>

          <footer className="memory-foot bot-foot">
            {confirming && bot ? (
              <div className="fact-forget bot-confirm" role="group" aria-labelledby={ids.confirm}>
                <p id={ids.confirm} className="fact-forget-title">
                  <BotTitle template={t('botDeleteTitle')} name={bot.name} />
                </p>
                <p className="fact-forget-body">{t('botDeleteBody')}</p>
                <div className="fact-actions">
                  <button
                    type="button"
                    className="btn btn-ghost btn-small"
                    data-focus="keep"
                    onClick={() => {
                      setConfirming(false);
                      focusNext.current = 'delete';
                    }}
                  >
                    {t('botDeleteKeep')}
                  </button>
                  <button
                    type="button"
                    className="btn btn-ember btn-small"
                    aria-disabled={busy || undefined}
                    onClick={() => void remove()}
                  >
                    {t('botDeleteConfirm')}
                  </button>
                </div>
              </div>
            ) : (
              <div className="bot-actions">
                <button
                  type="submit"
                  className="btn btn-primary"
                  aria-disabled={busy || full || undefined}
                  aria-describedby={full ? ids.full : undefined}
                >
                  {creating ? t('botCreate') : t('botSave')}
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => close()}>
                  {t('botCancel')}
                </button>
                {bot && (
                  <span className="bot-actions-more">
                    {onNewChat && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-small"
                        onClick={() => {
                          onClose();
                          onNewChat(bot);
                        }}
                      >
                        <BotTitle template={t('botChatWith')} name={bot.name} />
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-ghost btn-small bot-hide"
                      onClick={() => {
                        // GU-2: a view choice on this PC; the row leaves the rail, so focus goes to New bot.
                        close(true);
                        hideBot(bot.id);
                      }}
                    >
                      {t('botHide')}
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-small bot-share"
                      aria-busy={busy || undefined}
                      onClick={() => void copyPack()}
                    >
                      {t('botPackCopy')}
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-small bot-delete"
                      data-focus="delete"
                      onClick={() => {
                        setNote(null);
                        setConfirming(true);
                        focusNext.current = 'keep';
                      }}
                    >
                      {t('botDelete')}
                    </button>
                  </span>
                )}
              </div>
            )}
          </footer>
        </form>
      </div>
    </div>,
    document.body,
  );
}

function Choice({
  name,
  checked,
  onChange,
  lang,
  children,
}: {
  name: string;
  checked: boolean;
  onChange: () => void;
  lang?: string | undefined;
  children: ReactNode;
}) {
  return (
    <label className="chip" {...(lang ? { lang } : {})}>
      <input type="radio" name={name} checked={checked} onChange={onChange} />
      <span>{children}</span>
    </label>
  );
}
