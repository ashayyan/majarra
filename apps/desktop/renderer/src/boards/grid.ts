import type { BoardPlace } from '../featureRequests';

/** The board's grid, with the smallest and largest tile main takes. */
export const GRID_COLUMNS = 12;
export const SIDE_MIN = 3;
export const HEIGHT_MAX = 30;
const LAST_ROW = 2000;

export interface PlacedTile {
  id: string;
  place: BoardPlace;
}

/** As the person reads them: from the top, and from the start of each row. */
export const inOrder = <T extends PlacedTile>(tiles: readonly T[]): T[] => [...tiles].sort((a, b) => a.place.y - b.place.y || a.place.x - b.place.x);

const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, Math.round(v)));
const overlaps = (a: BoardPlace, b: BoardPlace): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const same = (a: BoardPlace, b: BoardPlace): boolean => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

function fitted(place: BoardPlace): BoardPlace {
  const w = clamp(place.w, SIDE_MIN, GRID_COLUMNS);
  return { x: clamp(place.x, 0, GRID_COLUMNS - w), y: clamp(place.y, 0, LAST_ROW), w, h: clamp(place.h, SIDE_MIN, HEIGHT_MAX) };
}

/**
 * Puts one tile somewhere else, or gives it another size. A tile in its way goes up when it fits
 * above, else down, and every gap closes upward. Answers only what moved, the tile itself first.
 */
export function placeTile(tiles: readonly PlacedTile[], id: string, next: BoardPlace): PlacedTile[] {
  const tile = tiles.find((t) => t.id === id);
  if (!tile) return [];
  const held = fitted(next);
  const now = new Map(tiles.map((t) => [t.id, t.id === id ? held : t.place]));
  const readingOrder = (): string[] =>
    [...now].sort(([a, p], [b, q]) => p.y - q.y || Number(b === id) - Number(a === id) || p.x - q.x).map(([key]) => key);

  const done = [held];
  for (const other of readingOrder()) {
    let place = now.get(other);
    if (other === id || !place) continue;
    if (overlaps(place, held)) {
      const above = { ...place, y: held.y - place.h };
      if (above.y >= 0 && [...now].every(([key, p]) => key === other || !overlaps(p, above))) place = above;
    }
    for (let under = done.filter((d) => overlaps(d, place as BoardPlace)); under.length > 0; under = done.filter((d) => overlaps(d, place as BoardPlace))) {
      place = { ...place, y: Math.max(...under.map((d) => d.y + d.h)) };
    }
    now.set(other, place);
    done.push(place);
  }

  const settled: BoardPlace[] = [];
  for (const key of readingOrder()) {
    let place = now.get(key) ?? held;
    for (let up = { ...place, y: place.y - 1 }; up.y >= 0 && !settled.some((s) => overlaps(s, up)); up = { ...up, y: up.y - 1 }) place = up;
    now.set(key, place);
    settled.push(place);
  }

  const order = [tile, ...tiles.filter((t) => t.id !== id)];
  return order.flatMap((t) => {
    const place = now.get(t.id) ?? t.place;
    return same(place, t.place) ? [] : [{ id: t.id, place }];
  });
}

const placeOf = (tiles: readonly PlacedTile[], id: string): BoardPlace | undefined => tiles.find((t) => t.id === id)?.place;

/** Where one tile ends up when it is put at `next`. */
const landing = (tiles: readonly PlacedTile[], id: string, next: BoardPlace): BoardPlace | undefined => placeTile(tiles, id, next).find((t) => t.id === id)?.place ?? placeOf(tiles, id);

/**
 * One press of an arrow key: from `now`, the nearest place that way the tile really goes to, so a
 * press is never undone by the gap it leaves closing. Null at the edge. With `resize` its size changes.
 */
export function stepTile(tiles: readonly PlacedTile[], id: string, now: BoardPlace, by: { x: number; y: number }, resize: boolean): BoardPlace | null {
  if (resize) {
    const next = { ...now, w: clamp(now.w + by.x, SIDE_MIN, GRID_COLUMNS - now.x), h: clamp(now.h + by.y, SIDE_MIN, HEIGHT_MAX) };
    return same(next, now) ? null : next;
  }
  if (by.y === 0) {
    const x = clamp(now.x + by.x, 0, GRID_COLUMNS - now.w);
    return x === now.x ? null : (landing(tiles, id, { ...now, x }) ?? null);
  }
  const last = Math.max(0, ...tiles.map((t) => t.place.y + t.place.h));
  for (let y = now.y + by.y; y >= 0 && y <= last; y += by.y) {
    const at = landing(tiles, id, { ...now, y });
    if (at && (at.y - now.y) * by.y > 0) return at;
  }
  return null;
}
