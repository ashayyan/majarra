import { parseInline, parseMarkdown, type Block, type Inline } from '../messages/markdown';

/** Longer than this, a system voice may stop halfway through. */
const PART_MAX = 199;

const PAGE_NUMBERS = /\s*\[\d{1,3}(?:\s*,\s*\d{1,3})*\]/g;
const ADDRESS = /https?:\/\/(?:www\.)?([^\s/?#<>()"']*[^\s/?#<>()"'.,;:!])[^\s<>()"']*?(?=[.,;:!?]*(?:[\s<>()"']|$))/giu;
const PICTOGRAPHS = /[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu;
const MARKS = /\*+(?=\S)|(?<=\S)\*+|~~|(?<![\p{L}\p{N}_])_+|_+(?![\p{L}\p{N}_])/gu;
const ENDED = /[.!?:;…。؟۔]["'”’)\]]*$/u;

const SENTENCES = new Intl.Segmenter('en', { granularity: 'sentence' });

const wordsOf = (piece: Inline): string => (piece.kind === 'code' ? piece.text : piece.text.replace(PAGE_NUMBERS, '').replace(MARKS, ''));

function linesOf(block: Block): string[] {
  switch (block.kind) {
    case 'heading':
      return [block.text];
    case 'list':
      return block.items;
    case 'quote':
      return block.blocks.flatMap(linesOf);
    case 'paragraph':
      return [block.lines.join(' ')];
    // Code, tables and formulas are for the eye.
    default:
      return [];
  }
}

/** A sentence in parts that are short enough: cut after a comma, else between words. */
function cut(sentence: string): string[] {
  const parts: string[] = [];
  let rest = sentence;
  while (rest.length > PART_MAX) {
    const head = rest.slice(0, PART_MAX + 1);
    const comma = Math.max(...[', ', '; ', ': ', '، '].map((mark) => head.lastIndexOf(mark))) + 1;
    const at = comma > 0 ? comma : head.lastIndexOf(' ') > 0 ? head.lastIndexOf(' ') : PART_MAX;
    parts.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  return [...parts, rest];
}

/** What a voice says of a reply, part by part: its words, without code, tables, link addresses and page numbers. */
export function speakable(markdown: string): string[] {
  return parseMarkdown(markdown)
    .flatMap(linesOf)
    .flatMap((line) => {
      const words = parseInline(line).map(wordsOf).join('').replace(ADDRESS, '$1').replace(PICTOGRAPHS, '').replace(/\s+/g, ' ').trim();
      if (!/[\p{L}\p{N}]/u.test(words)) return [];
      return [...SENTENCES.segment(ENDED.test(words) ? words : `${words}.`)].flatMap(({ segment }) => cut(segment.trim()));
    })
    .filter((part) => /[\p{L}\p{N}]/u.test(part));
}
