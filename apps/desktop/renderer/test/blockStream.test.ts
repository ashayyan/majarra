import { describe, expect, it, vi } from 'vitest';
import { createBlockStream } from '../src/messages/blockStream';
import { parseMarkdown } from '../src/messages/markdown';

/** A long mixed reply: paragraphs, lists, headings and fences, some with blank lines inside. */
function longReply(sections: number): string {
  const parts: string[] = [];
  for (let i = 0; i < sections; i++) {
    switch (i % 6) {
      case 0:
        parts.push(`## Section ${i}\nParagraph **${i}** has Visual Studio and \`pnpm\`.\nSecond line ${i}.`);
        break;
      case 1:
        parts.push(`- point ${i}\n- item ${i}\n1. first ${i}`);
        break;
      case 2:
        parts.push(`\`\`\`ts\nconst a${i} = 1;\n\n\nconst b${i} = 2;\n\`\`\``);
        break;
      case 3:
        parts.push(`Plain English ${i}\r\nwith CRLF and [a link](https://example.com/${i}).`);
        break;
      case 4:
        parts.push(`> quoted ${i}\n>\n> \`\`\`\n> code ${i}\n> \`\`\`\nafter ${i}`);
        break;
      default:
        parts.push(`   \nText after a line of spaces ${i}`);
    }
  }
  return parts.join('\n\n');
}

/** Cut text into n deltas of uneven size, the way an engine streams it. */
function deltas(text: string, n: number): string[] {
  const out: string[] = [];
  let at = 0;
  for (let i = 0; i < n; i++) {
    const end = i === n - 1 ? text.length : Math.min(text.length, at + 1 + ((i * 7) % 11));
    out.push(text.slice(at, end));
    at = end;
  }
  return out;
}

describe('createBlockStream', () => {
  it('ends equal to a full parse of the finished text', () => {
    const text = longReply(40);
    const stream = createBlockStream();
    let so = '';
    let blocks = stream.update('');
    for (const d of deltas(text, 1000)) {
      so += d;
      blocks = stream.update(so);
    }
    expect(so).toBe(text);
    expect(blocks).toEqual(parseMarkdown(text));
  });

  it('matches a full parse after every delta, open fences included', () => {
    const text = longReply(12);
    const stream = createBlockStream();
    let so = '';
    for (const d of deltas(text, 300)) {
      so += d;
      expect(stream.update(so)).toEqual(parseMarkdown(so));
    }
  });

  it('parses each finished block once over 1,000 deltas; only the open block is parsed again', () => {
    const text = longReply(40);
    const parse = vi.fn(parseMarkdown);
    const stream = createBlockStream(parse);
    let so = '';
    const updates = deltas(text, 1000);
    for (const d of updates) {
      so += d;
      stream.update(so);
    }
    const inputs = parse.mock.calls.map(([src]) => src);
    // No call ever carries a finished block together with the open one: a blank line outside a
    // fence closes a block, so no input holds one (fences keep their own blank lines).
    for (const src of inputs) {
      const outsideFences = src.replace(/```[\s\S]*?(```|$)/gu, '');
      expect(outsideFences).not.toMatch(/\n[ \t]*\n/u);
    }
    // At most one parse of the open tail per update, plus one per finished block.
    const finished = text.split('\n\n').length - 1;
    expect(parse.mock.calls.length).toBeLessThanOrEqual(updates.length + finished);
    // The first block's text is never parsed again once later blocks have started.
    const firstBlock = text.slice(0, text.indexOf('\n\n'));
    const late = inputs.slice(inputs.findIndex((src) => src.startsWith('- point 1')));
    expect(late.some((src) => src.includes(firstBlock))).toBe(false);
  });

  it('keeps finished blocks as the same objects from one update to the next', () => {
    const stream = createBlockStream();
    const first = stream.update('First paragraph\n\nSecond');
    const second = stream.update('First paragraph\n\nSecond grows');
    expect(second[0]).toBe(first[0]);
    expect(second[1]).toEqual({ kind: 'paragraph', lines: ['Second grows'] });
  });

  it('gives back the same array when the text did not change', () => {
    const stream = createBlockStream();
    const a = stream.update('Line\n\nLine');
    expect(stream.update('Line\n\nLine')).toBe(a);
  });

  it('starts over when the text is not a continuation', () => {
    const stream = createBlockStream();
    stream.update('Old\n\nOld two');
    expect(stream.update('New\n\n- point')).toEqual(parseMarkdown('New\n\n- point'));
  });

  it('does not close a block on a blank line that has not ended yet', () => {
    const parse = vi.fn(parseMarkdown);
    const stream = createBlockStream(parse);
    stream.update('```\ncode\n  ');
    expect(stream.update('```\ncode\n  \n```\n\nAfter')).toEqual(parseMarkdown('```\ncode\n  \n```\n\nAfter'));
  });
});
