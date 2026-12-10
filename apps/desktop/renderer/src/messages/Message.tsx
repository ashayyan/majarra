import { memo, type ReactNode } from 'react';
import { useT } from '../i18n';
import { segmentLine, type Dir } from './bidi';
import { parseInline, parseMarkdown, type Block } from './markdown';

export type MessageRole = 'user' | 'assistant';

interface MessageProps {
  role: MessageRole;
  /** Full text so far. While streaming it only grows. */
  text: string;
  streaming?: boolean;
}

/** Text with <bdi> around every run that goes against the line's direction. */
function isolated(text: string, base: Dir, key: string): ReactNode[] {
  return segmentLine(text, base).parts.map((p) =>
    p.dir ? (
      <bdi key={`${key}-${p.start}`} dir={p.dir}>
        {p.text}
      </bdi>
    ) : (
      p.text
    ),
  );
}

function Line({ text }: { text: string }) {
  const { base } = segmentLine(text);
  return (
    <span className="msg-line" dir={base} data-line="">
      {parseInline(text).map((piece, i) => {
        const key = String(i);
        switch (piece.kind) {
          case 'code':
            return (
              <code key={key} dir="ltr">
                {piece.text}
              </code>
            );
          case 'strong':
            return <strong key={key}>{isolated(piece.text, base, key)}</strong>;
          case 'link':
            return (
              <a key={key} href={piece.href} target="_blank" rel="noreferrer noopener">
                {isolated(piece.text, base, key)}
              </a>
            );
          default:
            return isolated(piece.text, base, key);
        }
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
        <H className="msg-heading" data-block={index}>
          <Line text={block.text} />
        </H>
      );
    }
    case 'list': {
      const L = block.ordered ? 'ol' : 'ul';
      return (
        <L className="msg-list" data-block={index}>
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
        <p className="msg-paragraph" data-block={index}>
          {block.lines.map((line, i) => (
            <Line key={i} text={line} />
          ))}
        </p>
      );
  }
}, sameBlock);

function sameBlock(a: { block: Block; index: number }, b: { block: Block; index: number }) {
  return a.index === b.index && JSON.stringify(a.block) === JSON.stringify(b.block);
}

export function Message({ role, text, streaming = false }: MessageProps) {
  const t = useT();
  const blocks = parseMarkdown(text);
  return (
    <article
      className={`msg msg--${role}`}
      aria-label={t(role === 'assistant' ? 'msgFromBot' : 'msgFromYou')}
      aria-busy={streaming}
    >
      {blocks.map((block, i) => (
        <BlockView key={i} block={block} index={i} />
      ))}
      {streaming && <span className="msg-caret" aria-hidden="true" />}
    </article>
  );
}
