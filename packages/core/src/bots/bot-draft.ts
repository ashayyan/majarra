import {
  APPROVAL_LEVELS,
  AVAILABLE_BOT_ENGINES,
  BOT_ABOUT_MAX,
  BOT_AVATARS,
  BOT_BUDGET_MAX_USD,
  BOT_NAME_MAX,
  BOT_ROLE_PROMPT_MAX,
  BOT_TONES,
  type ApprovalLevel,
  type BotDraft,
} from '@majarra/shared';

/**
 * P12-B10: a bot from the person's own words. The small model drafts a name, a role, an engine,
 * an approval level, a daily budget and a tone; the person sees the draft in the bot editor and
 * nothing is created until they press Create there. The draft never asks for more freedom than
 * the person's default level for new bots, and when the model is missing, slow or makes no sense,
 * the draft is built from the words alone.
 */

export interface BotDraftContext {
  /** Engines a new bot may use here; the first is the fallback. */
  readonly engines?: readonly (typeof AVAILABLE_BOT_ENGINES)[number][];
  /** Names already used by live bots; the draft picks another. */
  readonly takenNames?: readonly string[];
  /** The highest level a draft may set: the person's default for new bots. */
  readonly defaultLevel?: ApprovalLevel;
}

/** Most characters of the model's answer read; a draft is far shorter. */
export const BOT_DRAFT_OUTPUT_MAX = 6_000;
/** Words of the description a name made from words keeps. */
const NAME_WORDS = 3;
const UNSAFE = /[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]/g; // eslint-disable-line no-control-regex

const rank = (level: ApprovalLevel): number => APPROVAL_LEVELS.indexOf(level);

/** The lower of the two levels: a draft never asks for more than the person's default. */
export function capLevel(level: ApprovalLevel, cap: ApprovalLevel): ApprovalLevel {
  return rank(level) <= rank(cap) ? level : cap;
}

/** The request for the small model: the person's words in, one JSON object out. */
export function botDraftRequest(description: string): { prompt: string; instructions: string; maxOutputChars: number } {
  const arabic = /[؀-ۿ]/.test(description);
  return {
    instructions: [
      'You draft a helper bot for a desktop app from the description the person wrote.',
      'Answer with one JSON object and nothing else, with these keys:',
      `"name": a short name, at most ${BOT_NAME_MAX} characters, in the language of the description;`,
      '"role": the bot\'s instructions in the second person, what it does and how, at most 1500 characters;',
      `"about": one sentence on what the bot does, in the first person, at most ${BOT_ABOUT_MAX} characters;`,
      `"engine": one of ${AVAILABLE_BOT_ENGINES.map((e) => `"${e}"`).join(', ')} ("claude" unless the description names another);`,
      '"approval": "ask_always" when its work touches money, people or anything hard to undo, otherwise "ask_risky";',
      `"budget": a daily budget in US dollars from 0 to ${BOT_BUDGET_MAX_USD}, or null when the description names none;`,
      `"tone": one of ${BOT_TONES.map((t) => `"${t}"`).join(', ')}, or null.`,
      arabic ? 'Write the name and role in Arabic.' : 'Write the name and role in the language of the description.',
    ].join('\n'),
    prompt: `The person's description of the bot:\n"""\n${description}\n"""`,
    maxOutputChars: BOT_DRAFT_OUTPUT_MAX,
  };
}

function cleanName(raw: string): string {
  return raw.replace(UNSAFE, '').replace(/\s+/g, ' ').trim().slice(0, BOT_NAME_MAX).trim();
}

const nameKey = (name: string): string => name.trim().normalize('NFC').toLowerCase();

/** A name no live bot has, by adding 2, 3 and so on (compared as the bot store does). */
export function freeName(name: string, taken: readonly string[]): string {
  const used = new Set(taken.map(nameKey));
  if (!used.has(nameKey(name))) return name;
  for (let n = 2; n < 100; n += 1) {
    const suffix = ` ${n}`;
    const candidate = `${name.slice(0, BOT_NAME_MAX - suffix.length).trimEnd()}${suffix}`;
    if (!used.has(nameKey(candidate))) return candidate;
  }
  return name;
}

function avatarFor(name: string): (typeof BOT_AVATARS)[number] {
  let hash = 0;
  for (const ch of name) hash = (hash * 31 + (ch.codePointAt(0) ?? 0)) >>> 0;
  return BOT_AVATARS[hash % BOT_AVATARS.length] ?? 'sky';
}

