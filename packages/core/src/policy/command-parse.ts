/**
 * Reads a command line the way its shell would, far enough to say which programs start with which
 * words (God mode, command-judge.ts). Three small readers: POSIX sh, bash and zsh; PowerShell;
 * cmd. None of them runs anything, and none guesses: text that a reader does not follow throws
 * Unreadable, and what a shell would only know while running (a variable, the output of a command)
 * stays a hole in the word.
 */

export type Shell = 'posix' | 'powershell' | 'cmd';

/** The text cannot be read; the judge answers "cannot read" for all of it. */
export class Unreadable extends Error {
  override readonly name = 'Unreadable';
}

/** A piece of a word: plain characters, a variable, a command whose output stands here, or something unknown. */
export type Cell =
  | { readonly t: 'c'; readonly c: string; readonly q: boolean }
  | { readonly t: 'v'; readonly name: string; readonly q: boolean }
  /** `file`: the word is the name of a pipe to or from the command. `block`: a `{…}` of PowerShell, which runs later. `sum`: its output is part of a sum. */
  | { readonly t: 's'; readonly text: string; readonly q: boolean; readonly file?: true; readonly block?: true; readonly sum?: true }
  /** `of`: the variables it is made of. */
  | { readonly t: 'x'; readonly q: boolean; readonly block?: true; readonly of?: readonly string[] };
export type Word = readonly Cell[];

export interface Redirect {
  readonly op: '>' | '<';
  readonly target: Word;
}

/** One program start. */
export interface Step {
  readonly kind: 'step';
  words: Word[];
  /** `NAME=value` in front of the program, or alone. */
  sets: { readonly name: string; readonly value: Word }[];
  redirects: Redirect[];
  /** A heredoc or here-string. */
  input: Word | null;
  /** The steps whose output is piped in. */
  from: readonly Step[] | null;
  /** What joins it to the step before. */
  op: ';' | '&&' | '||' | '|';
  /** Runs every time the text runs: not in a branch, a loop or a function, nor after && or ||. */
  sure: boolean;
  /** In a loop or a function it may run more than once; in a function, later than where it stands. */
  again: 'loop' | 'function' | null;
  /** Steps with the same number are joined by && alone: each one runs only if those before it worked. */
  chain: number;
  /** A PowerShell expression in place of a program. */
  expr?: string;
}

/** `open` and `close` stand round a subshell: a folder change inside it ends with it. */
export type Item = Step | { readonly kind: 'open' } | { readonly kind: 'close' };

export interface Parsed {
  readonly items: readonly Item[];
  /** Functions the text defines, with the number of items before the first body; the bodies are among the items. */
  readonly functions: ReadonlyMap<string, { readonly at: number; readonly sure: boolean }>;
}

/** Stands where a running shell would put something this reader does not know; in the text of a command it means the same. */
export const HOLE = '\u0000';

const NESTING_MAX = 60;

const plain = (word: Word): string | null => (word.every((c) => c.t === 'c' && !c.q) ? word.map((c) => (c.t === 'c' ? c.c : '')).join('') : null);
const lit = (c: string, q: boolean): Cell => ({ t: 'c', c, q });

/** Collects steps, and knows what is piped into what and what runs for sure. */
class Builder {
  readonly items: Item[] = [];
  readonly functions = new Map<string, { at: number; sure: boolean }>();
  #step: Step | null = null;
  #op: Step['op'] = ';';
  /** The steps of the command or group that just ended: what a pipe after it carries. */
  #last: Step[] = [];
  /** For each open group: where its steps begin, what is piped into it, and whether it may not run. */
  readonly #groups: { from: readonly Step[] | null; steps: Step[]; maybe: boolean; again: Step['again'] }[] = [];
  #defining = false;
  #piped: readonly Step[] | null = null;
  #chain = 0;

