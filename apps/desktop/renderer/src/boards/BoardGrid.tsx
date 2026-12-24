import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import type { BoardPlace } from '../featureRequests';
import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { LineIcon, type LineIconName } from '../icons/LineIcon';
import { holdEscape } from '../keymap/escapeOrder';
import type { BoardTile } from './api';
import { followPointer } from './followPointer';
import { GRID_COLUMNS, HEIGHT_MAX, placeTile, SIDE_MIN, stepTile } from './grid';
import { Tile } from './Tile';
import type { Desk } from './useDesk';

/** A row is this tall, with the space between two tiles in it. */
const ROW = 40;
const GAP = 12;
/** The width until the grid knows its own. */
const START_WIDTH = 1000;
/** Under this there is one column, and nothing to arrange. */
const ARRANGE_MIN = 640;
/** This near the edge of what scrolls, a drag scrolls it. */
const SCROLL_ZONE = 56;

interface Held {
  id: string;
  how: 'move' | 'size' | 'keys';
  /** Where it goes when it is let go. */
  place: BoardPlace;
  /** How far the pointer took it. */
  dx: number;
  dy: number;
}
type Rect = { x: number; y: number; w: number; h: number };

const ARROWS: Readonly<Record<string, { x: number; y: number }>> = { ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 }, ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 } };
/** The buttons on a tile that is picked up. A part with a title of its own changes the size. */
const PAD: readonly { title: MessageKey | null; steps: readonly { name: MessageKey; icon: LineIconName; by: { x: number; y: number } }[] }[] = [
  {
    title: null,
    steps: [
      { name: 'boardMoveLeft', icon: 'back', by: { x: -1, y: 0 } },
      { name: 'boardMoveUp', icon: 'up', by: { x: 0, y: -1 } },
      { name: 'boardMoveDown', icon: 'down', by: { x: 0, y: 1 } },
      { name: 'boardMoveRight', icon: 'back', by: { x: 1, y: 0 } },
    ],
  },
  {
    title: 'boardWidth',
    steps: [
      { name: 'boardNarrower', icon: 'minus', by: { x: -1, y: 0 } },
      { name: 'boardWider', icon: 'plus', by: { x: 1, y: 0 } },
    ],
  },
  {
    title: 'boardHeight',
    steps: [
      { name: 'boardShorter', icon: 'minus', by: { x: 0, y: -1 } },
      { name: 'boardTaller', icon: 'plus', by: { x: 0, y: 1 } },
    ],
  },
];

const inOrder = (tiles: readonly BoardTile[]): BoardTile[] => [...tiles].sort((a, b) => a.place.y - b.place.y || a.place.x - b.place.x);
const samePlace = (a: BoardPlace, b: BoardPlace): boolean => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

/** The nearest box that scrolls what is in it, else the page. */
function scrollerOf(el: HTMLElement): Element {
  for (let up = el.parentElement; up; up = up.parentElement) {
    const flow = getComputedStyle(up).overflowY;
    if ((flow === 'auto' || flow === 'scroll') && up.scrollHeight > up.clientHeight) return up;
  }
  return document.scrollingElement ?? document.documentElement;
}

interface BoardGridProps {
  desk: Desk;
  tiles: readonly BoardTile[];
  onOpen?: ((tileId: string) => void) | undefined;
  /** In the work panel: always one column. */
  panel?: boolean;
}

/**
 * The tiles where the person put them. A tile is dragged by its head and resized by its corner, or
 * picked up with its Move button and moved by keys or by the buttons on it; the others make room
 * while it goes. What a bot does to a tile meanwhile changes what it holds, never where it is.
 */
