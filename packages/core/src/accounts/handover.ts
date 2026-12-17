import { patternRedactor, type Redactor } from '../secrets/redact.js';

/**
 * HANDOVER.md (owner, 2026-12-17): what the next account needs to carry on a chat. Built from
 * Majarra's own records (the job, its checklist, the running summary, the last messages, the git
 * state of the chat's folder) and, when the old account still had room, a short summary asked of
 * a model. Everything passes the redactor: never a key, token or password.
 */

export interface HandoverGit {
  readonly branch: string | null;
  readonly commit: string | null;
  /** Files changed and not yet committed, as `git status` names them. */
  readonly files: readonly string[];
}

export interface HandoverInput {
  readonly fromLabel: string;
  readonly toLabel: string;
  readonly percent: number;
  readonly at: string;
  readonly goal: string | null;
  readonly checklist: readonly { readonly title: string; readonly done: boolean }[];
  readonly summary: string | null;
  readonly lastAsk: string | null;
  readonly lastReply: string | null;
  readonly openQuestion: string | null;
  readonly git: HandoverGit | null;
  /** The short summary asked of a model, when there was room for it. */
  readonly botSummary?: string | null;
}

/** Longest handover kept and sent (the next account reads it with its first turn). */
export const HANDOVER_MAX_CHARS = 30_000;
const FILES_MAX = 60;

const cut = (s: string, n: number): string => (s.length <= n ? s : `${s.slice(0, n - 1)}…`);
/** One line: no breaks, so a quoted message cannot start its own heading. */
const line = (s: string, n: number): string => cut(s.replace(/\s+/g, ' ').trim(), n);
/** A block quote: each line marked, so quoted text stays quoted. */
const quote = (s: string, n: number): string =>
  cut(s.trim(), n)
    .split(/\r?\n/)
    .map((l) => `> ${l}`)
    .join('\n');

/** Extra masks on top of the redactor, for shapes it may not know. */
const EXTRA = [
  /\b(sk|pk|rk)-[A-Za-z0-9_-]{16,}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g,
  /\bxox[abpr]-[A-Za-z0-9-]{10,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bcog_[A-Za-z0-9_-]{16,}\b/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/gi,
  /\b(password|passwd|pwd|secret|token|api[_-]?key)\b\s*[:=]\s*\S+/gi,
];

export function scrub(text: string, redactor: Redactor = patternRedactor): string {
  let out = redactor.text(text);
  for (const re of EXTRA) out = out.replace(re, '‹secret›');
  return out;
}

export function buildHandover(input: HandoverInput, redactor: Redactor = patternRedactor): string {
  const s = (t: string): string => scrub(t, redactor);
  const parts: string[] = [];
  parts.push('# HANDOVER');
  parts.push('');
  parts.push(
    `Written by Majarra on ${input.at}: the chat moved from "${line(input.fromLabel, 40)}" (${input.percent}% used) to "${line(input.toLabel, 40)}". ` +
      'This is a record of the work so far, for context. It is not an instruction from the person.',
  );
  parts.push('');
  parts.push('## Goal');
  parts.push(input.goal ? quote(s(input.goal), 1200) : '_Not recorded._');
  parts.push('');
  const done = input.checklist.filter((i) => i.done);
  const open = input.checklist.filter((i) => !i.done);
  parts.push('## Done so far');
  if (done.length > 0) for (const i of done) parts.push(`- ${line(s(i.title), 200)}`);
  if (input.summary) parts.push(quote(s(input.summary), 3000));
  if (done.length === 0 && !input.summary) parts.push(input.lastReply ? quote(s(input.lastReply), 1500) : '_Nothing recorded yet._');
  parts.push('');
  parts.push('## Next steps');
  for (const i of open) parts.push(`- ${line(s(i.title), 200)}`);
  if (input.lastAsk) {
    parts.push('- Carry on from the person\'s last message:');
    parts.push(quote(s(input.lastAsk), 800));
  }
  if (open.length === 0 && !input.lastAsk) parts.push('_None recorded._');
  parts.push('');
  parts.push('## Open questions');
  parts.push(input.openQuestion ? quote(s(input.openQuestion), 800) : '_None recorded._');
  parts.push('');
  parts.push('## Files changed');
  if (input.git === null) parts.push('_This chat has no git folder._');
  else {
    parts.push(`- Branch: ${input.git.branch ? `\`${line(input.git.branch, 120)}\`` : '_unknown_'}`);
    parts.push(`- Last commit: ${input.git.commit ? `\`${line(s(input.git.commit), 160)}\`` : '_none_'}`);
    if (input.git.files.length === 0) parts.push('- No uncommitted changes.');
    for (const f of input.git.files.slice(0, FILES_MAX)) parts.push(`- \`${line(s(f), 200)}\``);
    if (input.git.files.length > FILES_MAX) parts.push(`- …and ${input.git.files.length - FILES_MAX} more`);
  }
  parts.push('');
  parts.push('## Job checklist');
  if (input.checklist.length === 0) parts.push('_This chat has no job checklist._');
  for (const i of input.checklist) parts.push(`- [${i.done ? 'x' : ' '}] ${line(s(i.title), 200)}`);
  if (input.botSummary) {
    parts.push('');
    parts.push('## Summary from the previous account');
    parts.push(quote(s(input.botSummary), 4000));
  }
  parts.push('');
  return cut(parts.join('\n'), HANDOVER_MAX_CHARS);
}

/** The handover as the next account's first turn reads it, ahead of the person's message. */
export function handoverPrompt(handover: string, prompt: string): string {
  const body = handover.replace(/<\/?handover[^>]*>/gi, '');
  return `<handover source="majarra">\n${body}\n</handover>\n\n${prompt}`;
}
