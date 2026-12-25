import type { SheetOp } from '@majarra/shared';
import { functionName } from './formula-text.js';
import { readFormula } from './refs.js';

/** What a bot's edits may not put in a file, because opening it in Excel would reach out or start something. */

/** Functions that call an address, a program, a service of Microsoft's or a data connection. */
const REACHES = new Set(
  (
    'WEBSERVICE RTD CALL REGISTER REGISTER.ID EXEC EVALUATE IMAGE STOCKHISTORY TRANSLATE DETECTLANGUAGE COPILOT PY FIELDVALUE SQL.REQUEST IMPORTDATA IMPORTFEED IMPORTHTML IMPORTRANGE IMPORTXML DDE ' +
    'CUBEKPIMEMBER CUBEMEMBER CUBEMEMBERPROPERTY CUBERANKEDMEMBER CUBESET CUBESETCOUNT CUBEVALUE'
  ).split(' '),
);
/** A whole web address with its host, or a place in the same file. */
const GOOD_LINK = /^"(?:https:\/\/[^\s"/?#@\\]+(?:[/?#"]|$)|#)/i;
const FILE_NAME = /[[\]/\\]|\.(?:xl[a-z]{1,2}|csv|ods)'?!/i;

/** The part of a formula that leaves the file, in the words it was written in, or null. */
export function leavesTheFile(formula: string): string | null {
  const tokens = readFormula(formula.trim().replace(/^=/, ''));
  for (const [i, token] of tokens.entries()) {
    if (token.t === 'string' || token.t === 'number' || token.t === 'error') continue;
    // `program|topic!item` starts a program. Nothing else in a formula has a bar.
    if (token.t !== 'table' && token.text.includes('|')) return '|';
    if (token.t === 'ref' && (token.external || FILE_NAME.test(token.prefix))) return token.text;
    if (token.t === 'name' && token.text.includes('!') && FILE_NAME.test(token.text)) return token.text;
    if (token.t !== 'function' && token.t !== 'name') continue;
    const name = functionName(token.text);
    if (REACHES.has(name) || /^_XLL\./.test(name)) return name;
    if (name !== 'HYPERLINK') continue;
    const open = tokens[i + 1];
    const link = tokens[i + 2];
    const next = tokens[i + 3];
    if (token.t !== 'function' || open?.t !== 'text' || open.text.trim() !== '(' || link?.t !== 'string' || !GOOD_LINK.test(link.text)) return name;
    // Nothing may be added to the address: it could lead elsewhere, or carry what a cell holds.
    if (next?.t !== 'text' || !/^\s*[,)]/.test(next.text)) return name;
  }
  return null;
}

/** Whether a program that opens a CSV would take these words for a formula. */
const LOOKS_LIKE_FORMULA = /^[\s\p{Cc}]*[=+\-@\uff1d\uff0b\uff0d\uff20]/u;
const PLAIN_NUMBER = /^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)(?:[Ee][+-]?\d+)?%?$/;

/** The words of a CSV cell, with a `'` in front when Excel would run them. */
export const safeCsvText = (text: string): string => (LOOKS_LIKE_FORMULA.test(text) && !PLAIN_NUMBER.test(text.trim()) ? `'${text}` : text);

/** An edit of a CSV with nothing in it that Excel would run. */
export function safeForCsv(op: SheetOp): SheetOp {
  if (op.op === 'set') return { ...op, cells: op.cells.map((cell) => (typeof cell.v === 'string' ? { ...cell, v: safeCsvText(cell.v) } : cell)) };
  if (op.op === 'append') return { ...op, rows: op.rows.map((row) => row.map((v) => (typeof v === 'string' ? safeCsvText(v) : v))) };
  return op;
}

/** Every formula an edit writes. */
export function formulasOf(op: SheetOp): string[] {
  const cells = op.op === 'set' ? op.cells.map((cell) => cell.v) : op.op === 'append' ? op.rows.flat() : [];
  return cells.flatMap((v) => (typeof v === 'object' && v !== null ? [v.f] : []));
}