export function BoardGrid({ desk, tiles, onOpen, panel = false }: BoardGridProps) {
  const t = useT();
  const root = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(START_WIDTH);
  const [heldNow, setHeld] = useState<Held | null>(null);
  const [said, setSaid] = useState('');
  /** A drag that ends on the Move button is not a press of it. */
  const dragged = useRef(false);

  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const measure = () => {
      if (el.clientWidth > 0) setWidth(el.clientWidth);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const column = (width + GAP) / GRID_COLUMNS;
  const oneColumn = panel || width < ARRANGE_MIN;
  const ordered = useMemo(() => inOrder(tiles), [tiles]);
  // A tile that was removed meanwhile is no longer held.
  const held = !oneColumn && heldNow && tiles.some((x) => x.id === heldNow.id) ? heldNow : null;
  const heldId = held?.id;
  const heldPlace = held?.place;
  const places = useMemo(() => {
    const now = new Map(tiles.map((x) => [x.id, x.place]));
    if (heldId !== undefined && heldPlace) for (const moved of placeTile(tiles, heldId, heldPlace)) now.set(moved.id, moved.place);
    return now;
  }, [tiles, heldId, heldPlace]);
  const rectOf = (p: BoardPlace): Rect => ({ x: p.x * column, y: p.y * ROW, w: p.w * column - GAP, h: p.h * ROW - GAP });
  const nameOf = (id: string) => tiles.find((x) => x.id === id)?.name ?? '';
  const spoken = (p: BoardPlace) => fillTemplate(t('boardPlaceSaid'), { column: String(p.x + 1), row: String(p.y + 1), w: String(p.w), h: String(p.h) });

  const drop = (id: string, place: BoardPlace) => {
    setHeld(null);
    const moved = placeTile(tiles, id, place);
    // The tile the person took comes first: the step is named after it.
    if (moved[0]?.id !== id) return;
    setSaid(fillTemplate(t('boardDropped'), { name: nameOf(id) }));
    void desk.change(moved.map((x) => ({ op: 'place', tileId: x.id, place: x.place })));
  };
  const putBack = (id: string) => {
    setHeld(null);
    setSaid(fillTemplate(t('boardMoveOff'), { name: nameOf(id) }));
  };

  // ---------- By pointer ----------

  // The tiles may change while one is dragged: letting go is about those there are then.
  const letGo = useRef(drop);
  useLayoutEffect(() => {
    letGo.current = drop;
  });

  const grab = (e: ReactPointerEvent<HTMLElement>, tile: BoardTile, how: 'move' | 'size') => {
    if (e.button !== 0) return;
    const el = root.current;
    if (!el) return;
    dragged.current = false;
    const from = rectOf(tile.place);
    const box = scrollerOf(el);
    const start = { x: e.clientX, y: e.clientY, top: box.scrollTop };
    let at = { x: e.clientX, y: e.clientY };
    let frame = 0;
    let next: Held = { id: tile.id, how, place: tile.place, dx: 0, dy: 0 };
    const follow = () => {
      const dx = at.x - start.x;
      const dy = at.y - start.y + box.scrollTop - start.top;
      const { x, y, w, h } = tile.place;
      const place =
        how === 'move'
          ? { x: Math.min(GRID_COLUMNS - w, Math.max(0, Math.round((from.x + dx) / column))), y: Math.max(0, Math.round((from.y + dy) / ROW)), w, h }
          : { x, y, w: Math.min(GRID_COLUMNS - x, Math.max(SIDE_MIN, Math.round((from.w + dx + GAP) / column))), h: Math.min(HEIGHT_MAX, Math.max(SIDE_MIN, Math.round((from.h + dy + GAP) / ROW))) };
      next = { id: tile.id, how, place: samePlace(place, next.place) ? next.place : place, dx, dy };
      setHeld(next);
    };
    const scroll = () => {
      const page = box === document.scrollingElement || box === document.documentElement;
      const { top, bottom } = page ? { top: 0, bottom: window.innerHeight } : box.getBoundingClientRect();
      const by = at.y < top + SCROLL_ZONE ? at.y - top - SCROLL_ZONE : at.y > bottom - SCROLL_ZONE ? at.y - bottom + SCROLL_ZONE : 0;
      const was = box.scrollTop;
      if (by !== 0) box.scrollTop += Math.sign(by) * Math.min(14, Math.ceil(Math.abs(by) / 4));
      if (box.scrollTop !== was) follow();
      frame = requestAnimationFrame(scroll);
    };
    const stop = () => cancelAnimationFrame(frame);
    followPointer(e, {
      onMove: (move) => {
        at = { x: move.clientX, y: move.clientY };
        if (frame === 0) frame = requestAnimationFrame(scroll);
        follow();
      },
      onDrop: () => {
        stop();
        dragged.current = true;
        setTimeout(() => (dragged.current = false));
        letGo.current(next.id, next.place);
      },
      onCancel: () => {
        stop();
        putBack(tile.id);
      },
    });
  };

  // ---------- By keyboard, and by the buttons on the tile ----------

  const picked = held?.how === 'keys' ? held : null;
  const pickedId = picked?.id;
  const onEscape = useEffectEvent(() => pickedId !== undefined && putBack(pickedId));
  useEffect(() => (pickedId === undefined ? undefined : holdEscape('drag', () => onEscape())), [pickedId]);
  const pickUp = (tile: BoardTile) => {
    if (dragged.current) return;
    if (picked?.id === tile.id) return drop(tile.id, picked.place);
    setHeld({ id: tile.id, how: 'keys', place: tile.place, dx: 0, dy: 0 });
    setSaid(fillTemplate(t('boardPicked'), { name: tile.name }));
  };
  const step = (by: { x: number; y: number }, resize: boolean) => {
    if (!picked) return;
    const place = stepTile(tiles, picked.id, picked.place, by, resize);
    if (!place) return setSaid(t('boardNoFurther'));
    setHeld({ ...picked, place });
    setSaid(spoken(place));
  };
  const onKeyDown = (e: KeyboardEvent, tile: BoardTile) => {
    const by = ARROWS[e.key];
    if (!by || picked?.id !== tile.id) return;
    e.preventDefault();
    step(by, e.shiftKey);
  };
  // What is moved by keys stays on screen.
  const pickedPlace = picked?.place;
  useEffect(() => {
    if (pickedPlace) root.current?.querySelector('[data-held]')?.scrollIntoView?.({ block: 'nearest' });
  }, [pickedPlace]);

  const styleOf = (tile: BoardTile): CSSProperties => {
    if (oneColumn) return { '--rows': tile.place.h } as CSSProperties;
    const free = held?.id === tile.id && held.how !== 'keys' ? held : null;
    const { x, y, w, h } = rectOf(free ? tile.place : (places.get(tile.id) ?? tile.place));
    const moves = free?.how === 'move';
    const sizes = free?.how === 'size';
    return {
      transform: `translate(${String(x + (moves ? free.dx : 0))}px, ${String(y + (moves ? free.dy : 0))}px)`,
      inlineSize: sizes ? Math.max(SIDE_MIN * column - GAP, Math.min(width - x, w + free.dx)) : w,
      blockSize: sizes ? Math.max(SIDE_MIN * ROW - GAP, h + free.dy) : h,
    };
  };
  const target = held && held.how !== 'keys' ? places.get(held.id) : undefined;
  const shown = target && rectOf(target);
  const rows = Math.max(0, ...[...places.values()].map((p) => p.y + p.h));

  return (
    <div className="board-tiles">
      {oneColumn && <p className="board-one-column">{t(panel ? 'boardOneColumnPanel' : 'boardOneColumn')}</p>}
      <div ref={root} className="board-grid" data-one-column={oneColumn || undefined} data-arranging={held ? '' : undefined} style={oneColumn ? undefined : { blockSize: rows * ROW }}>
        {shown && <div className="tile-target" style={{ transform: `translate(${String(shown.x)}px, ${String(shown.y)}px)`, inlineSize: shown.w, blockSize: shown.h }} />}
        {ordered.map((tile) => {
          const p = places.get(tile.id) ?? tile.place;
          const isPicked = picked?.id === tile.id;
          return (
            <div
              key={tile.id}
              role="group"
              className="tile"
              aria-label={tile.name}
              data-tile={tile.id}
              data-place={[p.x, p.y, p.w, p.h].join(',')}
              data-kind={tile.content.kind}
              data-held={held?.id === tile.id ? held.how : undefined}
              style={styleOf(tile)}
              onKeyDown={(e) => onKeyDown(e, tile)}
              onPointerDown={(e) => {
                const on = e.target as Element;
                if (!oneColumn && !picked && on.closest('[data-grab]') && !on.closest('.tile-does, input, .tile-run-open')) grab(e, tile, 'move');
              }}
              onBlur={(e) => {
                if (isPicked && !e.currentTarget.contains(e.relatedTarget)) drop(tile.id, picked.place);
              }}
            >
              {!oneColumn && (
                <button type="button" className="btn btn-icon tile-grip" data-grab aria-label={fillTemplate(t('boardMove'), { name: tile.name })} title={t('boardMoveHow')} aria-pressed={isPicked} onClick={() => pickUp(tile)}>
                  <LineIcon name="grip" size={16} />
                </button>
              )}
              <Tile tile={tile} desk={desk} onOpen={onOpen} />
              {!oneColumn && (
                <div
                  className="tile-corner"
                  onPointerDown={(e) => {
                    if (!picked) grab(e, tile, 'size');
                  }}
                />
              )}
              {isPicked && (
                <div className="tile-pad" role="toolbar" aria-label={fillTemplate(t('boardMove'), { name: tile.name })}>
                  {PAD.map(({ title, steps }) => (
                    <div key={title ?? 'move'} className="tile-pad-part">
                      {title && <span>{t(title)}</span>}
                      {steps.map(({ name, icon, by }) => (
                        <button key={name} type="button" className="btn btn-icon" aria-label={t(name)} title={t(name)} data-to={name} onClick={() => step(by, title !== null)}>
                          <LineIcon name={icon} size={16} />
                        </button>
                      ))}
                    </div>
                  ))}
                  <button
                    type="button"
                    className="btn btn-small btn-primary"
                    onClick={(e) => {
                      e.currentTarget.closest('.tile')?.querySelector<HTMLElement>('.tile-grip')?.focus();
                      drop(tile.id, picked.place);
                    }}
                  >
                    {t('boardDrop')}
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
      <p className="sr-only" aria-live="polite">
        {said}
      </p>
    </div>
  );
}
