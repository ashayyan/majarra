// P1-Q0 / AC7 bidi corpus: typed loader and strict validator (mirrors schema.json).
// Frontend's P1-F1a render test imports loadBidiCorpus() and checks each case's DOM direction.
import { readFileSync } from 'node:fs';

export type Dir = 'rtl' | 'ltr';
export const ISOLATE_KINDS = ['url', 'path', 'code', 'number', 'mention', 'english', 'arabic'] as const;
export type IsolateKind = (typeof ISOLATE_KINDS)[number];

export interface BidiIsolate {
  /** UTF-16 offset, inclusive. */
  start: number;
  /** UTF-16 offset, exclusive. text === case.text.slice(start, end). */
  end: number;
  text: string;
  dir: Dir;
  kind: IsolateKind;
}

export interface BidiCase {
  id: string;
  text: string;
  baseDirection: Dir;
  isolates: BidiIsolate[];
  note: string;
}

export interface BidiCorpus {
  version: 1;
  rule: string;
  cases: BidiCase[];
}

/** Strong right-to-left letters: Hebrew, Arabic, Syriac, Thaana, NKo, Arabic presentation forms. */
export const STRONG_RTL = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC]/u;
/** Strong left-to-right letters used in the corpus: Latin. */
export const STRONG_LTR = /[A-Za-z\u00C0-\u024F]/u;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isDir = (v: unknown): v is Dir => v === 'rtl' || v === 'ltr';
const onlyKeys = (o: Record<string, unknown>, keys: readonly string[], where: string): void => {
  for (const k of Object.keys(o)) if (!keys.includes(k)) throw new Error(`${where}: unknown key "${k}"`);
  for (const k of keys) if (!(k in o)) throw new Error(`${where}: missing "${k}"`);
};

function validateIsolate(v: unknown, where: string): BidiIsolate {
  if (!isObj(v)) throw new Error(`${where}: not an object`);
  onlyKeys(v, ['start', 'end', 'text', 'dir', 'kind'], where);
  const { start, end, text, dir, kind } = v;
  if (!Number.isInteger(start) || (start as number) < 0) throw new Error(`${where}: bad start`);
  if (!Number.isInteger(end) || (end as number) <= (start as number)) throw new Error(`${where}: bad end`);
  if (typeof text !== 'string' || text.length === 0) throw new Error(`${where}: bad text`);
  if (!isDir(dir)) throw new Error(`${where}: bad dir`);
  if (!(ISOLATE_KINDS as readonly unknown[]).includes(kind)) throw new Error(`${where}: bad kind`);
  return { start: start as number, end: end as number, text, dir, kind: kind as IsolateKind };
}

function validateCase(v: unknown, i: number): BidiCase {
  const where = `cases[${i}]`;
  if (!isObj(v)) throw new Error(`${where}: not an object`);
  onlyKeys(v, ['id', 'text', 'baseDirection', 'isolates', 'note'], where);
  const { id, text, baseDirection, isolates, note } = v;
  if (typeof id !== 'string' || !/^[a-z0-9-]+$/.test(id)) throw new Error(`${where}: bad id`);
  if (typeof text !== 'string' || text.length === 0) throw new Error(`${where} ${id}: bad text`);
  if (!isDir(baseDirection)) throw new Error(`${where} ${id}: bad baseDirection`);
  if (typeof note !== 'string' || note.length === 0) throw new Error(`${where} ${id}: bad note`);
  if (!Array.isArray(isolates)) throw new Error(`${where} ${id}: isolates must be an array`);
  return { id, text, baseDirection, note, isolates: isolates.map((iso, j) => validateIsolate(iso, `${where}.isolates[${j}]`)) };
}

/** Throws with the failing path on any schema violation (no extra keys, no missing keys). */
export function validateBidiCorpus(data: unknown, minCases = 30): BidiCorpus {
  if (!isObj(data)) throw new Error('corpus: not an object');
  const rest: Record<string, unknown> = { ...data };
  delete rest['$schema'];
  onlyKeys(rest, ['version', 'rule', 'cases'], 'corpus');
  if (rest['version'] !== 1) throw new Error('corpus: version must be 1');
  if (typeof rest['rule'] !== 'string' || rest['rule'].length === 0) throw new Error('corpus: bad rule');
  const cases = rest['cases'];
  if (!Array.isArray(cases) || cases.length < minCases) throw new Error(`corpus: need at least ${minCases} cases`);
  return { version: 1, rule: rest['rule'], cases: cases.map(validateCase) };
}

export function loadBidiCorpus(): BidiCorpus {
  return validateBidiCorpus(JSON.parse(readFileSync(new URL('./cases.json', import.meta.url), 'utf8')));
}

/** Direction of the first strong character outside the isolates; rtl when there is none. */
export function expectedBaseDirection(c: Pick<BidiCase, 'text' | 'isolates'>): Dir {
  const covered = coveredMask(c);
  for (let k = 0; k < c.text.length; k++) {
    if (covered[k]) continue;
    const ch = c.text.charAt(k);
    if (STRONG_RTL.test(ch)) return 'rtl';
    if (STRONG_LTR.test(ch)) return 'ltr';
  }
  return 'rtl';
}

export function coveredMask(c: Pick<BidiCase, 'text' | 'isolates'>): boolean[] {
  const mask = new Array<boolean>(c.text.length).fill(false);
  for (const iso of c.isolates) for (let k = iso.start; k < iso.end; k++) mask[k] = true;
  return mask;
}
