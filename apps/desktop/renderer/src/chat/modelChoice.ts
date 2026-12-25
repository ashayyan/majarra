import { BOT_ENGINE_CHOICES, type BotEngineChoice } from '../bridge';
import { engineName } from '../bots/engineNames';
import { fillTemplate } from '../galaxy/model';
import { translate, type MessageKey } from '../i18n';
import { localStore } from '../shell/localStore';
import { effortLevels, isModelName, type TeamEffort } from '../teams/model';
import { CHAT_MODELS, MODEL_KEYS, type ChatModel } from './ChatPicks';

/** What a chat runs on. */
export interface ModelChoice {
  /** null: the bot's own, or Claude Code in a chat with no bot. */
  readonly engine: BotEngineChoice | null;
  /** '' is the engine's default, or the bot's own model. */
  readonly model: string;
  /** null: the engine's own level. */
  readonly effort: TeamEffort | null;
}

export const AS_SET: ModelChoice = Object.freeze({ engine: null, model: '', effort: null });

const EFFORT_KEYS: Readonly<Record<TeamEffort, MessageKey>> = {
  low: 'teamEffortLow',
  medium: 'teamEffortMedium',
  high: 'teamEffortHigh',
  max: 'teamEffortMax',
};
export const effortWords = (effort: TeamEffort | null): string => translate(effort === null ? 'teamEffortDefault' : EFFORT_KEYS[effort]);

export const isEngine = (v: unknown): v is BotEngineChoice => (BOT_ENGINE_CHOICES as readonly unknown[]).includes(v);

/** The engine this runs on, as far as the chat knows: a bot's own is the bot's to say. */
export const engineOf = (choice: ModelChoice, forBot: boolean): BotEngineChoice | null => choice.engine ?? (forBot && choice.model === '' ? null : 'claude');

/** The thinking levels this can run at. */
export function levelsOf(choice: ModelChoice, forBot: boolean): readonly TeamEffort[] {
  const engine = engineOf(choice, forBot);
  return engine === null ? [] : effortLevels(engine);
}

/** "Opus", "Codex", "Codex, gpt-5": what it runs on, without its thinking level. */
export function modelWords(choice: ModelChoice, forBot: boolean): string {
  const engine = engineOf(choice, forBot);
  if (engine === null) return translate('chatModelBot');
  const alias = (CHAT_MODELS as readonly string[]).includes(choice.model) ? translate(MODEL_KEYS[choice.model as ChatModel]) : choice.model;
  if (engine === 'claude') return alias;
  return choice.model === '' ? engineName(engine) : `${engineName(engine)}, ${choice.model}`;
}

/** The same with its thinking level, where the person picked one: "Opus, high". */
export function choiceWords(choice: ModelChoice, forBot: boolean): string {
  return [modelWords(choice, forBot), choice.effort !== null && effortWords(choice.effort)].filter(Boolean).join(', ');
}

/** The same engine and model, whatever the thinking level. */
export const sameModel = (a: ModelChoice, b: ModelChoice, forBot: boolean): boolean => engineOf(a, forBot) === engineOf(b, forBot) && a.model === b.model;

/** This model at the level the chat has now, where the engine has that level. */
export const atLevel = (next: ModelChoice, effort: TeamEffort | null, forBot: boolean): ModelChoice => ({
  ...next,
  effort: effort !== null && levelsOf(next, forBot).includes(effort) ? effort : null,
});

const KEPT_MAX = 12;
const readKept = (stored: unknown): readonly ModelChoice[] =>
  !Array.isArray(stored)
    ? []
    : stored
        .flatMap((v: { engine?: unknown; model?: unknown } | null): ModelChoice[] => (v && isEngine(v.engine) && typeof v.model === 'string' && isModelName(v.model) ? [{ engine: v.engine, model: v.model, effort: null }] : []))
        .slice(0, KEPT_MAX);
/** The models the person keeps on top, on this computer. */
export const keptModels = localStore('majarra.chat.models', readKept);

