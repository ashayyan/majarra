import { botTurn, ownWords, replyText, type BotTurn, type ThreadDetail, type ThreadMessage, type ToolSummary } from '@majarra/shared';
import { htmlPage, htmlText } from '../documents/html.js';
import type { Redactor } from '../secrets/redact.js';

export interface ExportOptions {
  /** List what the bot did before each reply: each step's name and target, never its input. */
  readonly steps: boolean;
  /** Masks secrets in every word that goes out. */
  readonly redactor: Redactor;
  /** The name of the bot that wrote a reply; null when it is gone. */
  readonly nameOf: (botId: string) => string | null;
  readonly savedAt: Date;
}

/** One message as the file shows it: masked, with nothing left to look up. */
interface Said {
  readonly who: string;
  readonly at: string;
  readonly text: string;
  readonly steps: readonly { readonly name: string; readonly target: string | null; readonly failed: boolean }[];
}

/** 24 Dec 2026, 09:30, on this PC's clock. */
const when = (at: Date): string =>
  `${at.getDate()} ${at.toLocaleString('en-US', { month: 'short' })} ${at.getFullYear()}, ${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;

const savedLine = (at: Date): string => `Saved from Majarra on ${when(at)}. Secrets are masked.`;

/** The line that stands for a message Majarra or a team wrote for a bot. */
function workLine(turn: Exclude<BotTurn, { kind: 'plan' }>): string {
  switch (turn.kind) {
    case 'step':
      return `Step ${turn.n} of ${turn.total}: ${turn.title}`;
    case 'job':
      if (turn.team === null) return 'This bot was given a job.';
      return turn.role === null ? `This bot's part in ${turn.team}.` : `The team ${turn.team} gave ${turn.role} this job.`;
    case 'go_on':
      return 'The work goes on.';
    case 'refresh':
      return 'The tiles of a board get new data.';
  }
}

/** Who said a message and what it says to the person. */
function saidBy(m: ThreadMessage, nameOf: ExportOptions['nameOf']): { readonly who: string; readonly text: string } {
  if (m.role === 'assistant') return { who: (m.botId === undefined ? null : nameOf(m.botId)) ?? 'Majarra', text: replyText(m.text) };
  if (m.fromBot) return { who: 'Another bot', text: m.text };
  const turn = botTurn(m.text);
  if (turn !== null && turn.kind !== 'plan') return { who: 'Majarra', text: workLine(turn) };
  const { words, sent } = ownWords(turn === null ? m.text : turn.goal);
  return { who: 'You', text: sent === null ? words : `${words}\n\nSent with it, from ${sent.from}:\n${sent.text.replace(/^/gm, '> ')}` };
}

/**
 * The messages of a chat as the person reads them, each with who said it: what Majarra, a team or a
 * bot wrote for a bot is never theirs ("You"), and a goal planned again is said once.
 */
export function chatSaid(detail: Pick<ThreadDetail, 'messages'>, nameOf: ExportOptions['nameOf']): { readonly message: ThreadMessage; readonly who: string; readonly text: string }[] {
  const goals = new Set<string>();
  return detail.messages.flatMap((message) => {
    if (message.role !== 'user' && message.role !== 'assistant') return [];
    const turn = message.role === 'user' ? botTurn(message.text) : null;
    if (turn?.kind === 'plan') {
      if (goals.has(turn.goal)) return [];
      goals.add(turn.goal);
    }
    return [{ message, ...saidBy(message, nameOf) }];
  });
}

function readOut(detail: ThreadDetail, { steps, redactor, nameOf }: ExportOptions): { readonly title: string; readonly said: Said[] } {
  const step = (tool: ToolSummary): Said['steps'][number] => ({
    name: redactor.text(tool.name),
    target: tool.target === null ? null : redactor.text(tool.target),
    failed: tool.status === 'error',
  });
  const said = chatSaid(detail, nameOf).map(
    ({ message: m, who, text }): Said => ({ who, at: when(new Date(m.createdAt)), text: redactor.text(text).trim(), steps: steps ? (m.tools ?? []).map(step) : [] }),
  );
  return { title: redactor.text(detail.title), said: said.filter((m) => m.text !== '' || m.steps.length > 0) };
}

const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;

/** A line that opens a code block, or closes the one that `open` opened. */
function fenceOn(line: string, open: string | null): string | null {
  const [, mark = '', rest = ''] = FENCE.exec(line) ?? [];
  if (mark === '') return null;
  if (open === null) return mark.startsWith('`') && rest.includes('`') ? null : mark;
  return mark[0] === open[0] && mark.length >= open.length && rest.trim() === '' ? mark : null;
}

