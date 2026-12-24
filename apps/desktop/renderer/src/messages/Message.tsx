import { memo, useMemo, useState, type ReactNode } from 'react';
import { useT } from '../i18n';
import { useReducedMotion } from '../motion/reducedMotion';
import { createBlockStream } from './blockStream';
import { parseInline, type Block, type Inline } from './markdown';
import { useMessageTools } from './messageTools';
import { isVizLang, VizBlock } from '../viz/VizBlock';
import { DataTable } from '../viz/DataTable';

export type MessageRole = 'user' | 'assistant';

interface MessageProps {
  role: MessageRole;
  /** Full text so far. While streaming it only grows. */
  text: string;
  streaming?: boolean;
}

/** One inline Markdown piece with its formatting. Code reads left to right in any text. */
function Piece({ piece }: { piece: Inline }): ReactNode {
  switch (piece.kind) {
    case 'code':
      return <code dir="ltr">{piece.text}</code>;
    case 'strong':
      return <strong>{piece.text}</strong>;
    case 'link':
      return (
        <a href={piece.href} target="_blank" rel="noreferrer noopener">
          {piece.text}
        </a>
      );
    case 'file':
      return <FileLink path={piece.path} text={piece.text} />;
    default:
      return piece.text;
  }
}

/** A file a reply named: opens in the file viewer where the chat offers one, else plain text. */
function FileLink({ path, text }: { path: string; text: string }) {
  const t = useT();
  const { openFile } = useMessageTools();
  if (!openFile) return text;
  return (
    <button type="button" className="msg-file-link" title={t('fileViewOpenLink')} onClick={() => openFile(path)}>
      {text}
    </button>
  );
}

/** How the mark after the last word of a reply still being written looks; undefined where there is none. */
type Caret = 'blink' | 'still' | undefined;

function CaretMark({ at }: { at: Caret }) {
  return at && <span className="msg-caret" data-motion={at} aria-hidden="true" />;
}

/** One line of a block, its bold, link and code pieces in place. */
function Line({ text, caret }: { text: string; caret?: Caret }) {
  return (
    <span className="msg-line" data-line="" dir="auto">
      {parseInline(text).map((piece, i) => (
        <Piece key={i} piece={piece} />
      ))}
      <CaretMark at={caret} />
    </span>
  );
}

interface BlockViewProps {
  block: Block;
  index: number;
  /** Set on the last block of a reply that is still being written. */
  caret?: Caret;
}

// Memoised per block: while a reply streams only the last block changes, so earlier blocks
// keep their DOM nodes and do not re-layout (no reflow jump above the reading point).
const BlockView = memo(function BlockView({ block, index, caret }: BlockViewProps) {
  switch (block.kind) {
    case 'code':
      // A finished visual fence draws as a chart, a dashboard or a sandboxed HTML view.
      if (!block.open && isVizLang(block.lang))
        return (
          <div className="msg-viz" data-block={index}>
            <VizBlock lang={block.lang} code={block.code} />
          </div>
        );
      return (
        <div className="msg-code" data-block={index}>
          {block.lang && <span className="msg-code-lang">{block.lang}</span>}
          <pre data-open={block.open ? 'true' : 'false'} tabIndex={0}>
            <code>
              {block.code}
              <CaretMark at={caret} />
            </code>
          </pre>
        </div>
      );
    case 'table':
      return (
        <div className="msg-table" data-block={index} dir="auto">
          <DataTable columns={block.headers} rows={block.rows} align={block.align} renderCell={(cell) => <Line text={cell} />} />
        </div>
      );
    case 'heading': {
      const H = `h${block.level + 2}` as 'h3' | 'h4' | 'h5';
      return (
        <H className="msg-heading" data-block={index} dir="auto">
          <Line text={block.text} caret={caret} />
        </H>
      );
    }
    case 'list': {
      const L = block.ordered ? 'ol' : 'ul';
      return (
        <L className="msg-list" data-block={index} dir="auto">
          {block.items.map((item, i) => (
            <li key={i}>
              <Line text={item} caret={i === block.items.length - 1 ? caret : undefined} />
            </li>
          ))}
        </L>
      );
    }
    case 'quote':
      return (
        <blockquote className="msg-quote" data-block={index} dir="auto">
          {block.blocks.map((inner, i) => (
            <BlockView key={i} block={inner} index={i} caret={i === block.blocks.length - 1 ? caret : undefined} />
          ))}
        </blockquote>
      );
    default:
      return (
        <p className="msg-paragraph" data-block={index} dir="auto">
          {block.lines.map((line, i) => (
            <Line key={i} text={line} caret={i === block.lines.length - 1 ? caret : undefined} />
          ))}
        </p>
      );
  }
}, sameBlock);

function sameBlock(a: BlockViewProps, b: BlockViewProps) {
  return a.index === b.index && a.caret === b.caret && (a.block === b.block || JSON.stringify(a.block) === JSON.stringify(b.block));
}

export function Message({ role, text, streaming = false }: MessageProps) {
  const t = useT();
  // While streaming, finished blocks are parsed once and only the open last block again (P1.5-F1).
  const [stream] = useState(createBlockStream);
  const blocks = useMemo(() => stream.update(text), [stream, text]);
  // UX-3: the caret blinks after the last word; with reduced motion it is a still block.
  const still = useReducedMotion();
  const caret: Caret = !streaming ? undefined : still ? 'still' : 'blink';
  return (
    <article
      className={`msg msg--${role}`}
      aria-label={t(role === 'assistant' ? 'msgFromBot' : 'msgFromYou')}
      aria-busy={streaming}
    >
      {blocks.map((block, i) => (
        <BlockView key={i} block={block} index={i} caret={i === blocks.length - 1 ? caret : undefined} />
      ))}
    </article>
  );
}
