/**
 * The bot editor's form (P2-F2): what the person typed, checked with the same rules as the shared
 * bot schemas (packages/shared/src/bot.ts), and turned into a bot.create payload or the smallest
 * bot.update patch. Main checks everything again; this only lets the form answer inline.
 */
import {
  API_ENGINE_IDS,
  BOT_ABOUT_MAX,
  BOT_FALLBACKS_MAX,
  type BotFallbackView,
  BOT_NAME_MAX,
  BOT_ROLE_PROMPT_MAX,
  type ApprovalLevel,
  type BotAvatar,
  type BotEngineChoice,
  type BotFields,
  type BotSuggestion,
  type BotSummary,
  type BotTone,
} from '../bridge';

/** Highest daily budget, in US dollars (BOT_BUDGET_MAX_USD in shared). */
export const BOT_BUDGET_MAX = 1000;
const BOT_MODEL_MAX = 100;

/**
 * Model aliases the Claude Code CLI understands, offered as choices. 'default' sends no model, so
 * the CLI picks its own; 'other' takes any id that passes the schema's pattern.
 */
export const MODEL_CHOICES = Object.freeze(['default', 'opus', 'sonnet', 'haiku', 'other'] as const);
export type ModelChoice = (typeof MODEL_CHOICES)[number];
/** P3-B6: engines that always run on the model set in the tool itself; a backup on one has no model. */
export const ENGINE_OWN_MODEL: readonly BotEngineChoice[] = ['opencode', 'devin'];
/**
 * The aliases are Claude's; on another engine only its default or a typed id make sense. P3-B6:
 * OpenCode runs on the model picked in OpenCode itself (Majarra does not pass it one yet); Devin
 * picks its own model in Cognition's cloud.
 */
export function modelChoicesFor(engine: BotEngineChoice): readonly ModelChoice[] {
  if (engine === 'claude') return MODEL_CHOICES;
  return ENGINE_OWN_MODEL.includes(engine) ? ['default'] : ['default', 'other'];
}
const ALIASES: readonly string[] = ['opus', 'sonnet', 'haiku'];

/**
 * P3-F1: the model the draft picks, as the cost line matches it: an alias as is, a typed id
 * trimmed, and null for the engine's default (or nothing typed yet).
 */
export function pickedModel(d: Pick<BotDraft, 'model' | 'modelOther'>): string | null {
  if (d.model === 'default') return null;
  if (d.model === 'other') return d.modelOther.trim() === '' ? null : d.modelOther.trim();
  return d.model;
}

/** Whether a bot on this engine may have a light model (API engines only). */
export const isApiEngineChoice = (engine: BotEngineChoice): boolean => (API_ENGINE_IDS as readonly string[]).includes(engine);

/** Model servers on this PC: free, whatever they answer. */
const FREE_ENGINES: readonly BotEngineChoice[] = ['ollama', 'lmstudio'];
/**
 * Whether Majarra pays for a run on this engine with the person's key: a model API, and only then
 * does a daily cap hold. Every tool with a sign-in of its own is never capped, and a model on this
 * PC is free.
 */
export const spendsMoney = (engine: BotEngineChoice): boolean => isApiEngineChoice(engine) && !FREE_ENGINES.includes(engine);
/** A role in a model team stops at its own cap by the cost its tool reports, so OpenCode can have one there. */
export const capsRole = (engine: BotEngineChoice): boolean => engine === 'opencode' || spendsMoney(engine);
/** OpenCode may be signed in with a paid account. Majarra can't tell and can't cap it, so the person is told. */
export const usesOpenCode = (d: { engine: BotEngineChoice; fallbacks: readonly { engine: BotEngineChoice }[] }): boolean =>
  d.engine === 'opencode' || d.fallbacks.some((f) => f.engine === 'opencode');
/** Whether this bot may spend money, on its own engine or on a backup. Only then does a daily cap mean money. */
export const botSpendsMoney = (d: { engine: BotEngineChoice; fallbacks: readonly { engine: BotEngineChoice }[] }): boolean =>
  spendsMoney(d.engine) || d.fallbacks.some((f) => spendsMoney(f.engine));
/** A tool that runs on a plan the person pays for by the month, with limits of its own. Devin bills in its own units. */
export const runsOnPlan = (engine: BotEngineChoice): boolean => !isApiEngineChoice(engine) && engine !== 'opencode' && engine !== 'devin';

/** Same rule as the Claude argv builder and the shared schema: never starts with '-'. */
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:\-[\]/]*$/;
/** Same characters the shared name schema refuses: C0/C1 controls and bidi embeddings/overrides/isolates. */
// eslint-disable-next-line no-control-regex
const UNSAFE_NAME_CHARS = /[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]/;

