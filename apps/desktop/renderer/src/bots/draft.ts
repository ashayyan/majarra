/**
 * The bot editor's form (P2-F2): what the person typed, checked with the same rules as the shared
 * bot schemas (packages/shared/src/bot.ts), and turned into a bot.create payload or the smallest
 * bot.update patch. Main checks everything again; this only lets the form answer inline.
 */
import {
  BOT_ABOUT_MAX,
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
/** The aliases are Claude's; on another engine only its default or a typed id make sense. */
export function modelChoicesFor(engine: BotEngineChoice): readonly ModelChoice[] {
  return engine === 'claude' ? MODEL_CHOICES : ['default', 'other'];
}
const ALIASES: readonly string[] = ['opus', 'sonnet', 'haiku'];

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
  approvalLevel: ApprovalLevel;
  /** No daily cap: budgetDaily null. */
  noCap: boolean;
  /** As typed; Arabic-Indic digits are fine. */
  budget: string;
  tone: ToneChoice;
}

export type DraftProblem = 'nameBlank' | 'nameUnsafe' | 'modelInvalid' | 'budgetInvalid';
export type DraftField = 'name' | 'model' | 'budget';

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
      approvalLevel: 'ask_risky',
      noCap: true,
      budget: '',
      tone: 'default',
    };
  }
  const engine: BotEngineChoice = bot.engine;
  const alias = engine === 'claude' && bot.model !== null && ALIASES.includes(bot.model);
  const model: ModelChoice = bot.model === null ? 'default' : alias ? (bot.model as ModelChoice) : 'other';
  return {
    name: bot.name,
    avatar: bot.avatar,
    rolePrompt: bot.rolePrompt,
    description: bot.description,
    engine,
    model,
    modelOther: model === 'other' ? (bot.model ?? '') : '',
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
    approvalLevel: s.approvalLevel,
    noCap: s.budgetDaily === null,
    budget: s.budgetDaily === null ? '' : String(s.budgetDaily),
    tone: s.tone ?? 'default',
  };
}

/** The draft on another engine: a Claude alias does not carry over, so the model goes back to the default. */
export function withEngine(d: BotDraft, engine: BotEngineChoice): BotDraft {
  return { ...d, engine, model: modelChoicesFor(engine).includes(d.model) ? d.model : 'default' };
}

/** Arabic-Indic and Persian digits and the Arabic decimal separator, as Latin. */
export function latinDigits(text: string): string {
  return text
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٫,]/g, '.');
}

export function parseBudget(text: string): number | null {
  const plain = latinDigits(text.trim());
  if (!/^\d{1,4}(\.\d{1,2})?$/.test(plain)) return null;
  const n = Number(plain);
  return n >= 0 && n <= BOT_BUDGET_MAX ? n : null;
}

export const isModelId = (v: string): boolean => v.length <= BOT_MODEL_MAX && MODEL_ID.test(v);

const modelOf = (d: BotDraft): string | null => (d.model === 'default' ? null : d.model === 'other' ? d.modelOther.trim() : d.model);

/** What is wrong with the draft, by field; empty when it can be saved. */
export function draftProblems(d: BotDraft): Partial<Record<DraftField, DraftProblem>> {
  const out: Partial<Record<DraftField, DraftProblem>> = {};
  const name = d.name.trim();
  if (name === '') out.name = 'nameBlank';
  else if (UNSAFE_NAME_CHARS.test(name)) out.name = 'nameUnsafe';
  if (d.model === 'other' && !isModelId(d.modelOther.trim())) out.model = 'modelInvalid';
  if (!d.noCap && parseBudget(d.budget) === null) out.budget = 'budgetInvalid';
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
  const keys = ['name', 'avatar', 'rolePrompt', 'description', 'engine', 'model', 'approvalLevel', 'budgetDaily', 'tone'] as const;
  for (const key of keys) if (next[key] !== bot[key]) patch[key] = next[key];
  return Object.keys(patch).length > 0 ? (patch as BotFields & { name?: string; avatar?: BotAvatar }) : null;
}
