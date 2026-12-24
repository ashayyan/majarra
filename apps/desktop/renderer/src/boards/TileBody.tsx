import { useEffect, useId, useRef, useState } from 'react';
import type { BoardContent } from '../featureRequests';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { MarkdownBlocks } from '../messages/Message';
import { Numbers } from '../viz/Dashboard';
import { DataBody } from '../viz/DataView';
import { SheetTile } from '../sheets/SheetTile';
import { VIZ_FRAME_SANDBOX } from '../viz/HtmlVisual';
import { pageFrame, type BoardTile } from './api';
import { DiagramEditor, type DiagramChange } from './DiagramEditor';
import { diagramToMermaid } from './exportText';
import { TABLE } from './fromVisual';
import type { DataView, Diagram, Positions } from './types';
import type { Desk } from './useDesk';

const NOTE_MAX = 8000;
const UNMOVED: Positions = {};

/** How the person sees a data tile; one that was never looked at is a table. */
export const viewOf = (tile: BoardTile): DataView => ('as' in tile.view ? (tile.view as DataView) : TABLE);

/** What a tile holds, to work with where it stands. `full`: it has the main surface to itself. */
export function TileBody({ tile, desk, full = false }: { tile: BoardTile; desk: Desk; full?: boolean }) {
  const { content } = tile;
  switch (content.kind) {
    case 'data':
      return <DataBody title={tile.name} data={content} view={viewOf(tile)} onView={(view) => void desk.change([{ op: 'view', tileId: tile.id, view }])} fill />;
    case 'numbers':
      return <Numbers items={content.items} />;
    case 'diagram': {
      const at = 'at' in tile.view ? tile.view.at : UNMOVED;
      const onChange = ({ diagram, at: moved, rev }: DiagramChange) =>
        void desk.change(
          [
            ...(diagram ? [{ op: 'content' as const, tileId: tile.id, contentRev: rev ?? tile.contentRev, content: diagram }] : []),
            ...(moved ? [{ op: 'view' as const, tileId: tile.id, view: { at: moved } }] : []),
          ],
          diagram && diagramToMermaid(diagram),
        );
      return <DiagramEditor diagram={content as Diagram} at={at} rev={tile.contentRev} name={tile.name} onChange={onChange} full={full} asText={full} />;
    }
    case 'note':
      return <Note tile={tile} text={content.text} desk={desk} />;
    case 'page':
      return <Page key={tile.contentRev} html={content.html} name={tile.name} desk={desk} />;
    case 'sheet':
      return <SheetTile bridge={desk.bridge} libraryId={content.libraryId} sheet={content.sheet} range={content.range} />;
  }
}

function Note({ tile, text, desk }: { tile: BoardTile; text: string; desk: Desk }) {
  const t = useT();
  const write = () => desk.write({ tileId: tile.id, what: 'note' });
  if (desk.writing?.what === 'note' && desk.writing.tileId === tile.id) return <NoteField tile={tile} text={text} desk={desk} />;
  if (text.trim() === '') {
    return (
      <button type="button" className="tile-write" onClick={write}>
        {t('boardNoteEmpty')}
      </button>
    );
  }
  return (
    <div className="tile-note" onDoubleClick={write}>
      <MarkdownBlocks text={text} />
    </div>
  );
}

/** The note as it is written. What a bot does to it in the meantime waits until it is done. */
function NoteField({ tile, text: first, desk }: { tile: BoardTile; text: string; desk: Desk }) {
  const t = useT();
  const field = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(first);
  const [rev] = useState(tile.contentRev);
  const over = useRef(false);
  useEffect(() => {
    const el = field.current;
    el?.focus();
    el?.setSelectionRange(el.value.length, el.value.length);
  }, []);
  const end = (byKey: boolean) => {
    if (over.current) return;
    over.current = true;
    desk.write(null);
    if (text !== first) void desk.change([{ op: 'content', tileId: tile.id, contentRev: rev, content: { kind: 'note', text } }], text);
    if (byKey) queueMicrotask(() => focusTile(tile.id));
  };
  return (
    <textarea
      ref={field}
      className="tile-note-field"
      aria-label={t('boardNoteText')}
      placeholder={t('boardNotePlaceholder')}
      value={text}
      maxLength={NOTE_MAX}
      dir="auto"
      onChange={(e) => setText(e.target.value)}
      onBlur={() => end(false)}
      onKeyDown={(e) => {
        if ((e.key !== 'Escape' && !(e.key === 'Enter' && (e.ctrlKey || e.metaKey))) || e.nativeEvent.isComposing) return;
        e.preventDefault();
        e.stopPropagation();
        end(true);
      }}
    />
  );
}

/** A page a bot wrote. It runs only once the person asks for it, and in main's sandbox. */
function Page({ html, name, desk }: { html: Extract<BoardContent, { kind: 'page' }>['html']; name: string; desk: Desk }) {
  const t = useT();
  const id = useId();
  const [url, setUrl] = useState<string | 'busy' | 'failed' | null>(null);
  if (url !== null && url !== 'busy' && url !== 'failed') {
    return <iframe className="viz-frame tile-frame" src={url} sandbox={VIZ_FRAME_SANDBOX} referrerPolicy="no-referrer" title={fillTemplate(t('boardPageFrame'), { name })} />;
  }
  return (
    <div className="tile-page">
      <button
        type="button"
        className="btn"
        aria-describedby={id}
        aria-disabled={url === 'busy' || undefined}
        onClick={() => {
          if (url === 'busy') return;
          setUrl('busy');
          void pageFrame(desk.bridge, html).then((made) => setUrl(made ?? 'failed'));
        }}
      >
        <LineIcon name="play" size={16} />
        {t('vizHtmlShow')}
      </button>
      <p id={id} role={url === 'failed' ? 'alert' : undefined}>
        {t(url === 'failed' ? 'boardPageFailed' : 'vizHtmlNote')}
      </p>
    </div>
  );
}

/** Puts the focus on a tile's own menu button. */
export const focusTile = (tileId: string): void => document.querySelector<HTMLElement>(`[data-row-menu="${tileId}"]`)?.focus();