/** The text with a code block it left open closed, so that what follows it is not code. */
function closed(text: string): string {
  let open: string | null = null;
  for (const line of text.split('\n')) {
    const mark = fenceOn(line, open);
    if (mark !== null) open = open === null ? mark : null;
  }
  return open === null ? text : `${text}\n${open}`;
}

/** Text as inline code, in more backticks than it holds. */
function code(text: string): string {
  const line = text.replace(/\s+/g, ' ');
  const longest = Math.max(0, ...(line.match(/`+/g) ?? []).map((run) => run.length));
  const mark = '`'.repeat(longest + 1);
  return longest > 0 ? `${mark} ${line} ${mark}` : `${mark}${line}${mark}`;
}

/** The whole chat as Markdown. What was said stays word for word. */
export function exportMarkdown(detail: ThreadDetail, options: ExportOptions): string {
  const { title, said } = readOut(detail, options);
  const parts = said.flatMap((m) => [
    `## ${m.who}, ${m.at}`,
    ...(m.steps.length > 0 ? [m.steps.map((s) => `- ${s.name}${s.target === null ? '' : `: ${code(s.target)}`}${s.failed ? ' (failed)' : ''}`).join('\n')] : []),
    ...(m.text === '' ? [] : [closed(m.text)]),
  ]);
  return `${[`# ${title.replace(/\s+/g, ' ')}`, savedLine(options.savedAt), ...parts].join('\n\n')}\n`;
}

const STYLE = [
  'h2 { border-top: 0.5pt solid #bfbfbf; padding-top: 8pt; font-size: 12pt; }',
  'h2 span, .steps { color: #595959; font-weight: normal; font-size: 10pt; }',
  'pre { margin: 0 0 6pt; padding: 6pt; background: #f2f2f2; white-space: pre-wrap; overflow-wrap: anywhere; }',
  'pre, code { font-family: Consolas, "Cascadia Mono", "DejaVu Sans Mono", monospace; font-size: 9.5pt; }',
  'p, li { overflow-wrap: anywhere; }',
];

/** Bold and inline code only: a link or a picture stays the text it was written as. */
const inline = (text: string): string =>
  htmlText(text)
    .split(/(`[^`]+`)/)
    .map((part) => (/^`[^`]+`$/.test(part) ? `<code>${part.slice(1, -1)}</code>` : part.replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/gs, '<strong>$1</strong>')))
    .join('')
    .replace(/\r?\n/g, '<br>');

function textHtml(text: string): string {
  const out: string[] = [];
  let plain: string[] = [];
  let items: string[] = [];
  const flush = (): void => {
    if (plain.length > 0) out.push(`<p dir="auto">${inline(plain.join('\n'))}</p>`);
    if (items.length > 0) out.push(`<ul dir="auto">${items.map((item) => `<li dir="auto">${inline(item)}</li>`).join('')}</ul>`);
    plain = [];
    items = [];
  };
  let open: string | null = null;
  let block: string[] = [];
  for (const line of closed(text).split('\n')) {
    const mark = fenceOn(line, open);
    if (mark !== null) {
      flush();
      if (open !== null) out.push(`<pre dir="ltr">${htmlText(block.join('\n'))}</pre>`);
      open = open === null ? mark : null;
      block = [];
    } else if (open !== null) block.push(line);
    else {
      const heading = /^#{1,6}\s+(.+)$/.exec(line)?.[1];
      const item = /^\s*[-*+]\s+(.+)$/.exec(line)?.[1];
      if (heading !== undefined || line.trim() === '' || (item === undefined) === items.length > 0) flush();
      if (heading !== undefined) out.push(`<h3 dir="auto">${inline(heading)}</h3>`);
      else if (item !== undefined) items.push(item);
      else if (line.trim() !== '') plain.push(line);
    }
  }
  flush();
  return out.join('\n');
}

/** The whole chat as the page its PDF is printed from: escaped, with no script, link or address in it. */
export function exportHtml(detail: ThreadDetail, options: ExportOptions): string {
  const { title, said } = readOut(detail, options);
  const body = said.map((m) => {
    const steps = m.steps.map((s) => `<li dir="auto">${htmlText(`${s.name}${s.target === null ? '' : `: ${s.target}`}${s.failed ? ' (failed)' : ''}`)}</li>`);
    return [
      `<h2 dir="auto">${htmlText(m.who)} <span>${htmlText(m.at)}</span></h2>`,
      ...(steps.length > 0 ? [`<ul class="steps">${steps.join('')}</ul>`] : []),
      textHtml(m.text),
    ].join('\n');
  });
  return htmlPage({ title, style: STYLE, body: [`<h1 dir="auto">${htmlText(title)}</h1>`, `<p>${htmlText(savedLine(options.savedAt))}</p>`, ...body] });
}