/** Keeps this model on top, or lets go of it. */
export function keepModel(choice: ModelChoice, on: boolean): void {
  const kept = keptModels.get().filter((k) => !sameModel(k, choice, false));
  keptModels.set(on ? [{ engine: engineOf(choice, false), model: choice.model, effort: null }, ...kept].slice(0, KEPT_MAX) : kept);
}

export interface ModelOption {
  choice: ModelChoice;
  label: string;
  /** The heading it stands under. */
  group: string;
}

/**
 * What the picker offers: the bot's own, the ones kept on top, Claude's models, then every other
 * engine that is ready. What the chat runs on now is always there.
 */
export function modelOptions({ now, kept, ready, forBot }: { now: ModelChoice; kept: readonly ModelChoice[]; ready: readonly BotEngineChoice[]; forBot: boolean }): ModelOption[] {
  const out: ModelOption[] = [];
  const add = (choice: ModelChoice, group: string) => {
    if (!out.some((o) => sameModel(o.choice, choice, forBot))) out.push({ choice, label: modelWords(choice, forBot), group });
  };
  if (forBot) add(AS_SET, translate('chatModelThisBot'));
  for (const k of kept) add(k, translate('chatModelKept'));
  const claude = engineName('claude');
  // A chat with no bot runs on Claude Code without being told to.
  for (const model of CHAT_MODELS) add({ engine: forBot ? 'claude' : null, model, effort: null }, claude);
  const other = translate('chatModelOther');
  for (const engine of ready) if (engine !== 'claude') add({ engine, model: '', effort: null }, other);
  if (!out.some((o) => sameModel(o.choice, now, forBot))) add({ ...now, effort: null }, engineOf(now, forBot) === 'claude' ? claude : other);
  // One heading, one place.
  const groups = [...new Set(out.map((o) => o.group))];
  return groups.flatMap((g) => out.filter((o) => o.group === g));
}

const fold = (s: string): string => s.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');

/** The one item that a typed word names, or is the only one to start with; null when none or several do. */
export function matchOne<T>(typed: string, all: readonly T[], words: (item: T) => readonly string[]): T | null {
  const want = fold(typed);
  if (want === '') return null;
  const exact = all.filter((item) => words(item).map(fold).includes(want));
  if (exact.length > 0) return exact.length === 1 ? (exact[0] as T) : null;
  const starts = all.filter((item) => words(item).some((w) => fold(w).startsWith(want)));
  return starts.length === 1 ? (starts[0] as T) : null;
}

/** What `/model` names: a model of Claude's, an engine, or a model id for the engine the chat runs on. */
export function typedChoice(typed: string, now: ModelChoice, forBot: boolean): ModelChoice | null {
  const claude = forBot ? ('claude' as const) : null;
  const model = matchOne(typed, CHAT_MODELS, (m) => [m === '' ? 'default' : m, translate(MODEL_KEYS[m])]);
  if (model !== null) return { engine: claude, model, effort: null };
  const engine = matchOne(typed, BOT_ENGINE_CHOICES, (e) => [e, engineName(e)]);
  if (engine !== null) return { engine: engine === 'claude' ? claude : engine, model: '', effort: null };
  const runsOn = engineOf(now, forBot);
  const id = typed.trim();
  if (!isModelName(id)) return null;
  if (/^claude-/i.test(id)) return { engine: claude, model: id, effort: null };
  return runsOn !== null && runsOn !== 'claude' ? { engine: runsOn, model: id, effort: null } : null;
}

const REFUSED: Readonly<Record<string, MessageKey>> = {
  ENGINE_NOT_CONNECTED: 'chatModelNotConnected',
  ENGINE_NOT_ALLOWED: 'chatModelNotAllowed',
  CHAT_NOT_ALLOWED: 'chatModelNotHere',
  SECRET_IN_TEXT: 'keyOutToSave',
};
/** Why main did not take a pick, and what the chat stays on. */
export function refusedWords(code: string, asked: ModelChoice, now: ModelChoice, forBot: boolean): string {
  const engine = engineOf(asked, forBot);
  return fillTemplate(translate(REFUSED[code] ?? 'slashModelFailed'), { engine: engine === null ? modelWords(asked, forBot) : engineName(engine), model: modelWords(now, forBot) });
}
