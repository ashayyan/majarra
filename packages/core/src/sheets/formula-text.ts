import { GIVES_RANGES, isFunction, NEWER, NEWER_SHEET, TAKES_RANGES } from './functions.js';
import { type FormulaToken, readFormula } from './refs.js';

/**
 * How a formula is written in the file against how a person writes it: functions newer than Excel
 * 2007 carry a mark in the file, and so do the names inside LET and LAMBDA. Without the mark Excel
 * shows #NAME?.
 */

/** A name that a LET or LAMBDA of the same formula gives. */
const OWN_MARK = /^_xlpm\./i;
const OWN = '_xlpm.';
const MARK = /^_xlfn\.(?:_xlws\.)?|^_xlws\.|^_xlpm\./i;

export const isOwnName = (text: string): boolean => OWN_MARK.test(text);

/** A function's name as people know it, in capitals. */
export const functionName = (text: string): string => text.replace(MARK, '').toUpperCase();

/** The formula as a person reads and types it. */
export function shownFormula(formula: string): string {
  if (!formula.includes('_xl')) return formula;
  return readFormula(formula)
    .map((t) => (t.t === 'function' || t.t === 'name' ? t.text.replace(MARK, '') : t.text))
    .join('');
}

/** The names a LET or LAMBDA whose opening bracket stands at `open` gives to its own values. */
function ownNames(tokens: readonly FormulaToken[], open: number, every: 1 | 2): string[] {
  const names: string[] = [];
  let depth = 0;
  let argument = 0;
  for (let i = open; i < tokens.length; i++) {
    const token = tokens[i];
    if (token?.t === 'name' && depth === 1 && argument % every === 0 && /^\s*,/.test(tokens[i + 1]?.text ?? '')) names.push(token.text.replace(MARK, '').toLowerCase());
    if (token?.t !== 'text') continue;
    for (const ch of token.text) {
      if (ch === '(' || ch === '{') depth++;
      else if (ch === ')' || ch === '}') depth--;
      else if (ch === ',' && depth === 1) argument++;
      if (depth === 0 && ch === ')') return names;
    }
  }
  return names;
}

/** The formula as the file holds it: capitals for functions and cells, and the marks Excel looks for. */
export function fileFormula(formula: string): string {
  const tokens = readFormula(formula.trim().replace(/^=/, ''));
  const own = new Set<string>();
  for (const [i, t] of tokens.entries()) {
    if (t.t !== 'function') continue;
    const name = functionName(t.text);
    if (name === 'LET' || name === 'LAMBDA') for (const n of ownNames(tokens, i + 1, name === 'LET' ? 2 : 1)) own.add(n);
  }
  return tokens
    .map((t) => {
      if (t.t === 'function') {
        const name = functionName(t.text);
        if (own.has(name.toLowerCase())) return `_xlpm.${t.text.replace(MARK, '')}`;
        return NEWER_SHEET.has(name) ? `_xlfn._xlws.${name}` : NEWER.has(name) ? `_xlfn.${name}` : name;
      }
      if (t.t === 'name') {
        const name = t.text.replace(MARK, '');
        return own.has(name.toLowerCase()) ? `_xlpm.${name}` : /^(?:true|false)$/i.test(name) ? name.toUpperCase() : t.text;
      }
      if (t.t === 'ref') return t.prefix + t.text.slice(t.prefix.length).toUpperCase();
      // `Sales[@Price]` is short for `Sales[[#This Row],[Price]]`, which is what the file says.
      if (t.t === 'table') return t.text.replace(/\[@\]$/, '[#This Row]').replace(/\[@(\[.*\]|[^\]]*)\]$/s, (_, column: string) => `[[#This Row],${column.startsWith('[') ? column : `[${column}]`}]`);
      return t.text;
    })
    .join('');
}

/**
 * Whether a formula works on a range as a whole, `SUM(A1:A3*B1:B3)`. The file then has to say that
 * it is an array formula, or Excel takes one cell of each range. What a function nobody knows does
 * with its ranges cannot be told, so it is left as it was typed.
 */
export function needsArray(tokens: readonly FormulaToken[], names?: ReadonlySet<string>): boolean {
  const calls: (string | null)[] = [];
  const unknown = (name: string | null): boolean => name !== null && !name.startsWith(OWN) && !isFunction(name) && names?.has(name.toLowerCase()) !== true;
  for (const [i, t] of tokens.entries()) {
    if (t.t === 'function' && GIVES_RANGES.has(functionName(t.text))) return true;
    if (t.t === 'text') {
      const before = tokens[i - 1];
      for (const [k, ch] of [...t.text].entries()) {
        if (ch === '(') calls.push(k === 0 && before?.t === 'function' ? (isOwnName(before.text) ? OWN : functionName(before.text)) : null);
        else if (ch === ')') calls.pop();
        else if (ch === '{') return calls.every((name) => name === null || (!TAKES_RANGES.has(name) && !unknown(name)));
      }
      continue;
    }
    const wide = (t.t === 'ref' && !t.single) || (t.t === 'table' && !/#This Row/i.test(t.text));
    if (!wide) continue;
    const call = calls.findLast((name) => name !== null);
    if (unknown(call ?? null)) continue;
    if (call === undefined || !TAKES_RANGES.has(call)) return true;
    const text = (token: FormulaToken | undefined): string => (token?.t === 'text' ? token.text.trim() : '');
    if (/[-+*/^&=<>]$/.test(text(tokens[i - 1])) || /^[-+*/^&=<>%]/.test(text(tokens[i + 1]))) return true;
  }
  return false;
}
