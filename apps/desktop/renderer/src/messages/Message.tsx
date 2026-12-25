import { createContext, Fragment, memo, use, useMemo, useState, type ReactNode } from 'react';
import { useT } from '../i18n';
import { useReducedMotion } from '../motion/reducedMotion';
import { createBlockStream } from './blockStream';
import { tokenize } from './codeTokens';
import { parseInline, type Block, type Inline } from './markdown';
import { Formula } from './MathBlock';
import { useMessageTools } from './messageTools';
import { isVizLang, VizBlock } from '../viz/VizBlock';
import { DataTable } from '../viz/DataTable';
import { CopyButton } from './CopyButton';
import { splitCited } from '../research/cited';

export type MessageRole = 'user' | 'assistant';

/** Whether `[n]` names a page here: in what a bot wrote, never in the person's own words. */
const CitesContext = createContext(false);

interface MarkdownBlocksProps {
  /** Full text so far. While streaming it only grows. */
  text: string;
  streaming?: boolean;
}

interface MessageProps extends MarkdownBlocksProps {
  role: MessageRole;
}

/** One inline Markdown piece with its formatting. Code reads left to right in any text. */
function Piece({ piece }: { piece: Inline }): ReactNode {
  switch (piece.kind) {
    case 'code':
      return <code dir="ltr">{piece.text}</code>;
    case 'strong':
      return (
        <strong>
          <Pieces text={piece.text} />
        </strong>
      );
    case 'link':
      return (
        <a href={piece.href} target="_blank" rel="noreferrer noopener">
          {piece.text}
        </a>
      );
    case 'file':
      return <FileLink path={piece.path} text={piece.text} />;
    case 'math':
      return <Formula tex={piece.tex} source={piece.text} />;
    default:
      return <Plain text={piece.text} />;
  }
}

/** A line's words with their bold, link, code and formula pieces. */
function Pieces({ text }: { text: string }) {
  return parseInline(text).map((piece, i) => <Piece key={i} piece={piece} />);
}

/** Plain words, with the pages they name in place of their numbers. */
function Plain({ text }: { text: string }) {
  const { cite } = useMessageTools();
  if (!use(CitesContext) || !cite) return text;
  return splitCited(text).map((part, i) => <Fragment key={i}>{typeof part === 'string' ? part : cite(part.numbers, part.written)}</Fragment>);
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
      <Pieces text={text} />
      <CaretMark at={caret} />
    </span>
  );
}

interface BlockViewProps<B extends Block = Block> {
  block: B;
  index: number;
  /** Set on the last block of a reply that is still being written. */
  caret?: Caret;
}

/** Code longer than this stays in one colour: each colour is an element. */
const COLOURED_MAX = 60_000;

/** Code with its words, strings, numbers and notes in their colours. */
function Coloured({ code, lang }: { code: string; lang: string }): ReactNode {
  const lines = useMemo(() => (code.length <= COLOURED_MAX ? tokenize(code, lang) : null), [code, lang]);
  if (!lines) return code;
  return lines.map((line, i) => (
    <Fragment key={i}>
      {i > 0 && '\n'}
      {line.map((token, j) =>
        token.kind === 'plain' ? (
          token.text
        ) : (
          <span key={j} data-code={token.kind}>
            {token.text}
          </span>
        ),
      )}
    </Fragment>
  ));
}

/** A fenced block: drawn, once it is finished, where the chat can draw its language; else its code. */
function CodeBlock({ block, index, caret }: BlockViewProps<Extract<Block, { kind: 'code' }>>) {
  const t = useT();
  const { blocks } = useMessageTools();
  const lang = block.lang.toLowerCase();
  const draw = !block.open && blocks && Object.hasOwn(blocks, lang) ? blocks[lang] : undefined;
  if (draw)
    return (
      <div className="msg-viz" data-block={index}>
        {draw(block.code)}
      </div>
    );
  return (
    <div className="msg-code" data-block={index}>
      <div className="msg-code-bar">
        <span className="msg-code-lang">{block.lang}</span>
        <CopyButton text={block.code} label={t('chatCopyCode')} />
      </div>
      <pre data-open={block.open ? 'true' : 'false'} tabIndex={0}>
        <code>
          <Coloured code={block.code} lang={block.lang} />
          <CaretMark at={caret} />
        </code>
      </pre>
    </div>
  );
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
      return <CodeBlock block={block} index={index} caret={caret} />;
    case 'math':
      return (
        <div className="msg-formula" data-block={index}>
          <Formula tex={block.tex} source={block.tex} display />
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

/** Markdown as a reply shows it, without the article around it. */
export function MarkdownBlocks({ text, streaming = false }: MarkdownBlocksProps) {
  // While streaming, finished blocks are parsed once and only the open last block again (P1.5-F1).
  const [stream] = useState(createBlockStream);
  const blocks = useMemo(() => stream.update(text), [stream, text]);
  // UX-3: the caret blinks after the last word; with reduced motion it is a still block.
  const still = useReducedMotion();
  const caret: Caret = !streaming ? undefined : still ? 'still' : 'blink';
  return blocks.map((block, i) => <BlockView key={i} block={block} index={i} caret={i === blocks.length - 1 ? caret : undefined} />);
}

export function Message({ role, text, streaming = false }: MessageProps) {
  const t = useT();
  return (
    <article
      className={`msg msg--${role}`}
      aria-label={t(role === 'assistant' ? 'msgFromBot' : 'msgFromYou')}
      aria-busy={streaming}
    >
      <CitesContext value={role === 'assistant'}>
        <MarkdownBlocks text={text} streaming={streaming} />
      </CitesContext>
    </article>
  );
}