export type ToneChoice = 'default' | BotTone;

export interface BotDraft {
  name: string;
  avatar: BotAvatar;
  rolePrompt: string;
  /** P12-B12: how the bot describes itself. */
  description: string;
  engine: BotEngineChoice;
  model: ModelChoice;
  /** The id typed under "Other". */
  modelOther: string;
  /** P3-B7: backups in order; a blank model is that engine's default. */
  fallbacks: FallbackDraft[];
  /** P3-B7: the light model as typed; blank: none. Kept only on an API engine. */
  lightModel: string;
  /** P3-B12: when its plan is out of room, use a backup at once. Kept only with a backup. */
  skipFullPlan: boolean;
  approvalLevel: ApprovalLevel;
  /** No daily cap: budgetDaily null. */
  noCap: boolean;
  /** As typed. */
  budget: string;
  tone: ToneChoice;
}

export type DraftProblem =
  | 'nameBlank'
  | 'nameUnsafe'
  | 'modelInvalid'
  | 'budgetInvalid'
  | 'fallbackInvalid'
  | 'fallbackRepeat'
  | 'lightInvalid'
  | 'lightSame';
export type DraftField = 'name' | 'model' | 'budget' | 'fallbacks' | 'light';

/** P3-B7: one backup as the form holds it: an engine and the model as typed (blank: its default). */
export interface FallbackDraft {
  engine: BotEngineChoice;
  model: string;
}

export function draftFor(bot: BotSummary | null, avatar: BotAvatar = 'sky'): BotDraft {
  if (!bot) {
    return {
      name: '',
      avatar,
      rolePrompt: '',
      description: '',
      engine: 'claude',
      model: 'default',
      modelOther: '',
      fallbacks: [],
      lightModel: '',
      skipFullPlan: false,
      approvalLevel: 'ask_risky',
      noCap: true,
      budget: '',
      tone: 'default',
    };
  }
  const engine: BotEngineChoice = bot.engine;
  const alias = engine === 'claude' && bot.model !== null && ALIASES.includes(bot.model);
  const model: ModelChoice = bot.model === null || ENGINE_OWN_MODEL.includes(engine) ? 'default' : alias ? (bot.model as ModelChoice) : 'other';
  return {
    name: bot.name,
    avatar: bot.avatar,
    rolePrompt: bot.rolePrompt,
    description: bot.description,
    engine,
    model,
    modelOther: model === 'other' ? (bot.model ?? '') : '',
    fallbacks: bot.fallbacks.map((f) => ({ engine: f.engine, model: f.model ?? '' })),
    lightModel: bot.lightModel ?? '',
    skipFullPlan: bot.skipFullPlan,
    approvalLevel: bot.approvalLevel,
    noCap: bot.budgetDaily === null,
    budget: bot.budgetDaily === null ? '' : String(bot.budgetDaily),
    tone: bot.tone ?? 'default',
  };
}

/**
 * P12-B10: the editor's form filled from a drafted bot. The model stays the engine's default, and
 * the approval level is the drafted one, which main already kept at or below the default.
 */
export function fromSuggestion(s: BotSuggestion): BotDraft {
  return {
    name: s.name,
    avatar: s.avatar,
    rolePrompt: s.rolePrompt,
    description: s.description,
    engine: s.engine,
    model: 'default',
    modelOther: '',
    fallbacks: [],
    lightModel: '',
    skipFullPlan: false,
    approvalLevel: s.approvalLevel,
    noCap: s.budgetDaily === null,
    budget: s.budgetDaily === null ? '' : String(s.budgetDaily),
    tone: s.tone ?? 'default',
  };
}

/** The draft on another engine: a Claude alias does not carry over, so the model goes back to the default. */
export function withEngine(d: BotDraft, engine: BotEngineChoice): BotDraft {
  // A light model is only for API engines: a subscription CLI is never rerouted.
  return settleCap({ ...d, engine, model: modelChoicesFor(engine).includes(d.model) ? d.model : 'default', lightModel: isApiEngineChoice(engine) ? d.lightModel : '' });
}

/** A bot that spends no money has no field for a daily cap, so a cap that can't be read must not stay behind it. */
export const settleCap = (d: BotDraft): BotDraft => (!d.noCap && !botSpendsMoney(d) && parseBudget(d.budget) === null ? { ...d, noCap: true, budget: '' } : d);