/** The first sentence of the words, on one line: a description to start from. */
function firstSentence(words: string): string {
  const line = words.replace(UNSAFE, ' ').replace(/\s+/g, ' ').trim();
  const end = line.search(/[.!?؟。](\s|$)/u);
  return (end < 0 ? line : line.slice(0, end + 1)).slice(0, BOT_ABOUT_MAX).trim();
}

function nameFromWords(description: string): string {
  const words = description
    .replace(UNSAFE, '')
    .split(/\s+/)
    .map((w) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''))
    .filter((w) => w !== '');
  const name = cleanName(words.slice(0, NAME_WORDS).join(' '));
  return name === '' ? 'Bot' : name;
}

function finish(
  fields: {
    name: string;
    rolePrompt: string;
    description: string;
    engine: string;
    approvalLevel: ApprovalLevel;
    budgetDaily: number | null;
    tone: BotDraft['tone'];
  },
  source: BotDraft['source'],
  context: BotDraftContext,
): BotDraft {
  const engines = context.engines ?? AVAILABLE_BOT_ENGINES;
  const fallbackEngine = engines[0] ?? 'claude';
  const engine = engines.find((e) => e === fields.engine) ?? fallbackEngine;
  const name = freeName(fields.name, context.takenNames ?? []);
  return {
    name,
    avatar: avatarFor(name),
    rolePrompt: fields.rolePrompt.slice(0, BOT_ROLE_PROMPT_MAX),
    description: fields.description.slice(0, BOT_ABOUT_MAX).trim(),
    engine,
    approvalLevel: capLevel(fields.approvalLevel, context.defaultLevel ?? 'ask_risky'),
    budgetDaily: fields.budgetDaily,
    tone: fields.tone,
    source,
  };
}

/** The draft from the person's words alone: their words become the role, the first words the name. */
export function botDraftFromWords(description: string, context: BotDraftContext = {}): BotDraft {
  const words = description.trim();
  return finish(
    { name: nameFromWords(words), rolePrompt: words, description: firstSentence(words), engine: 'claude', approvalLevel: 'ask_risky', budgetDaily: null, tone: null },
    'words',
    context,
  );
}

/** The model's draft, checked field by field; null when it holds no usable name and role. */
export function parseBotDraft(output: string, context: BotDraftContext = {}): BotDraft | null {
  const start = output.indexOf('{');
  const end = output.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(output.slice(start, end + 1));
  } catch {
    return null;
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const v = raw as Record<string, unknown>;
  const name = typeof v['name'] === 'string' ? cleanName(v['name']) : '';
  const role = typeof v['role'] === 'string' ? v['role'].replace(UNSAFE, (c) => (c === '\n' || c === '\t' ? c : '')).trim() : '';
  if (name === '' || role === '') return null;
  const about = typeof v['about'] === 'string' ? v['about'].replace(UNSAFE, ' ').replace(/\s+/g, ' ').trim() : '';
  const approval = APPROVAL_LEVELS.find((l) => l === v['approval']) ?? 'ask_risky';
  const budget = v['budget'];
  const budgetDaily =
    typeof budget === 'number' && Number.isFinite(budget) && budget >= 0 ? Math.min(Math.round(budget * 100) / 100, BOT_BUDGET_MAX_USD) : null;
  const tone = BOT_TONES.find((t) => t === v['tone']) ?? null;
  const engine = typeof v['engine'] === 'string' ? v['engine'] : 'claude';
  return finish({ name, rolePrompt: role, description: about, engine, approvalLevel: approval, budgetDaily, tone }, 'model', context);
}

/**
 * The draft for the editor: the model's when it answers sensibly, the words' otherwise. `ask` is
 * the small model's one-shot (BackgroundQueue.ask), null when there is none.
 */
export async function draftBot(
  description: string,
  context: BotDraftContext,
  ask: ((request: ReturnType<typeof botDraftRequest>) => Promise<string | null>) | null,
): Promise<BotDraft> {
  const words = description.trim();
  if (ask !== null) {
    try {
      const output = await ask(botDraftRequest(words));
      const drafted = output === null ? null : parseBotDraft(output, context);
      if (drafted !== null) return drafted;
    } catch {
      // The words still make a draft.
    }
  }
  return botDraftFromWords(words, context);
}
