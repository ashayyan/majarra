import { memo, useMemo, useState, type ReactNode } from 'react';
import { useT } from '../i18n';
import { useReducedMotion } from '../sprites/motion';
import { segmentLine, strongDirection, type Dir } from './bidi';
import { createBlockStream } from './blockStream';
import { parseInline, type Block, type Inline } from './markdown';

export type MessageRole = 'user' | 'assistant';

interface MessageProps {
  role: MessageRole;
  /** Full text so far. While streaming it only grows. */
  text: string;
  streaming?: boolean;
}

/** One inline Markdown piece with its offsets in the visible line (markup stripped). */
interface Placed {
  piece: Inline;
  start: number;
  end: number;
}

/** The formatting for the part of `p` between `from` and `to`. */
function slice(p: Placed, from: number, to: number, key: string): ReactNode {
  const text = p.piece.text.slice(from - p.start, to - p.start);
  switch (p.piece.kind) {
    case 'code':
      return (
        <code key={key} dir="ltr">
          {text}
        </code>
      );
    case 'strong':
      return <strong key={key}>{text}</strong>;
    case 'link':
      return (
        <a key={key} href={p.piece.href} target="_blank" rel="noreferrer noopener">
          {text}
        </a>
      );
    default:
      return text;
  }
}

/** A line's inline pieces placed on its visible text, and its inline code ranges. */
function layOut(text: string): { placed: Placed[]; visible: string; code: Placed[] } {
  const placed: Placed[] = [];
  let visible = '';
  for (const piece of parseInline(text)) {
    placed.push({ piece, start: visible.length, end: visible.length + piece.text.length });
    visible += piece.text;
  }
  return { placed, visible, code: placed.filter((p) => p.piece.kind === 'code') };
}

/**
 * A block's own direction: that of its first line with a letter (outside code, links, paths).
 * Undefined when no line has one, so the block keeps the page direction. Set on the block so a
 * list's markers and indent follow its text: an English list in the Arabic UI keeps its bullets
 * on the left beside the words, not on the far right edge.
 */
function blockDir(lines: readonly string[]): Dir | undefined {
  for (const line of lines) {
    const { visible, code } = layOut(line);
    const dir = strongDirection(visible, code);
    if (dir) return dir;
  }
  return undefined;
}

/**
 * Direction runs are found on the whole visible line, then the bold, link and code pieces are
 * laid into them. A run that crosses a formatting edge ("**Visual** Studio") stays one isolate,
 * so its words keep their order in an Arabic line.
 */
function Line({ text }: { text: string }) {
  const { placed, visible, code } = layOut(text);
  const { base, parts } = segmentLine(visible, undefined, code);
  return (
    <span className="msg-line" dir={base} data-line="">
      {parts.map((part) => {
        const from = part.start;
        const to = part.start + part.text.length;
        const inner = placed
          .filter((p) => p.start < to && from < p.end)
          .map((p) => slice(p, Math.max(from, p.start), Math.min(to, p.end), `${from}-${p.start}`));
        const isCode = inner.length === 1 && code.some((c) => c.start === from && c.end === to);
        if (!part.dir || isCode) return inner;
        return (
          <bdi key={`b${from}`} dir={part.dir}>
            {inner}
          </bdi>
        );
      })}
    </span>
  );
}

// Memoised per block: while a reply streams only the last block changes, so earlier blocks
// keep their DOM nodes and do not re-layout (no reflow jump above the reading point).
const BlockView = memo(function BlockView({ block, index }: { block: Block; index: number }) {
  switch (block.kind) {
    case 'code':
      return (
        <div className="msg-code" data-block={index}>
          {block.lang && (
            <span className="msg-code-lang" dir="ltr">
              {block.lang}
            </span>
          )}
          <pre dir="ltr" data-open={block.open ? 'true' : 'false'} tabIndex={0}>
            <code>{block.code}</code>
          </pre>
        </div>
      );
    case 'heading': {
      const H = `h${block.level + 2}` as 'h3' | 'h4' | 'h5';
      return (
        <H className="msg-heading" data-block={index} dir={blockDir([block.text])}>
          <Line text={block.text} />
        </H>
      );
    }
    case 'list': {
      const L = block.ordered ? 'ol' : 'ul';
      return (
        <L className="msg-list" data-block={index} dir={blockDir(block.items)}>
          {block.items.map((item, i) => (
            <li key={i}>
              <Line text={item} />
            </li>
          ))}
        </L>
      );
    }
    default:
      return (
        <p className="msg-paragraph" data-block={index} dir={blockDir(block.lines)}>
          {block.lines.map((line, i) => (
            <Line key={i} text={line} />
          ))}
        </p>
      );
  }
}, sameBlock);

function sameBlock(a: { block: Block; index: number }, b: { block: Block; index: number }) {
  return a.index === b.index && (a.block === b.block || JSON.stringify(a.block) === JSON.stringify(b.block));
}

export function Message({ role, text, streaming = false }: MessageProps) {
  const t = useT();
  // While streaming, finished blocks are parsed once and only the open last block again (P1.5-F1).
  const [stream] = useState(createBlockStream);
  const blocks = useMemo(() => stream.update(text), [stream, text]);
  // UX-3: the caret blinks in steps; with reduced motion it is a still block.
  const still = useReducedMotion();
  return (
    <article
      className={`msg msg--${role}`}
      aria-label={t(role === 'assistant' ? 'msgFromBot' : 'msgFromYou')}
      aria-busy={streaming}
    >
      {blocks.map((block, i) => (
        <BlockView key={i} block={block} index={i} />
      ))}
      {streaming && <span className="msg-caret" data-motion={still ? 'still' : 'blink'} aria-hidden="true" />}
    </article>
  );
}
