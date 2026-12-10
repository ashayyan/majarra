/**
 * A small Markdown subset for chat replies: paragraphs, headings, lists, fenced code,
 * inline code, bold and links. It returns data, never HTML, so React escapes everything
 * and raw HTML in a reply shows as text.
 */
export type Block =
  | { kind: 'paragraph'; lines: string[] }
  | { kind: 'heading'; level: 1 | 2 | 3; text: string }
  | { kind: 'list'; ordered: boolean; items: string[] }
  /** `open` while the closing fence has not streamed in yet. */
  | { kind: 'code'; lang: string; code: string; open: boolean };

export type Inline =
  | { kind: 'text'; text: string }
  | { kind: 'code'; text: string }
  | { kind: 'strong'; text: string }
  | { kind: 'link'; text: string; href: string };

const FENCE = /^```\s*([\w+#.-]*)\s*$/u;
const HEADING = /^(#{1,6})\s+(.*)$/u;
const BULLET = /^\s*[-*]\s+(.*)$/u;
const NUMBERED = /^\s*\d+[.)]\s+(.*)$/u;

export function parseMarkdown(src: string): Block[] {
  const blocks: Block[] = [];
  const lines = src.replace(/\r\n?/gu, '\n').split('\n');
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? '';
    const fence = FENCE.exec(line);
    if (fence) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !/^```\s*$/u.test(lines[i] ?? '')) body.push(lines[i++] ?? '');
      const open = i >= lines.length;
      i++;
      blocks.push({ kind: 'code', lang: fence[1] ?? '', code: body.join('\n'), open });
      continue;
    }
    if (!line.trim()) {
      i++;
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      const level = Math.min((heading[1] ?? '').length, 3) as 1 | 2 | 3;
      blocks.push({ kind: 'heading', level, text: (heading[2] ?? '').trim() });
      i++;
      continue;
    }
    const listRe = BULLET.test(line) ? BULLET : NUMBERED.test(line) ? NUMBERED : null;
    if (listRe) {
      const items: string[] = [];
      while (i < lines.length && listRe.test(lines[i] ?? '')) items.push(listRe.exec(lines[i++] ?? '')?.[1] ?? '');
      blocks.push({ kind: 'list', ordered: listRe === NUMBERED, items });
      continue;
    }
    const para: string[] = [];
    while (
      i < lines.length &&
      (lines[i] ?? '').trim() &&
      !FENCE.test(lines[i] ?? '') &&
      !HEADING.test(lines[i] ?? '') &&
      !BULLET.test(lines[i] ?? '') &&
      !NUMBERED.test(lines[i] ?? '')
    )
      para.push(lines[i++] ?? '');
    blocks.push({ kind: 'paragraph', lines: para });
  }
  return blocks;
}

/** Only web links open; anything else (javascript:, file:, data:) is dropped. */
export function safeHref(href: string): string | null {
  return /^https?:\/\//iu.test(href) ? href : null;
}

const INLINE = /`([^`\n]+)`|\*\*([^*\n]+)\*\*|\[([^\]\n]+)\]\(([^)\s]+)\)/gu;

export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  const pushText = (t: string) => {
    if (!t) return;
    const last = out[out.length - 1];
    if (last?.kind === 'text') last.text += t;
    else out.push({ kind: 'text', text: t });
  };
  let at = 0;
  for (const m of text.matchAll(INLINE)) {
    pushText(text.slice(at, m.index));
    if (m[1] !== undefined) out.push({ kind: 'code', text: m[1] });
    else if (m[2] !== undefined) out.push({ kind: 'strong', text: m[2] });
    else {
      const href = safeHref(m[4] ?? '');
      if (href) out.push({ kind: 'link', text: m[3] ?? '', href });
      else pushText(m[3] ?? '');
    }
    at = m.index + m[0].length;
  }
  pushText(text.slice(at));
  return out;
}
