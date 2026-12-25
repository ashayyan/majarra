import { useEffect, useEffectEvent, useId, useRef, useState, type KeyboardEvent } from 'react';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { EmptyNote, LoadError } from '../states/Blocks';
import { RowMenu } from '../states/RowMenu';
import { ViewHead } from '../states/ViewHead';
import { ChartControls } from '../viz/ChartControls';
import type { BoardTile } from './api';
import { BoardGrid } from './BoardGrid';
import { BoardNotice } from './BoardNotice';
import { NameField } from './NameField';
import { anchorFor, Popover } from './Popover';
import { TileAge, useTileItems } from './Tile';
import { focusTile, TileBody, viewOf } from './TileBody';
import { useDesk, type Desk, type DeskWays } from './useDesk';
import { useNextTile } from './useNextTile';

/** Keys belong to the field they are typed in, and to an open menu or dialog. */
const isTyping = (on: Element): boolean => on.closest('input:not([type="checkbox"], [type="radio"]), textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"]') !== null;

interface BoardPageProps extends DeskWays {
  /** What it is called, until it is read. */
  name?: string | undefined;
  onBack: () => void;
  onRemove: (boardId: string, name: string) => void;
}

/** One board on the main surface, or one of its tiles at full size. */
export function BoardPage({ name, onBack, onRemove, ...ways }: BoardPageProps) {
  const t = useT();
  const titleId = useId();
  const desk = useDesk(ways);
  const { board, state } = desk;
  const root = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [full, setFull] = useState<string | null>(null);
  const [naming, setNaming] = useState(false);
  const [adding, setAdding] = useState(false);
  const addAnchor = `add${useId().replace(/\W/g, '')}`;
  const tile = board?.tiles.find((x) => x.id === full);

  const shown = tile?.id ?? null;
  const landed = useRef<string | null>(null);
  useEffect(() => {
    // Back from a tile, the focus goes to that tile; else the screen starts at its title.
    if (shown === null && landed.current !== null) focusTile(landed.current);
    else heading.current?.focus();
    landed.current = shown;
  }, [shown]);
  useNextTile(desk.removed, heading);

  const onUndoKey = useEffectEvent((e: globalThis.KeyboardEvent) => {
    const key = e.key.toLowerCase();
    const on = e.target as Element;
    if (e.defaultPrevented || !(e.ctrlKey || e.metaKey) || e.altKey || (key !== 'z' && key !== 'y')) return;
    if (isTyping(on) || (on !== document.body && !root.current?.contains(on))) return;
    e.preventDefault();
    if (key === 'y' || e.shiftKey) desk.redo();
    else desk.undo();
  });
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => onUndoKey(e);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    e.preventDefault();
    if (tile) show(null);
    else onBack();
  };

  const show = (tileId: string | null) => {
    desk.say(null);
    setFull(tileId);
  };
  const add = async (kind: 'note' | 'diagram') => {
    setAdding(false);
    const made = await desk.add(
      kind === 'note' ? { name: t('boardKindNote'), content: { kind, text: '' } } : { name: t('boardKindDiagram'), content: { kind, direction: 'down', nodes: [], links: [] } },
    );
    if (made && kind === 'note') desk.write({ tileId: made.id, what: 'note' });
    else if (made) show(made.id);
  };
  const fresh = board?.tiles.filter((x) => x.canRefresh).map((x) => x.id) ?? [];
  const steps = (
    <>
      <StepButton way="undo" step={board?.undo ?? null} onPress={desk.undo} />
      <StepButton way="redo" step={board?.redo ?? null} onPress={desk.redo} />
    </>
  );

  return (
    <section ref={root} className="view board-view" aria-labelledby={titleId} data-full={tile ? '' : undefined} onKeyDown={onKeyDown} onFocus={desk.onBack}>
      {board && tile ? (
        <TilePage key={tile.id} tile={tile} desk={desk} titleId={titleId} heading={heading} steps={steps} boardName={board.name} onBack={() => show(null)} />
      ) : (
        <>
          <ViewHead
            titleId={titleId}
            title={
              naming && board ? (
                <NameField
                  label={t('boardName')}
                  value={board.name}
                  className="board-name-field"
                  onDone={(next) => {
                    setNaming(false);
                    if (next !== null) desk.rename(next);
                  }}
                  focusNext={() => heading.current?.focus()}
                />
              ) : (
                (board?.name ?? name ?? t('boardTab'))
              )
            }
            headingRef={heading}
            onBack={onBack}
            back={t('boardAll')}
            actions={
              board && (
                <>
                  {steps}
                  <button type="button" className="btn btn-quiet" style={anchorFor(addAnchor)} aria-haspopup="dialog" aria-expanded={adding} onClick={() => setAdding((o) => !o)}>
                    <LineIcon name="plus" size={16} />
                    {t('boardAdd')}
                  </button>
                  {fresh.length > 0 && (
                    <button type="button" className="btn btn-quiet board-refresh" title={t('boardRefreshAll')} aria-disabled={desk.running.size > 0 || undefined} onClick={() => desk.running.size === 0 && desk.refresh(fresh)}>
                      <LineIcon name="refresh" size={16} />
                      <span>{t('boardRefreshAll')}</span>
                    </button>
                  )}
                  <RowMenu
                    label={fillTemplate(t('boardMoreFor'), { name: board.name })}
                    items={[
                      { id: 'rename', label: t('boardRename'), icon: 'edit', run: () => setNaming(true) },
                      { id: 'remove', label: t('boardRemove'), icon: 'trash', bad: true, run: () => onRemove(board.id, board.name) },
                    ]}
                  />
                </>
              )
            }
          />
          {adding && (
            <Popover anchor={addAnchor} label={t('boardAdd')} onClose={() => setAdding(false)}>
              <div className="board-add">
                <button type="button" className="row" onClick={() => void add('note')}>
                  <LineIcon name="document" />
                  {t('boardAddNote')}
                </button>
                <button type="button" className="row" onClick={() => void add('diagram')}>
                  <LineIcon name="branch" />
                  {t('boardAddDiagram')}
                </button>
                <p className="field-hint">{t('boardAddHint')}</p>
              </div>
            </Popover>
          )}
          {state === 'reading' && (
            <p role="status" className="board-reading">
              {t('boardReading')}
            </p>
          )}
          {state === 'failed' && <LoadError onRetry={desk.reload}>{t('boardReadFailed')}</LoadError>}
          {state === 'gone' && <EmptyNote icon="board">{t('boardProblemGone')}</EmptyNote>}
          {board?.tiles.length === 0 && <EmptyNote icon="board">{t('boardEmpty')}</EmptyNote>}
          {board && board.tiles.length > 0 && <BoardGrid desk={desk} tiles={board.tiles} onOpen={show} />}
        </>
      )}
      <BoardNotice notice={desk.notice} onClose={desk.closeNotice} />
    </section>
  );
}

