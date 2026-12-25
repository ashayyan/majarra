import { parseMarkdown, type Block } from './markdown';

/**
 * Markdown for a reply that is still streaming in (P1.5-F1). The text only grows, so it is cut
 * at blank lines outside code fences: parseMarkdown never carries a block across one, so a part
 * before such a line is finished and its blocks never change. Each finished part is parsed once
 * and kept (same objects, so memoised views skip it); only the open part after the last blank
 * line is parsed again on each update. The result always equals parseMarkdown(text).
 */
export interface BlockStream {
  update(text: string): readonly Block[];
}

// Same fence rules as parseMarkdown: any fence line opens a block, only a bare one closes it.
const FENCE = /^```\s*[\w+#.-]*\s*$/u;
const CLOSE = /^```\s*$/u;

export function createBlockStream(parse: (src: string) => Block[] = (src) => parseMarkdown(src)): BlockStream {
  let last: string | null = null;
  let lastBlocks: readonly Block[] = [];
  let norm = '';
  let done: Block[] = [];
  /** Where the open part starts. */
  let openAt = 0;
  /** Start of the first line not yet scanned (a line is scanned once its newline is in). */
  let scanAt = 0;
  let inFence = false;

  const reset = () => {
    norm = '';
    done = [];
    openAt = 0;
    scanAt = 0;
    inFence = false;
  };

  return {
    update(text) {
      if (text === last) return lastBlocks;
      const next = text.replace(/\r\n?/gu, '\n');
      if (!next.startsWith(norm)) reset();
      norm = next;

      for (let nl = norm.indexOf('\n', scanAt); nl !== -1; nl = norm.indexOf('\n', scanAt)) {
        const line = norm.slice(scanAt, nl);
        if (inFence) {
          if (CLOSE.test(line)) inFence = false;
        } else if (FENCE.test(line)) {
          inFence = true;
        } else if (!line.trim()) {
          if (scanAt > openAt) done.push(...parse(norm.slice(openAt, scanAt - 1)));
          openAt = nl + 1;
        }
        scanAt = nl + 1;
      }

      const open = norm.slice(openAt);
      const tail = open.trim() ? parse(open) : [];
      last = text;
      lastBlocks = tail.length ? [...done, ...tail] : done.slice();
      return lastBlocks;
    },
  };
}
