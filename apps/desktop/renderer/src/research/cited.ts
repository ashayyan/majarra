import { parseInline, parseMarkdown, type Block } from '../messages/markdown';

const NUMBERS = /\[([1-9]\d{0,2}(?: ?, ?[1-9]\d{0,2}){0,20})\]/g;

/** The words of a block: none of code. */
function wordsOf(block: Block): string[] {
  switch (block.kind) {
    case 'table':
      return [...block.headers, ...block.rows.flat()];
    case 'heading':
      return [block.text];
    case 'list':
      return block.items;
    case 'quote':
      return block.blocks.flatMap(wordsOf);
    case 'paragraph':
      return block.lines;
    default:
      return [];
  }
}

/** The numbers of the pages a reply names, each once, the lowest first. */
export function citedIn(markdown: string): number[] {
  const found = new Set<number>();
  for (const words of parseMarkdown(markdown).flatMap(wordsOf)) {
    for (const piece of parseInline(words)) {
      if (piece.kind !== 'text' && piece.kind !== 'strong') continue;
      for (const [, numbers = ''] of piece.text.matchAll(NUMBERS)) for (const n of numbers.split(',')) found.add(Number(n));
    }
  }
  return [...found].sort((a, b) => a - b);
}