  get step(): Step {
    if (this.#step) return this.#step;
    const group = this.#groups.at(-1);
    if (this.#op !== '&&') this.#chain++;
    this.#step = {
      kind: 'step',
      words: [],
      sets: [],
      redirects: [],
      input: null,
      from: this.#piped ?? group?.from ?? null,
      op: this.#op,
      chain: this.#chain,
      again: this.#groups.reduce<Step['again']>((all, g) => (all === 'function' ? all : (g.again ?? all)), null),
      sure: (this.#op === ';' || this.#op === '|') && this.#piped === null && !this.#groups.some((g) => g.maybe),
    };
    return this.#step;
  }

  /** Nothing of the next step was read yet. */
  get empty(): boolean {
    return this.#step === null;
  }

  /** `&`: what ends here runs beside the rest, and what it sets stays there. */
  background(): void {
    for (const step of this.#step ? [this.#step] : this.#last) step.sure = false;
    this.end(';');
  }

  end(op: Step['op']): void {
    const step = this.#step;
    if (step) {
      this.items.push(step);
      for (const g of this.#groups) g.steps.push(step);
      this.#last = [step];
      this.#step = null;
    }
    this.#piped = op === '|' ? this.#last : null;
    this.#op = op;
  }

  /** The function whose body opens next. */
  define(name: string, sure = this.#op === ';' && this.#piped === null && this.#groups.length === 0): void {
    const known = this.functions.get(name);
    this.#defining = true;
    this.functions.set(name, known ? { at: known.at, sure: known.sure && sure } : { at: this.items.length, sure });
  }

  openGroup(maybe: boolean, loop = false): void {
    if (this.#groups.length >= NESTING_MAX) throw new Unreadable('nested too deep');
    this.#groups.push({ from: this.#piped ?? this.#groups.at(-1)?.from ?? null, steps: [], maybe: maybe || this.#op === '&&' || this.#op === '||' || this.#op === '|', again: this.#defining ? 'function' : loop ? 'loop' : null });
    this.#defining = false;
    this.#piped = null;
    this.#op = ';';
    this.#chain++;
  }

  closeGroup(): void {
    this.end(';');
    const group = this.#groups.pop();
    if (!group) throw new Unreadable('closed what was not open');
    this.#last = group.steps;
    this.#chain++;
  }

  done(): Parsed {
    this.end(';');
    if (this.#groups.length > 0) throw new Unreadable('left open');
    return { items: this.items, functions: this.functions };
  }
}

// ---------------------------------------------------------------- POSIX

const BLANK = /[ \t]/;
const ENDS_WORD = new Set([' ', '\t', '\n', ';', '&', '|', '<', '>', '(', ')']);
const SKIPPED = new Set(['then', 'do', 'else', '!', 'time', 'coproc']);
const OPENS = new Set(['if', 'while', 'until']);
const CLOSES = new Set(['fi', 'done', 'esac', '}']);

/** The place of the `)` that closes the one before `from`. */
function closingParen(s: string, from: number): number {
  const stack = [')'];
  const heredocs: { end: string; tabs: boolean }[] = [];
  let i = from;
  while (i < s.length) {
    const c = s[i];
    const top = stack.at(-1);
    const heredoc = c === '<' && top !== '"' ? /^<<(-?)[ \t]*(['"]?)([\w.-]+)\2/.exec(s.slice(i, i + 200)) : null;
    if (heredoc && s[i - 1] !== '<') {
      heredocs.push({ end: heredoc[3] ?? '', tabs: heredoc[1] === '-' });
      i += heredoc[0].length;
      continue;
    }
    if (c === '\n' && heredocs.length > 0) {
      i++;
      for (const doc of heredocs.splice(0)) i = pastHeredoc(s, i, doc);
      continue;
    }
    if (c === '\\') {
      i += 2;
      continue;
    }
    if (c === '`') {
      i = closingTick(s, i + 1) + 1;
      continue;
    }
    if (c === '$' && s[i + 1] === '(') {
      stack.push(')');
      i += 2;
    } else if (top === '"') {
      if (c === '"') stack.pop();
      i++;
    } else if (c === "'") {
      const end = s.indexOf("'", i + 1);
      if (end === -1) throw new Unreadable('open quote');
      i = end + 1;
    } else if (c === '#' && /[\s;(]/.test(s[i - 1] ?? ' ')) {
      const eol = s.indexOf('\n', i);
      i = eol === -1 ? s.length : eol;
    } else {
      if (c === '"') stack.push('"');
      else if (c === '(') stack.push(')');
      else if (c === ')') {
        stack.pop();
        if (stack.length === 0) return i;
      }
      i++;
    }
    if (stack.length > NESTING_MAX) throw new Unreadable('nested too deep');
  }
  throw new Unreadable('open bracket');
}

function pastHeredoc(s: string, from: number, doc: { end: string; tabs: boolean }): number {
  let i = from;
  while (i < s.length) {
    const eol = s.indexOf('\n', i);
    const line = s.slice(i, eol === -1 ? s.length : eol);
    if ((doc.tabs ? line.replace(/^\t+/, '') : line) === doc.end) return i + line.length;
    if (eol === -1) break;
    i = eol + 1;
  }
  throw new Unreadable('open heredoc');
}

function closingTick(s: string, from: number): number {
  for (let i = from; i < s.length; i++) {
    if (s[i] === '\\') i++;
    else if (s[i] === '`') return i;
  }
  throw new Unreadable('open backtick');
}

/** `$'...'`: the escapes bash knows. */
function ansiC(s: string, from: number): { text: string; next: number } {
  const simple: Record<string, string> = { n: '\n', t: '\t', r: '\r', a: '\x07', b: '\b', e: '\x1b', E: '\x1b', f: '\f', v: '\v' };
  let text = '';
  let i = from;
  for (;;) {
    const c = s[i];
    if (c === undefined) throw new Unreadable('open quote');
    if (c === "'") return { text, next: i + 1 };
    if (c !== '\\') {
      text += c;
      i++;
      continue;
    }
    const code = /^\\(?:x([0-9a-fA-F]{1,2})|u([0-9a-fA-F]{1,4})|U([0-9a-fA-F]{1,8})|([0-7]{1,3}))/.exec(s.slice(i, i + 12));
    if (code) {
      const n = code[4] !== undefined ? parseInt(code[4], 8) : parseInt(code[1] ?? code[2] ?? code[3] ?? '', 16);
      if (n === 0 || n > 0x10ffff) throw new Unreadable('bad escape');
      text += String.fromCodePoint(n);
      i += code[0].length;
      continue;
    }
    const e = s[i + 1] ?? '';
    if (e === 'c') throw new Unreadable('control escape');
    text += simple[e] ?? e;
    i += 2;
  }
}

/** A `$` in a word: a variable, a command, or something only the running shell knows. */
function dollar(s: string, at: number, q: boolean, out: Cell[]): number {
  const next = s[at + 1];
  if (next === '(') {
    const end = closingParen(s, at + 2);
    const inner = s.slice(at + 2, end);
    if (inner.startsWith('(') && inner.endsWith(')')) {
      // Arithmetic: a number, but a command inside it still runs.
      out.push(...sumsIn(inner.slice(1, -1), q), { t: 'x', q });
    } else {
      out.push({ t: 's', text: inner, q });
    }
    return end + 1;
  }
  if (next === '{') {
    const end = s.indexOf('}', at + 2);
    if (end === -1) throw new Unreadable('open brace');
    const inner = s.slice(at + 2, end);
    if (/^([A-Za-z_]\w*|0)$/.test(inner)) out.push({ t: 'v', name: inner, q });
    else if (inner === 'BASH_SOURCE[0]') out.push({ t: 'v', name: '0', q });
    else {
      // `${x:-$(command)}`: the closing brace is not simply the next one.
      if (/["'\\{`]|\$[({]/.test(inner)) throw new Unreadable('a variable with a command in it');
      // It reads the value as a prompt, and runs what stands in it.
      if (inner.endsWith('@P')) throw new Unreadable('a variable with a command in it');
      out.push({ t: 'x', q, ...(!inner.startsWith('#') && { of: [...(inner.match(/[A-Za-z_]\w*/g) ?? []), ...(/^[\d@*]/.test(inner) ? ['@'] : [])] }) });
    }
    return end + 1;
  }
  const name = /^[A-Za-z_]\w*/.exec(s.slice(at + 1, at + 200))?.[0];
  if (name !== undefined) {
    out.push({ t: 'v', name, q });
    return at + 1 + name.length;
  }
  if (next !== undefined && /[0-9@*#?$!-]/.test(next)) {
    // `$$` is a number; which one does not matter.
    out.push(next === '$' ? lit('12345', q) : next === '0' ? { t: 'v', name: '0', q } : { t: 'x', q, ...(/[\d@*]/.test(next) && { of: ['@'] }) });
    return at + 2;
  }
  out.push(lit('$', q));
  return at + 1;
}

/** The commands in text a shell expands but does not run as a line. */
const commandsIn = (s: string, q: boolean): (Cell & { t: 's' })[] => doubleQuoted(s, 0, null, q).cells.filter((c) => c.t === 's');
const sumsIn = (s: string, q: boolean): Cell[] => commandsIn(s, q).map((c) => ({ ...c, sum: true }));

function doubleQuoted(s: string, from: number, end: '"' | null, q = true): { cells: Cell[]; next: number } {
  const cells: Cell[] = [];
  let i = from;
  let run = '';
  const flush = (): void => {
    if (run !== '') cells.push(lit(run, q));
    run = '';
  };
  for (;;) {
    const c = s[i];
    if (c === undefined) {
      if (end !== null) throw new Unreadable('open quote');
      flush();
      return { cells, next: i };
    }
    if (c === end) {
      flush();
      return { cells, next: i + 1 };
    }
    if (c === '\\') {
      const e = s[i + 1] ?? '';
      if (e !== '\n') run += e === '$' || e === '`' || e === '\\' || (e === '"' && end !== null) ? e : `\\${e}`;
      i += 2;
    } else if (c === '`') {
      flush();
      i = tick(s, i, q, cells);
    } else if (c === '$') {
      flush();
      i = dollar(s, i, q, cells);
    } else {
      run += c;
      i++;
    }
  }
}

function tick(s: string, at: number, q: boolean, out: Cell[]): number {
  const end = closingTick(s, at + 1);
  out.push({ t: 's', text: s.slice(at + 1, end).replace(/\\([`$\\])/g, '$1'), q });
  return end + 1;
}

/** One word from `from`; `next` is the character after it. An empty quoted word has one empty cell. */
function posixWord(s: string, from: number): { word: Cell[]; next: number } {
  const word: Cell[] = [];
  let i = from;
  for (;;) {
    const c = s[i];
    if (c === undefined) break;
    if ((c === '<' || c === '>') && s[i + 1] === '(' && word.length === 0) {
      const end = closingParen(s, i + 2);
      word.push({ t: 's', text: s.slice(i + 2, end), q: false, file: true });
      i = end + 1;
      continue;
    }
    if (c === '(' && word.length > 0) {
      const before = word.at(-1);
      const mark = before?.t === 'c' && !before.q ? before.c : '';
      if (mark === '=') {
        // An array: its commands run, its value is not followed.
        const end = closingParen(s, i + 1);
        word.push(...commandsIn(s.slice(i + 1, end), false), { t: 'x', q: false });
        i = end + 1;
        continue;
      }
      if (/^[@?*+!]$/.test(mark)) {
        const end = closingParen(s, i + 1);
        word.push({ t: 'x', q: false });
        i = end + 1;
        continue;
      }
    }
    if (ENDS_WORD.has(c)) break;
    if (c === '\\') {
      const e = s[i + 1];
      if (e === undefined) throw new Unreadable('ends with a backslash');
      if (e !== '\n') word.push(lit(e, true));
      i += 2;
    } else if (c === "'") {
      const end = s.indexOf("'", i + 1);
      if (end === -1) throw new Unreadable('open quote');
      word.push(lit(s.slice(i + 1, end), true));
      i = end + 1;
    } else if (c === '"' || (c === '$' && s[i + 1] === '"')) {
      const { cells, next } = doubleQuoted(s, c === '"' ? i + 1 : i + 2, '"');
      word.push(...(cells.length === 0 ? [lit('', true)] : cells));
      i = next;
    } else if (c === '$' && s[i + 1] === "'") {
      const { text, next } = ansiC(s, i + 2);
      word.push(lit(text, true));
      i = next;
    } else if (c === '`') i = tick(s, i, false, word);
    else if (c === '$') i = dollar(s, i, false, word);
    else {
      word.push(lit(c, false));
      i++;
    }
  }
  return { word, next: i };
}

/** `NAME=` or `NAME+=` at the head of a word. */
function assignment(word: Word): { name: string; value: Word } | null {
  let head = '';
  for (const [i, cell] of word.entries()) {
    if (cell.t !== 'c' || cell.q) return null;
    head += cell.c;
    if (cell.c !== '=') continue;
    const name = /^([A-Za-z_]\w*)(\[.*\])?(\+)?=$/.exec(head);
    if (!name) return null;
    return { name: name[1] ?? '', value: [...(name[2] === undefined && name[3] === undefined ? [] : [{ t: 'x' as const, q: false, of: [name[1] ?? ''] }]), ...word.slice(i + 1)] };
  }
  return null;
}

function parsePosix(s: string): Parsed {
  const b = new Builder();
  const heredocs: { step: Step; end: string; literal: boolean; tabs: boolean }[] = [];
  /** What each open keyword or bracket was, so that a wrong close is seen. */
  const open: string[] = [];
  let i = 0;

  const newline = (): void => {
    for (const doc of heredocs.splice(0)) {
      const lines: string[] = [];
      for (;;) {
        if (i >= s.length) break;
        const eol = s.indexOf('\n', i);
        const raw = s.slice(i, eol === -1 ? s.length : eol);
        i = eol === -1 ? s.length : eol + 1;
        const line = doc.tabs ? raw.replace(/^\t+/, '') : raw;
        if (line === doc.end) break;
        lines.push(line);
      }
      const body = lines.map((l) => `${l}\n`).join('');
      doc.step.input = doc.literal ? [lit(body, true)] : doubleQuoted(body, 0, null).cells;
    }
  };
  const skipBlanks = (): void => {
    while (i < s.length && (BLANK.test(s[i] ?? '') || s.startsWith('\\\n', i))) i += s[i] === '\\' ? 2 : 1;
  };
  const word = (): Word => {
    skipBlanks();
    const r = posixWord(s, i);
    if (r.word.length === 0) throw new Unreadable('a word is missing');
    i = r.next;
    return r.word;
  };
  /** The words up to the end of the line or a `;`: a for list, a case word. */
  const data = (name: string | null): void => {
    const words: Word[] = [[lit(':', false)]];
    for (;;) {
      skipBlanks();
      if (i >= s.length || s[i] === '\n' || s[i] === ';') break;
      const w = word();
      if (words.length === 1 && plain(w) === 'in') {
        if (name === null) break;
        continue;
      }
      words.push(w);
    }
    b.step.words = words;
    if (name !== null) b.step.sets.push({ name, value: [{ t: 'x', q: false }] });
    b.end(';');
  };
  /** `case` patterns up to their `)`. */
  const pattern = (): void => {
    for (;;) {
      while (i < s.length && /[\s;]/.test(s[i] ?? '')) i++;
      if (/^esac(?![\w-])/.test(s.slice(i, i + 5))) return;
      if (s[i] !== '#') break;
      while (i < s.length && s[i] !== '\n') i++;
    }
    while (i < s.length && s[i] !== ')') {
      if (s[i] === '"' || s[i] === "'") {
        const end = s.indexOf(s[i] ?? '', i + 1);
        if (end === -1) throw new Unreadable('open quote');
        if (/[$`]/.test(s.slice(i, end))) throw new Unreadable('a computed pattern');
        i = end + 1;
      } else if (s[i] === '`' || s[i] === '$' || s[i] === '\\') throw new Unreadable('a computed pattern');
      else i++;
    }
    if (i >= s.length) throw new Unreadable('open case');
    i++;
  };

  const keyword = (name: string): boolean => {
    if (SKIPPED.has(name)) return true;
    if (OPENS.has(name)) {
      open.push(name);
      b.openGroup(true, name !== 'if');
      return true;
    }
    if (name === 'elif') return true;
    if (name === '{') {
      open.push('{');
      b.openGroup(false);
      return true;
    }
    if (CLOSES.has(name)) {
      const was = open.pop();
      const fits = name === 'fi' ? was === 'if' : name === 'done' ? was === 'while' || was === 'until' || was === 'for' : name === 'esac' ? was === 'case' : was === '{';
      if (!fits) throw new Unreadable('closed what was not open');
      b.closeGroup();
      return true;
    }
    if (name === 'for' || name === 'select') {
      skipBlanks();
      open.push('for');
      b.openGroup(true, true);
      if (s.startsWith('((', i)) {
        const end = closingParen(s, i + 1);
        b.step.words = [[lit(':', false)], sumsIn(s.slice(i + 2, end - 1), false)];
        b.end(';');
        i = end + 1;
        return true;
      }
      const variable = plain(word());
      if (variable === null) throw new Unreadable('a computed loop');
      data(variable);
      return true;
    }
    if (name === 'case') {
      open.push('case');
      b.openGroup(true);
      data(null);
      pattern();
      return true;
    }
    if (name === 'function') {
      const called = plain(word());
      if (called === null) throw new Unreadable('a computed function');
      skipBlanks();
      if (s.startsWith('()', i)) i += 2;
      functionBody(called);
      return true;
    }
    if (name === '[[') {
      const words: Word[] = [[lit('[[', false)]];
      for (;;) {
        while (i < s.length && /[\s&|<>()]/.test(s[i] ?? '')) i++;
        if (i >= s.length) throw new Unreadable('open test');
        const r = posixWord(s, i);
        if (r.word.length === 0) throw new Unreadable('open test');
        i = r.next;
        if (plain(r.word) === ']]') break;
        words.push(r.word);
      }
      b.step.words = words;
      return true;
    }
    return false;
  };
  const functionBody = (name: string, sure?: boolean): void => {
    b.define(name, sure);
    while (i < s.length && /\s/.test(s[i] ?? '')) i++;
    if (s[i] !== '{' || !/\s/.test(s[i + 1] ?? '')) throw new Unreadable('a function without braces');
    i++;
    open.push('{');
    b.openGroup(true);
  };

  while (i < s.length) {
    skipBlanks();
    const c = s[i];
    if (c === undefined) break;
    const two = s.slice(i, i + 2);
    if (c === '#') {
      while (i < s.length && s[i] !== '\n') i++;
    } else if (c === '\n') {
      b.end(';');
      i++;
      newline();
    } else if (two === ';;' || two === ';&') {
      if (open.at(-1) !== 'case') throw new Unreadable('a stray ;;');
      b.end(';');
      i += 2;
      pattern();
    } else if (c === ';') {
      b.end(';');
      i++;
    } else if (two === '&&' || two === '||') {
      b.end(two);
      i += 2;
    } else if (two === '&>') {
      i += two.length + (s[i + 2] === '>' ? 1 : 0);
      b.step.redirects.push({ op: '>', target: word() });
    } else if (c === '&') {
      b.background();
      i++;
    } else if (c === '|') {
      b.end('|');
      i += two === '|&' ? 2 : 1;
    } else if (c === '(') {
      if (b.empty) {
        if (two === '((') {
          const end = closingParen(s, i + 1);
          b.step.words = [[lit(':', false)], sumsIn(s.slice(i + 2, end - 1), false)];
          i = end + 1;
          continue;
        }
        b.openGroup(false);
        b.items.push({ kind: 'open' });
        open.push('(');
        i++;
        continue;
      }
      const step = b.step;
      const name = step.words.length === 1 ? plain(step.words[0] ?? []) : null;
      if (name === null || !/^\(\s*\)/.test(s.slice(i, i + 20))) throw new Unreadable('a stray bracket');
      step.words = [[lit(':', false)]];
      b.end(';');
      i = s.indexOf(')', i) + 1;
      functionBody(name, step.sure && step.again === null && open.length === 0);
    } else if (c === ')') {
      if (open.pop() !== '(') throw new Unreadable('a stray bracket');
      b.closeGroup();
      b.items.push({ kind: 'close' });
      i++;
    } else if ((c === '<' || c === '>') && s[i + 1] !== '(') {
      redirect();
    } else {
      const fd = /^\d+(?=[<>])/.exec(s.slice(i, i + 12))?.[0];
      if (fd !== undefined) {
        i += fd.length;
        redirect();
        continue;
      }
      const w = word();
      const fresh = b.empty;
      if (fresh) {
        const name = plain(w);
        if (name !== null && keyword(name)) continue;
      }
      const step = b.step;
      const set = step.words.length === 0 ? assignment(w) : null;
      if (set) step.sets.push(set);
      else step.words.push(w);
    }
  }
  newline();
  if (open.length > 0) throw new Unreadable('left open');
  return b.done();

  function redirect(): void {
    const op = /^(<<<|<<-|<<|<>|<&|<|>>|>&|>\||>)/.exec(s.slice(i, i + 3))?.[0] ?? '';
    i += op.length;
    const target = word();
    const step = b.step;
    if (op === '<<<') step.input = [...target, lit('\n', true)];
    else if (op === '<<' || op === '<<-') {
      if (target.some((cell) => cell.t !== 'c')) throw new Unreadable('a computed heredoc end');
      heredocs.push({ step, end: target.map((cell) => (cell.t === 'c' ? cell.c : '')).join(''), literal: target.some((cell) => cell.q), tabs: op === '<<-' });
    } else if ((op === '>&' || op === '<&') && /^(\d+-?|-)$/.test(plain(target) ?? '')) return;
    else step.redirects.push({ op: op.startsWith('<') && op !== '<>' ? '<' : '>', target });
  }
}

// ---------------------------------------------------------------- PowerShell

/** PowerShell reads curly quotes as quotes and long dashes as a minus. */
const psPlain = (s: string): string =>
  s
    .replace(/[\u2018\u2019\u201a\u201b]/g, "'")
    .replace(/[\u201c\u201d\u201e]/g, '"')
    .replace(/[\u2013\u2014\u2015]/g, '-')
    .replace(/\r\n?/g, '\n');

const PS_ESCAPES: Record<string, string> = { n: '\n', t: '\t', r: '\r', a: '\x07', b: '\b', f: '\f', v: '\v' };

/** The character after a backtick. PowerShell 5 and 7 do not agree on `e and `u, so neither is followed. */
function psEscape(e: string): string {
  if (e === 'e' || e === 'u') throw new Unreadable('an escape of one version');
  return PS_ESCAPES[e] ?? e;
}

/** The place of the bracket that closes the one before `from`. */
function psClose(s: string, from: number, first: ')' | '}' | ']'): number {
  const stack: string[] = [first];
  let i = from;
  while (i < s.length) {
    const c = s[i] ?? '';
    if (c === '`') i += 2;
    else if (c === "'" || c === '"') i = psStringEnd(s, i);
    else if (c === '#' && /[\s;{(]/.test(s[i - 1] ?? ' ')) while (i < s.length && s[i] !== '\n') i++;
    else {
      if (c === '(' || c === '{' || c === '[') stack.push(c === '(' ? ')' : c === '{' ? '}' : ']');
      else if (c === ')' || c === '}' || c === ']') {
        if (stack.pop() !== c) throw new Unreadable('brackets do not match');
        if (stack.length === 0) return i;
      }
      i++;
    }
    if (stack.length > NESTING_MAX) throw new Unreadable('nested too deep');
  }
  throw new Unreadable('open bracket');
}

/** The place after a string that starts at `at`. */
function psStringEnd(s: string, at: number): number {
  const q = s[at];
  if (s[at - 1] === '@' && s[at + 1] === '\n') {
    const end = s.indexOf(`\n${q ?? ''}@`, at + 1);
    if (end === -1) throw new Unreadable('open text block');
    return end + 3;
  }
  for (let i = at + 1; i < s.length; i++) {
    if (s[i] === '`' && q === '"') i++;
    else if (q === '"' && s[i] === '$' && s[i + 1] === '(') i = psClose(s, i + 2, ')');
    else if (s[i] === q) {
      if (s[i + 1] === q) i++;
      else return i + 1;
    }
  }
  throw new Unreadable('open quote');
}

function psDollar(s: string, at: number, q: boolean, out: Cell[]): number {
  if (s[at + 1] === '(') {
    const end = psClose(s, at + 2, ')');
    out.push({ t: 's', text: s.slice(at + 2, end), q });
    return end + 1;
  }
  const braced = /^\$\{([^}`]+)\}/.exec(s.slice(at, at + 200));
  const name = braced ?? /^\$((?:[A-Za-z]+:)?\w+)/.exec(s.slice(at, at + 200));
  if (!name) {
    out.push(/[$?^]/.test(s[at + 1] ?? '') ? { t: 'x', q } : lit('$', q));
    return at + (/[$?^]/.test(s[at + 1] ?? '') ? 2 : 1);
  }
  const next = at + name[0].length;
  const variable = (name[1] ?? '').toLowerCase();
  if (variable === 'true' || variable === 'false' || variable === 'null') out.push(lit(variable, true));
  else if (!q && /^(\.\w|\[|\()/.test(s.slice(next, next + 2))) {
    let i = next;
    while (i < s.length && /[.\w[(]/.test(s[i] ?? '')) i = s[i] === '(' ? psClose(s, i + 1, ')') + 1 : s[i] === '[' ? psClose(s, i + 1, ']') + 1 : i + 1;
    // A property is a value only the running shell knows; a call or an index can run something.
    const text = s.slice(at, i);
    out.push(/^\$(_|psitem)\.fullname$/i.test(text) ? { t: 'v', name: variable, q: true } : text.includes('(') ? { t: 's', text, q } : { t: 'x', q });
    return i;
  } else out.push({ t: 'v', name: variable, q });
  return next;
}

function psString(s: string, at: number, out: Cell[]): number {
  const end = psStringEnd(s, at);
  const q = s[at];
  const block = s[at - 1] === '@' && s[at + 1] === '\n';
  const body = block ? s.slice(at + 2, end - 3) : s.slice(at + 1, end - 1);
  if (q === "'") {
    out.push(lit(block ? body : body.replace(/''/g, "'"), true));
    return end;
  }
  let run = '';
  const flush = (): void => {
    if (run !== '') out.push(lit(run, true));
    run = '';
  };
  const before = out.length;
  let i = 0;
  while (i < body.length) {
    const c = body[i] ?? '';
    if (c === '`') {
      const e = body[i + 1] ?? '';
      run += psEscape(e);
      i += 2;
    } else if (c === '"' && !block) {
      run += '"';
      i += 2;
    } else if (c === '$') {
      flush();
      i = psDollar(body, i, true, out);
    } else {
      run += c;
      i++;
    }
  }
  flush();
  if (out.length === before) out.push(lit('', true));
  return end;
}

/** The values of a `@{...}` table that can run something. */
function psTable(inner: string): string[] {
  return inner.split(/[;\n]/).flatMap((entry) => {
    const value = entry.slice(entry.indexOf('=') + 1).trim();
    return /^[A-Za-z&.]/.test(value) ? [value] : psInner(value);
  });
}

/** Commands inside the brackets of an expression, each in its own text. */
function psInner(expr: string): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < expr.length) {
    const c = expr[i] ?? '';
    if (c === '`') i += 2;
    else if (c === "'" || c === '"') {
      const cells: Cell[] = [];
      i = psString(expr, i, cells);
      for (const cell of cells) if (cell.t === 's') out.push(cell.text);
    } else if (c === '(' || c === '{') {
      const end = psClose(expr, i + 1, c === '(' ? ')' : '}');
      const inner = expr.slice(i + 1, end);
      out.push(...(c === '{' && expr[i - 1] === '@' ? psTable(inner) : [inner]));
      i = end + 1;
    } else i++;
  }
  return out;
}

const PS_SKIPPED = new Set(['try', 'finally', 'else', 'do', 'begin', 'process', 'end', 'return', 'throw', 'exit', 'break', 'continue', 'trap', 'catch']);
const PS_BRACKET = new Set(['if', 'elseif', 'while', 'until', 'switch', 'for', 'foreach']);

function parsePowerShell(source: string): Parsed {
  const s = psPlain(source);
  const b = new Builder();
  let i = 0;
  let blocks = 0;

  const skipBlanks = (): void => {
    for (;;) {
      if (BLANK.test(s[i] ?? '')) i++;
      else if (s.startsWith('`\n', i)) i += 2;
      else if (s.startsWith('<#', i)) {
        const end = s.indexOf('#>', i);
        if (end === -1) throw new Unreadable('open comment');
        i = end + 2;
      } else return;
    }
  };
  /** Text that runs, but whose place in the line is not followed. */
  const nested = (text: string): void => {
    const step = b.step;
    step.words = [[lit(':', false)], [{ t: 's', text, q: true }]];
  };
  const word = (): { word: Cell[]; more: boolean } => {
    const cells: Cell[] = [];
    while (i < s.length) {
      const c = s[i] ?? '';
      if (/[\s;|&{}()]/.test(c) && !(cells.length === 0 && (c === '(' || c === '{'))) break;
      if (c === '>' || (c === '<' && cells.length === 0)) break;
      if (c === ',') {
        i++;
        skipBlanks();
        while (s[i] === '\n') i++;
        return { word: cells, more: true };
      }
      if (c === '(' || c === '{') {
        const end = psClose(s, i + 1, c === '(' ? ')' : '}');
        cells.push({ t: 's', text: s.slice(i + 1, end), q: true, ...(c === '{' && { block: true as const }) });
        i = end + 1;
        // `(command).Property`: what follows the bracket is not followed.
        if (/[.[]/.test(s[i] ?? '')) {
          const rest = /^[^\s;|&{}),]*/.exec(s.slice(i, i + 500))?.[0] ?? '';
          if (/[('"]/.test(rest)) throw new Unreadable('a call on a result');
          i += rest.length;
        }
      } else if (c === '`') {
        const e = s[i + 1] ?? '';
        cells.push(lit(psEscape(e), true));
        i += 2;
      } else if (c === "'" || c === '"') i = psString(s, i, cells);
      else if (c === '@' && /["']/.test(s[i + 1] ?? '')) i = psString(s, i + 1, cells);
      else if (c === '@' && /[({]/.test(s[i + 1] ?? '')) {
        const end = psClose(s, i + 2, s[i + 1] === '(' ? ')' : '}');
        const inner = s.slice(i + 2, end);
        for (const text of s[i + 1] === '(' ? [inner] : psTable(inner)) cells.push({ t: 's', text, q: true });
        cells.push({ t: 'x', q: true });
        i = end + 1;
      } else if (c === '$') i = psDollar(s, i, false, cells);
      else {
        cells.push(lit(c, false));
        i++;
      }
    }
    return { word: cells, more: false };
  };
  const expression = (): void => {
    const from = i;
    while (i < s.length) {
      const c = s[i] ?? '';
      if (c === '`') i += 2;
      else if (c === "'" || c === '"') i = psStringEnd(s, i);
      else if (c === '(' || c === '{' || c === '[') i = psClose(s, i + 1, c === '(' ? ')' : c === '{' ? '}' : ']') + 1;
      else if (/[;|\n}>]/.test(c) || s.startsWith('&&', i) || (/^[0-9*]>/.test(s.slice(i, i + 2)) && BLANK.test(s[i - 1] ?? ''))) break;
      else i++;
    }
    const text = s.slice(from, i);
    const step = b.step;
    step.expr = text;
    step.words = psInner(text).map((inner) => [{ t: 's', text: inner, q: true }]);
  };

  while (i < s.length) {
    skipBlanks();
    const c = s[i];
    if (c === undefined) break;
    const two = s.slice(i, i + 2);
    if (c === '#') {
      while (i < s.length && s[i] !== '\n') i++;
      continue;
    }
    if (c === '\n' || c === ';') {
      b.end(';');
      i++;
      continue;
    }
    if (two === '&&' || two === '||') {
      b.end(two);
      i += 2;
      continue;
    }
    if (c === '|') {
      b.end('|');
      i++;
      while (/\s/.test(s[i] ?? '')) i++;
      continue;
    }
    if (c === '}') {
      if (blocks === 0) throw new Unreadable('a stray bracket');
      blocks--;
      b.closeGroup();
      i++;
      continue;
    }
    if (c === ')') throw new Unreadable('a stray bracket');
    if (!b.empty) {
      if (c === '&') {
        b.background();
        i++;
        continue;
      }
      const redirect = /^([0-9*]?)(>>?)(&[0-9])?/.exec(s.slice(i, i + 5));
      if (redirect) {
        i += redirect[0].length;
        if (redirect[3] !== undefined) continue;
        skipBlanks();
        b.step.redirects.push({ op: '>', target: word().word });
        continue;
      }
      if (c === '<') throw new Unreadable('no such redirect');
      const step = b.step;
      for (;;) {
        const r = word();
        if (r.word.length > 0) step.words.push(...splitParameter(r.word));
        if (!r.more) break;
      }
      continue;
    }
    // The start of a statement.
    if (c === '{') {
      blocks++;
      b.openGroup(true, true);
      i++;
      continue;
    }
    if ((c === '&' || c === '.') && /[\s"'$({]/.test(s[i + 1] ?? '')) {
      i++;
      skipBlanks();
      if (s[i] === '{') continue;
      const r = word();
      const step = b.step;
      // A dot runs the file here; `&` runs it as any program.
      step.words = c === '.' ? [[lit('.', false)], r.word] : [r.word];
      continue;
    }
    const name = /^[A-Za-z][\w-]*/.exec(s.slice(i, i + 80))?.[0].toLowerCase() ?? '';
    const after = s.slice(i + name.length).trimStart()[0];
    if (PS_BRACKET.has(name) && after === '(') {
      i = s.indexOf('(', i);
      const end = psClose(s, i + 1, ')');
      const inner = s.slice(i + 1, end);
      nested(name === 'foreach' ? inner.replace(/^\s*\$\w+\s+in\s/i, '') : inner);
      const each = name === 'foreach' ? /^\s*\$(\w+)/.exec(inner)?.[1] : undefined;
      if (each !== undefined) b.step.sets.push({ name: each.toLowerCase(), value: [{ t: 'x', q: false }] });
      b.end(';');
      i = end + 1;
      continue;
    }
    if (PS_SKIPPED.has(name)) {
      i += name.length;
      skipBlanks();
      while (name === 'catch' && s[i] === '[') {
        i = psClose(s, i + 1, ']') + 1;
        skipBlanks();
      }
      continue;
    }
    if (name === 'param' && after === '(') {
      i = s.indexOf('(', i);
      const end = psClose(s, i + 1, ')');
      if (/[({&]/.test(s.slice(i + 1, end).replace(/\[[^\]]*\]/g, ''))) throw new Unreadable('a parameter with a command');
      i = end + 1;
      continue;
    }
    if (name === 'function' || name === 'filter') {
      const head = /^\w+\s+([\w:-]+)\s*(\([^(){}]*\))?\s*(?=\{)/.exec(s.slice(i, i + 500));
      if (!head) throw new Unreadable('a function');
      b.define((head[1] ?? '').toLowerCase());
      i += head[0].length;
      continue;
    }
    if (/^(class|using|enum|workflow|configuration|data|dynamicparam)$/.test(name) || s.startsWith('--%', i)) throw new Unreadable('not followed');
    const set = /^\$(?:(?:script|global|local|private):)?((?:env:)?\w+)\s*(\+?=)(?!=)\s*/i.exec(s.slice(i, i + 200));
    if (set) {
      i += set[0].length;
      const variable = (set[1] ?? '').toLowerCase();
      const start = i;
      const cells: Cell[] = [];
      if (/["']/.test(s[i] ?? '')) i = psString(s, i, cells);
      if (cells.length > 0 && set[2] === '=' && /^\s*(\n|;|\}|$)/.test(s.slice(i, i + 200))) {
        b.step.sets.push({ name: variable, value: cells });
        continue;
      }
      i = start;
      const command = set[2] === '=' ? (/^[A-Za-z][^\n;|&{}()"'`<>#]*('[^'\n]*')?[ \t]*(?=\n|;|$)/.exec(s.slice(i, i + 1_000))?.[0] ?? '') : '';
      if (command !== '') {
        // One command: what it prints is the value.
        b.step.sets.push({ name: variable, value: [{ t: 's', text: command, q: true }] });
        i += command.length;
        continue;
      }
      b.step.sets.push({ name: variable, value: [{ t: 'x', q: false }] });
      b.end(';');
      continue;
    }
    if (/[$[(@"'0-9!+,-]/.test(c)) {
      expression();
      continue;
    }
    const r = word();
    if (r.word.length === 0 || r.more) throw new Unreadable('not followed');
    b.step.words.push(r.word);
  }
  if (blocks > 0) throw new Unreadable('left open');
  return b.done();
}

/** `-Path:C:\x` is two words; a switch set to true or false stays one. */
function splitParameter(word: Cell[]): Word[] {
  let head = '';
  for (const [i, cell] of word.entries()) {
    if (cell.t !== 'c' || cell.q) return [word];
    head += cell.c;
    if (cell.c === ':' && /^-[A-Za-z]+:$/.test(head)) {
      const value = word.slice(i + 1);
      const only = value.length === 1 ? value[0] : undefined;
      return only?.t === 'c' && /^(true|false)$/.test(only.c) ? [word] : [word.slice(0, i), ...(value.length > 0 ? [value] : [])];
    }
  }
  return [word];
}

// ---------------------------------------------------------------- cmd

/** Commands of cmd itself take `,`, `;` and `=` as a blank, and need no blank before a `/`, `.` or `\`. */
const CMD_BUILTIN = 'del|erase|rd|rmdir|copy|move|ren|rename|md|mkdir|type|cd|chdir|echo|call|start|format|pushd|popd|exit|goto|dir|mklink|assoc|ftype';
const CMD_GLUED = new RegExp(`^(${CMD_BUILTIN})([/\\\\.,;=:+[\\]].*)$`, 'i');
const CMD_ALONE = new RegExp(`^(${CMD_BUILTIN})$`, 'i');

function parseCmd(source: string): Parsed {
  const s = source.replace(/\r\n?/g, '\n');
  const b = new Builder();
  let i = 0;
  let open = 0;
  /** After a command of cmd itself: these end a word too. */
  let loose = false;

  const word = (): Cell[] => {
    const cells: Cell[] = [];
    let quoted = false;
    while (i < s.length) {
      const c = s[i] ?? '';
      if (c === '\n') break;
      if (c === '%') {
        const name = /^%([A-Za-z_][\w()]*)%/.exec(s.slice(i, i + 100));
        const own = /^%~dp0/i.exec(s.slice(i, i + 5));
        const other = /^(%%?~?[\w$:]*[A-Za-z0-9*]|%[^%\s"&|<>]*%)/.exec(s.slice(i, i + 200));
        // `%X:"=%` and `%a"b%` are gone before cmd looks for quotes, and what stood behind them runs.
        if (!name && !own && s[i + 1] !== '%' && !/^%[~\d*]/.test(s.slice(i, i + 2)) && /^%[^%\n"&|<>^]*["&|<>^][^%\n]*%/.test(s.slice(i, i + 8_000))) throw new Unreadable('a variable with a quote in it');
        if (name) cells.push({ t: 'v', name: (name[1] ?? '').toLowerCase(), q: quoted });
        else if (own) cells.push({ t: 'v', name: '~dp0', q: quoted });
        else cells.push(other ? { t: 'x', q: quoted } : lit('%', quoted));
        i += (name ?? own ?? other)?.[0].length ?? 1;
        continue;
      }
      if (c === '!' && /^![\w:~,=-]+!/.test(s.slice(i, i + 100))) {
        cells.push({ t: 'x', q: quoted });
        i = s.indexOf('!', i + 1) + 1;
        continue;
      }
      if (c === '"') {
        quoted = !quoted;
        cells.push(lit('', true));
        i++;
        continue;
      }
      if (!quoted) {
        if (c === '^') {
          // Whether such a quote opens one is up to the program that gets it.
          if (s[i + 1] === '"') throw new Unreadable('an escaped quote');
          if (s[i + 1] !== '\n') cells.push(lit(s[i + 1] ?? '', true));
          i += 2;
          continue;
        }
        if (/[ \t&|<>()]/.test(c) || (loose && /[,;=]/.test(c))) break;
      }
      cells.push(lit(c, quoted));
      i++;
    }
    return cells;
  };
  /** The rest of the line as it is, for `rem`, `set` and labels. */
  const line = (): string => {
    const from = i;
    while (i < s.length && s[i] !== '\n') i++;
    return s.slice(from, i);
  };

  while (i < s.length) {
    while (i < s.length && (BLANK.test(s[i] ?? '') || s.startsWith('^\n', i) || (loose && !b.empty && /[,;=]/.test(s[i] ?? '')))) i += s[i] === '^' ? 2 : 1;
    const c = s[i];
    if (c === undefined) break;
    const two = s.slice(i, i + 2);
    if (c === '\n' || c === '&' || c === '|') {
      b.end(two === '&&' || two === '||' ? two : c === '|' ? '|' : ';');
      loose = false;
      i += two === '&&' || two === '||' ? 2 : 1;
      continue;
    }
    if (c === '(' && b.empty) {
      b.openGroup(false);
      open++;
      i++;
      continue;
    }
    if (c === ')') {
      if (open === 0) throw new Unreadable('a stray bracket');
      open--;
      b.closeGroup();
      loose = false;
      i++;
      continue;
    }
    const redirect = /^[0-9]?(>>?|<)(&[0-9])?/.exec(s.slice(i, i + 5));
    if (redirect) {
      i += redirect[0].length;
      if (redirect[2] !== undefined) continue;
      while (BLANK.test(s[i] ?? '')) i++;
      b.step.redirects.push({ op: redirect[1] === '<' ? '<' : '>', target: word() });
      continue;
    }
    if (c === '(') throw new Unreadable('a stray bracket');
    if (b.empty) {
      if (/[@,;=]/.test(c)) {
        i++;
        continue;
      }
      const name = /^[A-Za-z]+/.exec(s.slice(i, i + 20))?.[0].toLowerCase() ?? '';
      if (c === ':' || name === 'rem') {
        // `rem & x` runs x, and a caret at the end takes the next line in.
        if (/^rem\s*[&|]|\^\s*$/i.test(line())) throw new Unreadable('a remark that goes on');
        continue;
      }
      if (name === 'else') {
        i += 4;
        continue;
      }
      if (name === 'if') {
        const test = /^if(\s+\/i)?(\s+not)?\s+(errorlevel\s+\S+|(?:exist|defined)\s+("[^"\n]*"|[^\s"]+)|("[^"\n]*"|[^\s"=]+)\s*==\s*("[^"\n]*"|[^\s"]+)|\S+\s+(?:equ|neq|lss|leq|gtr|geq)\s+\S+)\s*/i.exec(s.slice(i, i + 2_000));
        if (!test) throw new Unreadable('an if');
        i += test[0].length;
        // What follows may not run: a step after `&&` is not a sure one.
        b.end('&&');
        continue;
      }
      if (name === 'for') {
        const loop = /^for(\s+\/[a-z]+)?(\s+("[^"\n]*"|[^\s%"]+))?\s+%%?\S\s+in\s*\(([^)\n]*)\)\s*do\s+/i.exec(s.slice(i, i + 4_000));
        if (!loop) throw new Unreadable('a for');
        i += loop[0].length;
        const set = (loop[4] ?? '').trim();
        const command = /^(['`])(.*)\1$/.exec(set)?.[2];
        b.step.words = [[lit(':', false)], ...(command !== undefined ? [[{ t: 's' as const, text: command.replace(/\^(.)/g, '$1'), q: true }]] : [])];
        b.end('&&');
        continue;
      }
      if (name === 'set' && !/^set\s*\/[ap]/i.test(s.slice(i, i + 12))) {
        const text = /^set\s*("?)([^=&|<>\n"]*)=?([^&|<>\n]*)/i.exec(s.slice(i, i + 8_000));
        i += text?.[0].length ?? 3;
        const value = (text?.[3] ?? '').replace(/"\s*$/, '');
        const variable = (text?.[2] ?? '').trim().toLowerCase();
        b.step.sets.push({ name: variable, value: /[%!^"]/.test(value) ? [{ t: 'x', q: false }] : [lit(value, true)] });
        continue;
      }
    }
    const start = i;
    const w = word();
    if (w.length === 0) throw new Unreadable('not followed');
    if (b.empty) {
      const name = w.map((cell) => (cell.t === 'c' ? cell.c : HOLE)).join('');
      const glued = CMD_GLUED.exec(name)?.[1];
      if (glued !== undefined) {
        // The name ends where cmd ends it; the rest is read again as its arguments.
        if (!s.startsWith(name.slice(0, glued.length + 1), start)) throw new Unreadable('a name in pieces');
        b.step.words.push([lit(glued, false)]);
        i = start + glued.length;
        loose = true;
        continue;
      }
      loose = CMD_ALONE.test(name);
    }
    b.step.words.push(w);
  }
  if (open > 0) throw new Unreadable('left open');
  return b.done();
}

export function parseCommand(text: string, shell: Shell): Parsed {
  if (shell === 'posix') return parsePosix(text);
  return shell === 'powershell' ? parsePowerShell(text) : parseCmd(text);
}

// ---------------------------------------------------------------- words to text

/** A name `find` looks for: `whole` when it is held against the whole path. */
export interface Sought {
  readonly glob: string;
  readonly whole: boolean;
}

/** One argument as the program gets it. */
export interface Arg {
  readonly text: string;
  /** No hole in it. */
  readonly known: boolean;
  /** The shell or the command opens `*`, `?` and `[...]` in it. */
  readonly glob: boolean;
  /** A `{…}` of PowerShell, judged where it stands. */
  readonly block?: true;
  /** It stands for every file under its folder, at any depth, that has all of these names. */
  readonly found?: readonly Sought[];
}

export const arg = (text: string): Arg => ({ text, known: true, glob: false });

const BRACE_WORDS_MAX = 256;

/** `a{b,c}d` to `abd acd`, and `{1..3}`: bash makes words of them before anything else. */
function braces(cells: Word): Word[] {
  const at = (i: number): string => {
    const cell = cells[i];
    return cell?.t === 'c' && !cell.q ? cell.c : '';
  };
  // For each `{` the `}` that closes it, found in one walk.
  const closes = new Map<number, number>();
  const open: number[] = [];
  for (let j = 0; j < cells.length; j++) {
    if (at(j) === '{') open.push(j);
    else if (at(j) === '}') {
      const from = open.pop();
      if (from !== undefined) closes.set(from, j);
    }
  }
  if (closes.size > BRACE_WORDS_MAX) throw new Unreadable('too many brackets');
  for (let i = 0; i < cells.length; i++) {
    const end = closes.get(i);
    if (end === undefined) continue;
    const commas: number[] = [];
    for (let j = i + 1; j < end; j++) {
      if (at(j) === ',') commas.push(j);
      j = closes.get(j) ?? j;
    }
    const inner = cells.slice(i + 1, end);
    let parts: Word[];
    if (commas.length > 0) parts = [i, ...commas].map((from, k) => cells.slice(from + 1, [...commas, end][k]));
    else if (/^[^.]+\.\.[^.]+/.test(inner.map((c) => (c.t === 'c' ? c.c : HOLE)).join(''))) parts = [[{ t: 'x', q: false }]];
    else continue;
    const tails = braces(cells.slice(end + 1));
    const out = parts.flatMap((part) => braces(part).flatMap((p) => tails.map((tail) => [...cells.slice(0, i), ...p, ...tail])));
    if (out.length > BRACE_WORDS_MAX) throw new Unreadable('too many words');
    return out;
  }
  return [cells];
}

/** `value` gives a variable's text, or null when it is not known. A loop over `*.txt` gives an Arg: its pattern stays one. */
export function expandWord(word: Word, shell: Shell, value: (name: string) => string | Arg | null): Arg[] {
  const variants = shell === 'posix' ? braces(word) : [word];
  return variants.map((cells) => {
    let text = '';
    let glob = false;
    let found: Arg['found'];
    for (const [i, cell] of cells.entries()) {
      if (cell.t === 'c') {
        const next = cells[i + 1];
        const alone = next === undefined || (next.t === 'c' && /^[/\\]/.test(next.c));
        if (cell.c === '~' && !cell.q && i === 0 && shell !== 'cmd') {
          const home = value('HOME');
          text += alone && typeof home === 'string' ? home : HOLE;
          continue;
        }
        text += cell.c;
        if ((!cell.q || shell !== 'posix') && /[*?[]/.test(cell.c)) glob = true;
      } else if (cell.t === 'v') {
        const known = value(cell.name);
        if (known !== null && typeof known !== 'string') {
          text += known.text;
          glob ||= known.glob;
          found ??= known.found;
          continue;
        }
        // Without quotes a shell splits the text and opens its patterns.
        text += known === null || (shell === 'posix' && !cell.q && /[\s*?[]/.test(known)) || (shell === 'cmd' && /[&|<>^"%\s]/.test(known)) ? HOLE : known;
      } else text += HOLE;
    }
    const only = cells.length === 1 ? cells[0] : undefined;
    return { text, known: !text.includes(HOLE), glob, ...(found && { found }), ...(only?.t === 'x' && only.block === true && { block: true as const }) };
  });
}
