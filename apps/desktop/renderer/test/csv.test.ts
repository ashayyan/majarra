import { describe, expect, it } from 'vitest';
import { compareCells, toNumber } from '../src/fileview/csv';

describe('cells of a table in order', () => {
  it('puts numbers in order as numbers and words as words, with empty cells last either way', () => {
    const cells = ['10', '', '9', '1,200'];
    expect([...cells].sort((a, b) => compareCells(a, b))).toEqual(['9', '10', '1,200', '']);
    expect([...cells].sort((a, b) => compareCells(a, b, 'desc'))).toEqual(['1,200', '10', '9', '']);
    expect(compareCells('b', 'a')).toBeGreaterThan(0);
    expect(toNumber('4.5%')).toBe(4.5);
    expect(toNumber('abc')).toBeNull();
  });
});
