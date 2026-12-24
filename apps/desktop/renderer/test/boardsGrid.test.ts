import { describe, expect, it } from 'vitest';
import { boardPlaceSchema } from '../../../../packages/shared/src/board';
import { placeTile, type PlacedTile } from '../src/boards/grid';
import type { BoardPlace } from '../src/featureRequests';

const at = (x: number, y: number, w = 6, h = 7): BoardPlace => ({ x, y, w, h });
const after = (tiles: readonly PlacedTile[], moved: readonly PlacedTile[]): PlacedTile[] => tiles.map((t) => moved.find((m) => m.id === t.id) ?? t);
const overlap = (a: BoardPlace, b: BoardPlace) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const BOARD: PlacedTile[] = [{ id: 'a', place: at(0, 0) }, { id: 'b', place: at(6, 0) }, { id: 'c', place: at(0, 7) }];

describe('placeTile', () => {
  it('pushes the tiles in the way down and says only what moved, the tile itself first', () => {
    expect(placeTile(BOARD, 'b', at(0, 0))).toEqual([{ id: 'b', place: at(0, 0) }, { id: 'a', place: at(0, 7) }, { id: 'c', place: at(0, 14) }]);
  });

  it('closes the gap a tile leaves', () => {
    expect(placeTile(BOARD, 'a', at(6, 7))).toEqual([{ id: 'a', place: at(6, 7) }, { id: 'c', place: at(0, 0) }]);
  });

  it('a tile dropped past the one below changes places with it', () => {
    const two = [{ id: 'a', place: at(0, 0) }, { id: 'c', place: at(0, 7) }];
    expect(placeTile(two, 'a', at(0, 7))).toEqual([{ id: 'a', place: at(0, 7) }, { id: 'c', place: at(0, 0) }]);
  });

  it('a tile dropped far below goes up to the others', () => {
    expect(placeTile(BOARD, 'b', at(6, 90))).toEqual([]);
    expect(placeTile(BOARD, 'c', at(6, 90))).toEqual([{ id: 'c', place: at(6, 7) }]);
  });

  it('makes room when a tile grows', () => {
    expect(placeTile(BOARD, 'a', at(0, 0, 8, 9))).toEqual([{ id: 'a', place: at(0, 0, 8, 9) }, { id: 'b', place: at(6, 9) }, { id: 'c', place: at(0, 9) }]);
  });

  it('keeps a tile inside the board, and at a size main takes', () => {
    const one = [{ id: 'a', place: at(3, 0) }];
    expect(placeTile(one, 'a', at(-4, -2, 6, 7))).toEqual([{ id: 'a', place: at(0, 0) }]);
    expect(placeTile(one, 'a', at(11, 0, 6, 7))).toEqual([{ id: 'a', place: at(6, 0) }]);
    expect(placeTile(one, 'a', at(3, 0, 40, 90))).toEqual([{ id: 'a', place: at(0, 0, 12, 30) }]);
    expect(placeTile(one, 'a', at(3, 0, 1, 1))).toEqual([{ id: 'a', place: at(3, 0, 3, 3) }]);
    expect(placeTile(one, 'a', at(3.4, 0.2, 6, 7))).toEqual([]);
    expect(placeTile(one, 'gone', at(0, 0))).toEqual([]);
  });

  it('never overlaps and never leaves the twelve columns', () => {
    let seed = 20261224;
    const random = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return Math.floor((seed / 2147483648) * n);
    };
    const anywhere = () => at(random(16) - 2, random(60) - 3, random(14), random(34));
    let tiles: PlacedTile[] = Array.from({ length: 24 }, (_, i) => ({ id: String(i), place: { x: random(9), y: 0, w: 3, h: 3 } }));
    for (let i = 0; i < 500; i++) {
      tiles = after(tiles, placeTile(tiles, String(random(24)), anywhere()));
      for (const t of tiles) expect(boardPlaceSchema.safeParse(t.place).success).toBe(true);
      tiles.forEach((a, n) => tiles.slice(n + 1).forEach((b) => { if (overlap(a.place, b.place)) throw new Error(`move ${String(i)}: ${a.id} on ${b.id}`); }));
    }
  });
});
