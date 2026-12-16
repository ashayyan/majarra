/**
 * P8-F2 slash commands in the composer. Only `/model` for now: `/model` alone opens the inline
 * model picker, `/model <name>` picks the one model that name matches. A slash command is handled
 * in the app and never sent to the engine.
 */
import { CHAT_MODELS, type ChatModel } from './ChatPicks';

export type Slash = { readonly command: 'model'; readonly arg: string };

/** The draft as a slash command, or null when it is a message. Only a whole `/model …` draft counts. */
export function readSlash(draft: string): Slash | null {
  const m = /^\s*\/model(?:\s+([\s\S]*?))?\s*$/i.exec(draft);
  if (!m) return null;
  return { command: 'model', arg: (m[1] ?? '').trim() };
}

/** The draft is on its way to `/model`, so the picker shows while it is typed. */
export function typingModel(draft: string): boolean {
  const head = draft.trimStart();
  return head.length > 1 && '/model'.startsWith(head.toLowerCase());
}

const fold = (s: string): string => s.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * The model a `/model <name>` names: its id (opus, sonnet, haiku, default) or its name in either
 * language. A name that is the start of exactly one choice counts too. Null when none or several match.
 */
export function matchModel(arg: string, names: (model: ChatModel) => readonly string[]): ChatModel | null {
  const want = fold(arg);
  if (want === '') return null;
  const words = (m: ChatModel): string[] => [m === '' ? 'default' : m, ...names(m)].map(fold);
  const exact = CHAT_MODELS.filter((m) => words(m).includes(want));
  if (exact.length === 1) return exact[0] as ChatModel;
  if (exact.length > 1) return null;
  const starts = CHAT_MODELS.filter((m) => words(m).some((w) => w.startsWith(want)));
  return starts.length === 1 ? (starts[0] as ChatModel) : null;
}

/** Skills pop-up: the whole draft is `/skills`, which opens the pop-up and sends nothing. */
export function isSkillsSlash(draft: string): boolean {
  return /^\s*\/skills\s*$/i.test(draft);
}

const SKILL_REF = /^\s*\/[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?(?=\s|$)\s*/;

/**
 * "Use in this chat": the draft with `/name ` at its start, the way a routine names a skill. A
 * skill reference already there is replaced, so the draft names one skill; the rest is kept.
 */
export function withSkillRef(draft: string, name: string): string {
  const rest = /^\s*\/model\b/i.test(draft) ? draft.trimStart() : draft.replace(SKILL_REF, '').trimStart();
  return rest === '' ? `/${name} ` : `/${name} ${rest}`;
}