/**
 * P3-B12: whether the editor offers "use a backup at once when its plan is out of room": only a
 * subscription tool has a plan to run out of, and only a bot with a backup can use it.
 */
export const offersPlanSpread = (d: Pick<BotDraft, 'engine' | 'fallbacks'>): boolean => !isApiEngineChoice(d.engine) && d.fallbacks.length > 0;

export function parseBudget(text: string): number | null {
  const plain = text.trim().replace(',', '.');
  if (!/^\d{1,4}(\.\d{1,2})?$/.test(plain)) return null;
  const n = Number(plain);
  return n >= 0 && n <= BOT_BUDGET_MAX ? n : null;
}

export const isModelId = (v: string): boolean => v.length <= BOT_MODEL_MAX && MODEL_ID.test(v);

const modelOf = (d: BotDraft): string | null => (d.model === 'default' ? null : d.model === 'other' ? d.modelOther.trim() : d.model);
const lightOf = (d: BotDraft): string | null => (isApiEngineChoice(d.engine) && d.lightModel.trim() !== '' ? d.lightModel.trim() : null);
const fallbacksOf = (d: BotDraft): BotFallbackView[] =>
  d.fallbacks
    .slice(0, BOT_FALLBACKS_MAX)
    .map((f) => ({ engine: f.engine, model: f.model.trim() === '' || ENGINE_OWN_MODEL.includes(f.engine) ? null : f.model.trim() }));

/** What is wrong with the draft, by field; empty when it can be saved. */
export function draftProblems(d: BotDraft): Partial<Record<DraftField, DraftProblem>> {
  const out: Partial<Record<DraftField, DraftProblem>> = {};
  const name = d.name.trim();
  if (name === '') out.name = 'nameBlank';
  else if (UNSAFE_NAME_CHARS.test(name)) out.name = 'nameUnsafe';
  if (d.model === 'other' && !isModelId(d.modelOther.trim())) out.model = 'modelInvalid';
  if (!d.noCap && parseBudget(d.budget) === null) out.budget = 'budgetInvalid';
  const backups = fallbacksOf(d);
  if (d.fallbacks.some((f) => f.model.trim() !== '' && !isModelId(f.model.trim()))) out.fallbacks = 'fallbackInvalid';
  else {
    // A backup on the bot's own engine and model, or listed twice, would only fail the same way.
    const keys = [`${d.engine}\u0000${modelOf(d) ?? ''}`, ...backups.map((f) => `${f.engine}\u0000${f.model ?? ''}`)];
    if (new Set(keys).size !== keys.length) out.fallbacks = 'fallbackRepeat';
  }
  const light = lightOf(d);
  if (light !== null && !isModelId(light)) out.light = 'lightInvalid';
  else if (light !== null && light === modelOf(d)) out.light = 'lightSame';
  return out;
}

type Fields = Required<BotFields> & { name: string; avatar: BotAvatar };

function fieldsOf(d: BotDraft): Fields {
  return {
    name: d.name.trim().slice(0, BOT_NAME_MAX),
    avatar: d.avatar,
    rolePrompt: d.rolePrompt.slice(0, BOT_ROLE_PROMPT_MAX),
    description: d.description.trim().slice(0, BOT_ABOUT_MAX),
    engine: d.engine,
    model: modelOf(d),
    fallbacks: fallbacksOf(d),
    lightModel: lightOf(d),
    skipFullPlan: offersPlanSpread(d) && d.skipFullPlan,
    approvalLevel: d.approvalLevel,
    budgetDaily: d.noCap ? null : parseBudget(d.budget),
    tone: d.tone === 'default' ? null : d.tone,
  };
}

/** bot.create payload. Call only when draftProblems is empty. */
export function createPayload(d: BotDraft): Fields {
  return fieldsOf(d);
}

/** Only what changed against the stored bot; null when nothing did. */
export function patchFor(bot: BotSummary, d: BotDraft): (BotFields & { name?: string; avatar?: BotAvatar }) | null {
  const next = fieldsOf(d);
  const patch: Record<string, unknown> = {};
  const keys = ['name', 'avatar', 'rolePrompt', 'description', 'engine', 'model', 'lightModel', 'skipFullPlan', 'approvalLevel', 'budgetDaily', 'tone'] as const;
  for (const key of keys) if (next[key] !== bot[key]) patch[key] = next[key];
  if (JSON.stringify(next.fallbacks) !== JSON.stringify(bot.fallbacks)) patch.fallbacks = next.fallbacks;
  return Object.keys(patch).length > 0 ? (patch as BotFields & { name?: string; avatar?: BotAvatar }) : null;
}
