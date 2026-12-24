import type { BoardContent, BoardPlace } from '@majarra/shared';

export type BoardKind = BoardContent['kind'];

const COLUMNS = 12;
/** The lowest row a tile may start on, as in boardPlaceSchema. */
const LAST_ROW = 2000;

const SIZES: Readonly<Record<BoardKind, Pick<BoardPlace, 'w' | 'h'>>> = {
  data: { w: 6, h: 7 },
  numbers: { w: 12, h: 3 },
  diagram: { w: 12, h: 10 },
  note: { w: 4, h: 5 },
  page: { w: 6, h: 9 },
  sheet: { w: 6, h: 9 },
};

export function overlaps(a: BoardPlace, b: BoardPlace): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

function firstFree(tiles: readonly BoardPlace[], size: Pick<BoardPlace, 'w' | 'h'>): BoardPlace {
  for (let y = 0; ; y++) {
    for (let x = 0; x + size.w <= COLUMNS; x++) {
      const place = { x, y, w: size.w, h: size.h };
      if (!tiles.some((t) => overlaps(t, place))) return place;
    }
  }
}

/** Where a new tile goes: the first gap its kind's size fits in, from the top and the left. */
export function firstFreePlace(tiles: readonly BoardPlace[], kind: BoardKind): BoardPlace {
  return firstFree(tiles, SIZES[kind]);
}

/**
 * The tiles to move so that no two overlap. The ones in `first` (what the person just placed) keep
 * their place; another one under them goes straight down to the next free row.
 */
export function settle<T extends { readonly id: string; readonly place: BoardPlace }>(
  tiles: readonly T[],
  first: ReadonlySet<string>,
): { id: string; place: BoardPlace }[] {
  const order = [...tiles].sort((a, b) => Number(first.has(b.id)) - Number(first.has(a.id)) || a.place.y - b.place.y || a.place.x - b.place.x);
  const done: BoardPlace[] = [];
  const moved: { id: string; place: BoardPlace }[] = [];
  for (const tile of order) {
    let place = tile.place;
    for (;;) {
      const under = done.filter((d) => overlaps(d, place));
      if (under.length === 0) break;
      const y = Math.max(...under.map((d) => d.y + d.h));
      place = y <= LAST_ROW ? { ...place, y } : firstFree(done, place);
    }
    done.push(place);
    if (place !== tile.place) moved.push({ id: tile.id, place });
  }
  return moved;
}