/** Undo or Redo, named by the step it is about. */
function StepButton({ way, step, onPress }: { way: 'undo' | 'redo'; step: string | null; onPress: () => void }) {
  const t = useT();
  const bare = t(way === 'undo' ? 'boardUndo' : 'boardRedo');
  const name = step === null ? bare : fillTemplate(t(way === 'undo' ? 'boardUndoNamed' : 'boardRedoNamed'), { step });
  return (
    <button type="button" className="btn btn-icon" aria-label={name} title={name} aria-disabled={step === null || undefined} aria-keyshortcuts={way === 'undo' ? 'Control+Z' : 'Control+Shift+Z'} onClick={onPress}>
      <LineIcon name={way} />
    </button>
  );
}

interface TilePageProps {
  tile: BoardTile;
  desk: Desk;
  titleId: string;
  heading: React.Ref<HTMLHeadingElement>;
  steps: React.ReactNode;
  boardName: string;
  onBack: () => void;
}

/** One tile with the main surface to itself: a chart has its choices beside it, a diagram all its tools. */
function TilePage({ tile, desk, titleId, heading, steps, boardName, onBack }: TilePageProps) {
  const t = useT();
  const items = useTileItems({ tile, desk });
  const { content } = tile;
  const naming = desk.writing?.what === 'name' && desk.writing.tileId === tile.id;
  return (
    <>
      <ViewHead
        titleId={titleId}
        title={
          naming ? (
            <NameField
              label={t('boardTileName')}
              value={tile.name}
              className="board-name-field"
              onDone={(name) => {
                desk.write(null);
                if (name !== null) void desk.change([{ op: 'name', tileId: tile.id, name }], name);
              }}
              focusNext={() => focusTile(tile.id)}
            />
          ) : (
            tile.name
          )
        }
        intro={<TileAge tile={tile} desk={desk} />}
        headingRef={heading}
        onBack={onBack}
        back={boardName}
        actions={
          <>
            {steps}
            {content.kind === 'note' && (
              <button type="button" className="btn btn-quiet" onClick={() => desk.write({ tileId: tile.id, what: 'note' })}>
                <LineIcon name="edit" size={16} />
                {t('boardNoteEdit')}
              </button>
            )}
            <RowMenu label={fillTemplate(t('boardMoreFor'), { name: tile.name })} items={items} mark={tile.id} />
          </>
        }
      />
      <div className="tile-full" data-kind={content.kind}>
        <div className="tile-body" data-kind={content.kind}>
          <TileBody tile={tile} desk={desk} full />
        </div>
        {content.kind === 'data' && (
          <aside className="tile-choices" aria-label={t('vizChange')}>
            <ChartControls data={content} view={viewOf(tile)} onView={(view) => void desk.change([{ op: 'view', tileId: tile.id, view }])} />
          </aside>
        )}
      </div>
    </>
  );
}
