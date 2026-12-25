import type { StrangeWord } from '@majarra/shared';
import { functionName, isOwnName } from './formula-text.js';
import { closest, closestFunction, EXCEL_ONLY, isFunction } from './functions.js';
import { readFormula } from './refs.js';
import { tableNamed } from './tables.js';
import type { Workbook } from './workbook.js';

const WORD_MAX = 255;

/** The first word of a formula that nobody here knows, or that only Excel can work out. */
export function strangeWord(book: Workbook, formula: string): StrangeWord | null {
  const names = book.nameSet;
  const say = (word: string, kind: StrangeWord['kind'], like: string | null = null): StrangeWord => ({ word: word.slice(0, WORD_MAX), kind, ...(like !== null && { like: like.slice(0, WORD_MAX) }) });
  for (const { t, text } of readFormula(formula, names)) {
    if ((t !== 'function' && t !== 'name') || isOwnName(text) || names.has(text.toLowerCase())) continue;
    if (t === 'function') {
      const name = functionName(text);
      if (EXCEL_ONLY.has(name)) return say(name, 'excel');
      if (!isFunction(name)) return say(name, 'function', closestFunction(name));
    } else if (!text.includes('!') && !/^(?:true|false)$/i.test(text) && !tableNamed(book.parts, book.sheets, text)) {
      return say(text, 'name', closest(text, book.names.map((n) => n.name)));
    }
  }
  return null;
}
