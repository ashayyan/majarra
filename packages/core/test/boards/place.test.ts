import { describe, expect, it } from 'vitest';
import type { BoardPlace } from '@majarra/shared';
import { firstFreePlace, overlaps, settle } from '../../src/boards/place.js';

const at = (x: number, y: number, w: number, h: number): BoardPlace => ({ x, y, w, h });

describe('firstFreePlace', () => {
  it('gives each kind its own size', () => {
    expect(firstFreePlace([], 'data')).toEqual(at(0, 0, 6, 7));
    expect(firstFreePlace([], 'numbers')).toEqual(at(0, 0, 12, 3));
    expect(firstFreePlace([], 'diagram')).toEqual(at(0, 0, 12, 10));
    expect(firstFreePlace([], 'note')).toEqual(at(0, 0, 4, 5));
    expect(firstFreePlace([], 'page')).toEqual(at(0, 0, 6, 9));
    expect(firstFreePlace([], 'sheet')).toEqual(at(0, 0, 6, 9));
  });

  it('fills a gap before it starts a new row', () => {
    expect(firstFreePlace([at(0, 0, 6, 7)], 'data')).toEqual(at(6, 0, 6, 7));
    expect(firstFreePlace([at(0, 0, 6, 7), at(6, 0, 6, 7)], 'data')).toEqual(at(0, 7, 6, 7));
    expect(firstFreePlace([at(0, 0, 4, 5), at(8, 0, 4, 5)], 'note')).toEqual(at(4, 0, 4, 5));
  });
});

describe('settle', () => {
  it('leaves a board without overlaps alone', () => {
    expect(settle([{ id: 'a', place: at(0, 0, 6, 7) }, { id: 'b', place: at(6, 0, 6, 7) }], new Set(['a']))).toEqual([]);
  });

  it('keeps the tiles named first where they are and moves the ones under them down', () => {
    const moved = settle([{ id: 'a', place: at(0, 0, 6, 7) }, { id: 'b', place: at(3, 2, 6, 7) }, { id: 'c', place: at(6, 9, 6, 7) }], new Set(['b']));
    expect(moved).toEqual([{ id: 'a', place: at(0, 9, 6, 7) }]);
  });

  it('goes back to the top when there is no room left below', () => {
    const moved = settle([{ id: 'a', place: at(0, 1990, 6, 30) }, { id: 'b', place: at(0, 2000, 6, 30) }], new Set(['a']));
    expect(moved).toEqual([{ id: 'b', place: at(0, 0, 6, 30) }]);
  });

  it('never leaves two of forty tiles on top of each other', () => {
    const tiles = Array.from({ length: 40 }, (_, i) => ({ id: String(i), place: at(i % 7, i % 5, 3 + (i % 3), 3 + (i % 9)) }));
    const moved = new Map(settle(tiles, new Set(['3'])).map((t) => [t.id, t.place]));
    const after = tiles.map((t) => moved.get(t.id) ?? t.place);
    after.forEach((a, i) => after.slice(i + 1).forEach((b) => expect(overlaps(a, b)).toBe(false)));
    expect(moved.has('3')).toBe(false);
  });
});
