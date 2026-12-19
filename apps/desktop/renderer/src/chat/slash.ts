/**
 * Slash commands in the composer (P8-F2, composer audit). A draft that is a whole `/command …` is
 * handled in the app and never sent to the engine. Typing `/` opens a list of the commands,
 * filtered as you type by name or by what they do, in either language. A `/word` that is no
 * command says so; `//…` sends the words as a message with one slash taken off, and a path such as
 * `/home/me/file` is a message as it is.
 */
import { translate, type MessageKey } from '../i18n';
import { CHAT_MODELS, MODE_KEYS, type ChatModel } from './ChatPicks';
import { CHAT_MODES, type ChatMode } from '../bridge';

export const SLASH_NAMES = ['model', 'mode', 'new', 'attach', 'skills', 'help'] as const;
export type SlashName = (typeof SLASH_NAMES)[number];

export interface SlashCommand {
  readonly name: SlashName;
  /** Other words that run it: Arabic names and a few common English ones. */
  readonly aliases: readonly string[];
  /** What it does, shown in the list and the shortcuts sheet. */
  readonly label: MessageKey;
  /** Shown after the name when it takes words, such as `<model>`. */
  readonly arg?: MessageKey;
}

export const SLASH_COMMANDS: readonly SlashCommand[] = Object.freeze([
  { name: 'model', aliases: ['نموذج', 'موديل'], label: 'slashCmdModel', arg: 'slashArgModel' },
  { name: 'mode', aliases: ['وضع', 'permissions'], label: 'slashCmdMode', arg: 'slashArgMode' },
  { name: 'new', aliases: ['clear', 'جديد', 'جديدة', 'مسح'], label: 'slashCmdNew' },
  { name: 'attach', aliases: ['file', 'إرفاق', 'ارفاق'], label: 'slashCmdAttach' },
  { name: 'skills', aliases: ['skill', 'مهارات', 'المهارات'], label: 'slashCmdSkills' },
  { name: 'help', aliases: ['?', 'مساعدة', 'أوامر', 'اوامر'], label: 'slashCmdHelp' },
]);

export type Slash = { readonly command: SlashName; readonly arg: string } | { readonly command: null; readonly typed: string };

const fold = (s: string): string => s.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');

/** The command a word names (its name or an alias), or null. */
export function findSlash(word: string, commands: readonly SlashCommand[] = SLASH_COMMANDS): SlashCommand | null {
  const want = fold(word);
  return commands.find((c) => c.name === want || c.aliases.some((a) => fold(a) === want)) ?? null;
}

/**
 * The draft as a slash command, or null when it is a message. `{ command: null }` is a `/word`
 * that is no command. `//…` and a path (`/a/b`) are messages.
 */
export function readSlash(draft: string): Slash | null {
  const m = /^\s*\/([\p{L}\p{N}_?-]+)(?:\s+([\s\S]*?))?\s*$/u.exec(draft);
  if (!m || m[1] === undefined) return null;
  const found = findSlash(m[1]);
  if (!found) return { command: null, typed: m[1] };
  return { command: found.name, arg: (m[2] ?? '').trim() };
}

/** `//words` is sent as `/words`; anything else as it is. */
export function unescapeSlash(draft: string): string {
  return /^\s*\/\//.test(draft) ? draft.replace('/', '') : draft;
}

/** The query the open list filters by: the draft is `/` and one word still being typed. Null when the list is shut. */
export function slashQuery(draft: string): string | null {
  const m = /^\/([^\s/]*)$/.exec(draft);
  return m ? (m[1] ?? '') : null;
}

/**
 * The commands for `query`: those whose name or alias starts with it first, then (from three
 * letters) those whose description contains it, in either language. An empty query lists all.
 */
export function filterSlash(query: string, commands: readonly SlashCommand[] = SLASH_COMMANDS): SlashCommand[] {
  const want = fold(query);
  if (want === '') return [...commands];
  const starts = commands.filter((c) => [c.name, ...c.aliases].some((w) => fold(w).startsWith(want)));
  // Words inside a description count from three letters on: fewer match too much.
  if (want.length < 3) return starts;
  const says = commands.filter((c) => !starts.includes(c) && (['ar', 'en'] as const).some((l) => fold(translate(l, c.label)).includes(want)));
  return [...starts, ...says];
}

/** The draft is exactly `/model`, so the model picker shows under the box. */
export function typingModel(draft: string): boolean {
  const slash = readSlash(draft);
  return slash !== null && slash.command === 'model' && slash.arg === '';
}

/**
 * The model a `/model <name>` names: its id (opus, sonnet, haiku, default) or its name in either
 * language. A name that is the start of exactly one choice counts too. Null when none or several match.
 */
export function matchModel(arg: string, names: (model: ChatModel) => readonly string[]): ChatModel | null {
  return matchOne(arg, CHAT_MODELS, (m) => [m === '' ? 'default' : m, ...names(m)]);
}

const MODE_WORDS: Readonly<Record<ChatMode, readonly string[]>> = {
  ask_always: ['ask_always', 'always', 'ask'],
  ask_risky: ['ask_risky', 'risky', 'supervised'],
  full_access: ['full_access', 'full'],
};

/** The mode a `/mode <name>` names, by its id, a short word or its name in either language. */
export function matchMode(arg: string): ChatMode | null {
  return matchOne(arg, CHAT_MODES, (m) => [...MODE_WORDS[m], translate('ar', MODE_KEYS[m]), translate('en', MODE_KEYS[m])]);
}

function matchOne<T>(arg: string, all: readonly T[], words: (item: T) => readonly string[]): T | null {
  const want = fold(arg);
  if (want === '') return null;
  const exact = all.filter((m) => words(m).map(fold).includes(want));
  if (exact.length === 1) return exact[0] as T;
  if (exact.length > 1) return null;
  const starts = all.filter((m) => words(m).some((w) => fold(w).startsWith(want)));
  return starts.length === 1 ? (starts[0] as T) : null;
}

const SKILL_REF = /^\s*\/[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?(?=\s|$)\s*/;

/** True when the draft starts with this skill's `/name`. */
export function hasSkillRef(draft: string, name: string): boolean {
  const m = SKILL_REF.exec(draft);
  return m !== null && m[0].trim() === `/${name}`;
}

/** The draft without the skill reference at its start (the composer's skill switch turned off). */
export function withoutSkillRef(draft: string): string {
  return /^\s*\/model\b/i.test(draft) ? draft : draft.replace(SKILL_REF, '');
}

/**
 * "Use in this chat": the draft with `/name ` at its start, the way a routine names a skill. A
 * skill reference already there is replaced, so the draft names one skill; the rest is kept.
 */
export function withSkillRef(draft: string, name: string): string {
  const rest = /^\s*\/model\b/i.test(draft) ? draft.trimStart() : draft.replace(SKILL_REF, '').trimStart();
  return rest === '' ? `/${name} ` : `/${name} ${rest}`;
}
