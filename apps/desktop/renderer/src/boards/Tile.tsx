import { memo, useId, useState } from 'react';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { RowMenu, type RowMenuItem } from '../states/RowMenu';
import { WorkMark } from '../states/WorkMark';
import { ChartControls } from '../viz/ChartControls';
import { ageWords } from './age';
import type { BoardTile } from './api';
import { NameField } from './NameField';
import { anchorFor, Popover } from './Popover';
import { saveItems } from './saveAs';
import { focusTile, TileBody, viewOf } from './TileBody';
import type { Desk } from './useDesk';

export interface TileProps {
  tile: BoardTile;
  desk: Desk;
  /** Gives the tile the whole surface. */
  onOpen?: ((tileId: string) => void) | undefined;
}

/** What can be done with a tile, behind its one menu. */
export function useTileItems({ tile, desk, onOpen }: TileProps): RowMenuItem[] {
  const t = useT();
  const { keepFresh, ask } = desk;
  const canFresh = keepFresh && tile.canRefresh && tile.routineId === null && desk.botName(tile.botId) !== undefined;
  return [
    ...(onOpen ? [{ id: 'open', label: t('boardOpenTile'), icon: 'external' as const, run: () => onOpen(tile.id) }] : []),
    ...(tile.canRefresh ? [{ id: 'refresh', label: t('boardRefresh'), icon: 'refresh' as const, disabled: desk.running.has(tile.id), run: () => desk.refresh([tile.id]) }] : []),
    ...(canFresh ? [{ id: 'fresh', label: t('boardFresh'), icon: 'routine' as const, run: () => keepFresh(tile) }] : []),
    ...(ask ? [{ id: 'ask', label: t('boardAsk'), icon: 'chat' as const, run: () => ask(tile) }] : []),
    ...(tile.canPutBack ? [{ id: 'back', label: t('boardPutBack'), icon: 'undo' as const, run: () => desk.putBack(tile) }] : []),
    { id: 'rename', label: t('boardRename'), icon: 'edit', run: () => desk.write({ tileId: tile.id, what: 'name' }) },
    { id: 'twice', label: t('boardDuplicate'), icon: 'plus', run: () => desk.duplicate(tile) },
    ...saveItems(desk.bridge, tile, t, (key) => desk.say({ words: t(key) })),
    { id: 'remove', label: t('boardRemove'), icon: 'trash', bad: true, run: () => desk.remove(tile) },
  ];
}

/** Who filled the tile and when, or how its refresh goes. */
export function TileAge({ tile, desk }: Pick<TileProps, 'tile' | 'desk'>) {
  const t = useT();
  const run = desk.running.get(tile.id);
  if (run) {
    const { openThread } = desk;
    return (
      <span className="tile-age tile-run">
        <WorkMark state={run.waits ? 'waiting' : 'working'} size={14} />
        {run.waits && openThread ? (
          <button type="button" className="tile-run-open" onClick={() => openThread(run.threadId)}>
            {t('boardRefreshWaits')}
          </button>
        ) : (
          t(run.waits ? 'boardRefreshWaits' : 'boardRefreshing')
        )}
      </span>
    );
  }
  const when = ageWords(tile.contentAt, desk.now, t);
  const who = tile.changedBy === 'person' ? t('boardYou') : desk.botName(tile.botId);
  const words = who ? fillTemplate(t('boardAge'), { who, when }) : when;
  return (
    <span className="tile-age" title={words}>
      {tile.routineId !== null && (
        <span role="img" aria-label={t('boardFreshMark')} title={t('boardFreshMark')}>
          <LineIcon name="routine" size={14} />
        </span>
      )}
      <span>{words}</span>
    </span>
  );
}

/** A tile's name, its age and its menu, then what it holds. */
export const Tile = memo(function Tile({ tile, desk, onOpen }: TileProps) {
  const t = useT();
  const anchor = `tile${useId().replace(/\W/g, '')}`;
  const [open, setOpen] = useState(false);
  const items = useTileItems({ tile, desk, onOpen });
  const { content } = tile;
  const naming = desk.writing?.what === 'name' && desk.writing.tileId === tile.id;
  return (
    <>
      <div className="tile-head" data-grab>
        {naming ? (
          <NameField
            label={t('boardTileName')}
            value={tile.name}
            className="tile-name-field"
            onDone={(name) => {
              desk.write(null);
              if (name !== null) void desk.change([{ op: 'name', tileId: tile.id, name }], name);
            }}
            focusNext={() => focusTile(tile.id)}
          />
        ) : (
          <>
            <h3 className="tile-name" dir="auto" title={tile.name}>
              {tile.name}
            </h3>
            <TileAge tile={tile} desk={desk} />
          </>
        )}
        <div className="tile-does">
          {content.kind === 'data' && (
            <button type="button" className="btn btn-icon" style={anchorFor(anchor)} aria-label={t('vizChange')} title={t('vizChange')} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
              <LineIcon name="filter" />
            </button>
          )}
          {content.kind === 'note' && (
            <button type="button" className="btn btn-icon" aria-label={t('boardNoteEdit')} title={t('boardNoteEdit')} onClick={() => desk.write({ tileId: tile.id, what: 'note' })}>
              <LineIcon name="edit" />
            </button>
          )}
          <RowMenu label={fillTemplate(t('boardMoreFor'), { name: tile.name })} items={items} mark={tile.id} />
        </div>
      </div>
      <div className="tile-body" data-kind={content.kind}>
        <TileBody tile={tile} desk={desk} />
      </div>
      {open && content.kind === 'data' && (
        <Popover anchor={anchor} label={t('vizChange')} onClose={() => setOpen(false)}>
          <ChartControls data={content} view={viewOf(tile)} onView={(view) => void desk.change([{ op: 'view', tileId: tile.id, view }])} />
        </Popover>
      )}
    </>
  );
});
