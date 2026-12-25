import { HOLE, Unreadable, parseCommand, type Step, type Word } from './command-parse.js';

/**
 * Where bash reads a text as a sum or as the name of a variable, it also runs a command that stands
 * in an index of it: `x='a[$(rm -rf ~)]'; echo $((x))` (God mode, command-judge.ts). This notes which
 * variables are read that way, and which of them can hold such a text.
 */

const NAME = /[A-Za-z_]\w*/g;
/** `$1`, `$@` and the rest: what a script or a function was started with. */
const GIVEN = '@';
const RUNS_INSIDE = /\$\(|`/;
/** A text that could be the start, the middle or the end of an index with a command in it. */
const COULD_HOLD = /\[|\$\(|`/;
const WHOLE = /\[[^\]]*(\$\(|`)/;
/** What stands behind them is `$1` and the rest for the text they start. */
const STARTS_TEXT = /^(set|bash|sh|zsh|dash|ksh|source|\.)$|\//;
/** They take the names of variables. */
const TAKES_NAMES = /^(let|read|unset|declare|typeset|local|export|readonly|mapfile|readarray|getopts)$/;
const COMPARES = /^-(eq|ne|lt|le|gt|ge)$/;
/** Programs that print a number and nothing else, whatever they are given. */
const COUNTS = /^(wc|nproc|seq|gseq|id -[ugG]|grep (.* )?(-\w*c\w*|--count)\b|g?date (-u )?\+["']?(%[sYmdHMSjNuyUVw]|[-_])+|stat |tr (-cd|-dc) ["']?(0-9|\[:digit:\])|git rev-list .*--count|tput (cols|lines|colors)|getconf |pgrep -c|expr [\d\s+*/%()-]+$|echo -?[\d.]+$)/;
/** They pass on parts of what comes in, so a number stays one. */
const PASSES_ON = /^(tr|cut|head|tail|sort|uniq|xargs)\b/;

const spoken = (word: Word): string => word.map((c) => (c.t === 'c' ? c.c : c.t === 'v' ? '1' : HOLE)).join('');
const written = (word: Word): string => word.map((c) => (c.t === 'c' ? c.c : ' ')).join('');
/** The variables a word is made of. */
const inside = (word: Word): string[] => word.flatMap((c) => (c.t === 'v' ? [c.name] : c.t === 'x' ? (c.of ?? []) : []));

/** What the command prints is a number for sure. */
function printsNumber(text: string): boolean {
  let steps: Step[];
  try {
    steps = parseCommand(text, 'posix').items.filter((item): item is Step => item.kind === 'step');
  } catch (error) {
    if (error instanceof Unreadable) return false;
    throw error;
  }
  const piped = new Set(steps.flatMap((step) => step.from ?? []));
  const number = (step: Step): boolean => {
    const line = step.words.map(spoken).join(' ');
    return COUNTS.test(line) || (PASSES_ON.test(line) && step.from !== null && step.from.every(number));
  };
  return steps.length > 0 && steps.every((step) => piped.has(step) || number(step));
}

/** The part of the text from `from` to the bracket that closes the two before it. */
function sum(text: string, from: number): string {
  let deep = 2;
  for (let i = from; i < text.length; i++) {
    if (text[i] === '(') deep++;
    else if (text[i] === ')' && --deep === 0) return text.slice(from, i);
  }
  return text.slice(from);
}

const names = (text: string): string[] => [...(text.match(NAME) ?? []), ...(/\$\{?[\d@*]/.test(text) ? [GIVEN] : [])];

export class Numbers {
  /** Variables that are read as a sum or a name; true when that is for sure and not only in a file a tool loads. */
  readonly #read = new Map<string, boolean>();
  /** What each variable is made of; `''` stands for a text that could hold a command. */
  readonly #made = new Map<string, Set<string>>();

  /** Notes what a text of bash does with its variables. True when a command in it runs from an index as it stands. */
  add(source: string, steps: readonly Step[], functions: { has(name: string): boolean }, sure: boolean): boolean {
    const text = source.replace(/\\\n/g, '');
    const reads = (all: readonly string[]): void => {
      for (const name of all) this.#read.set(name, sure || this.#read.get(name) === true);
    };
    for (const m of text.matchAll(/\(\(/g)) reads(names(sum(text, m.index + 2)));
    for (const m of text.matchAll(/(?:\$\{[!#]?|(?<![\w$]))[A-Za-z_]\w*\[([^\]]*)\]/g)) reads(names(m[1] ?? ''));
    for (const m of text.matchAll(/\$\{\w+(?:\[[^\]]*\])?:(?![-=?+])([^}]*)\}/g)) reads(names(m[1] ?? ''));
    for (const m of text.matchAll(/\$\{!([A-Za-z_]\w*|\d+)(?!\w*(?:\[[@*]\]|[@*])\})/g)) reads(names(/^\d/.test(m[1] ?? '') ? '$1' : (m[1] ?? '')));
    let runs = false;
    /** A word that is the name of a variable, or a sum. */
    const judged = (word: Word, name: string): void => {
      if (RUNS_INSIDE.test(name) || word.some((c) => c.t === 's' && !printsNumber(c.text))) runs = true;
      reads(inside(word));
    };
    const summed = (word: Word): void => {
      judged(word, written(word));
      reads(names(written(word)));
    };
    for (const step of steps) {
      const words = [...step.words];
      for (const word of [...words, ...step.sets.map((set) => set.value)]) if (word.some((c) => c.t === 's' && c.sum === true && !printsNumber(c.text))) runs = true;
      for (const set of step.sets) this.#make(set.name, words.length > 1 && written(words[0] ?? []) === ':' ? words.slice(1) : [set.value]);
      while (/^(command|builtin)$/.test(written(words[0] ?? []))) words.shift();
      const first = written(words[0] ?? []);
      const rest = words.slice(1);
      if (first === '[[' && rest.some((word) => COMPARES.test(written(word)))) for (const word of rest) summed(word);
      if (/^(\[\[?|test)$/.test(first)) rest.forEach((word, i) => (written(rest[i - 1] ?? []) === '-v' ? judged(word, written(word)) : undefined));
      if (first === 'printf' && written(rest[0] ?? []) === '-v' && rest[1]) {
        judged(rest[1], written(rest[1]));
        this.#make(written(rest[1]), rest.slice(2));
      }
      if (TAKES_NAMES.test(first)) this.#named(first, rest, judged, summed, reads);
      this.#make(GIVEN, STARTS_TEXT.test(first) || functions.has(first) ? rest : rest.filter((word) => WHOLE.test(written(word))));
    }
    return runs;
  }

  /** The words of `let`, `read`, `declare` and the like. */
  #named(first: string, rest: readonly Word[], judged: (word: Word, name: string) => void, summed: (word: Word) => void, reads: (all: readonly string[]) => void): void {
    const integers = /^(declare|typeset|local|export|readonly)$/.test(first) && rest.some((word) => /^-\w*i/.test(written(word)));
    for (const word of rest) {
      const text = written(word);
      if (text.startsWith('-')) continue;
      const at = first === 'let' ? -1 : word.findIndex((c, i) => (c.t === 'c' && c.c.includes('=')) || (i > 0 && c.t === 'c' && c.c === '='));
      if (first === 'let' || integers) {
        summed(word);
        const target = /^\s*([A-Za-z_]\w*)/.exec(text)?.[1];
        if (integers && target !== undefined) reads([target]);
        continue;
      }
      const head = at === -1 ? word : word.slice(0, at + 1);
      judged(head, written(head).split('=')[0] ?? '');
      const name = /^([A-Za-z_]\w*)/.exec(text)?.[1];
      if (name === undefined) continue;
      if (/^(read|mapfile|readarray|getopts)$/.test(first)) this.#mark(name, '');
      else if (at !== -1) this.#make(name, [word.slice(at)]);
    }
    if (/^(read|mapfile|readarray|getopts)$/.test(first)) for (const name of ['REPLY', 'MAPFILE', 'OPTARG']) this.#mark(name, '');
  }

  #mark(name: string, of: string): void {
    const made = this.#made.get(name) ?? new Set<string>();
    this.#made.set(name, made.add(of));
  }

  /** The variable gets these words as its value. */
  #make(name: string, words: readonly Word[]): void {
    for (const word of words) {
      const text = written(word);
      if (COULD_HOLD.test(text) || word.some((c) => (c.t === 'c' && !c.q && /[*?]/.test(c.c)) || (c.t === 's' && c.sum !== true && !printsNumber(c.text)))) this.#mark(name, '');
      // The value of a name is read as a sum again.
      for (const from of [...inside(word), ...names(text)]) this.#mark(name, from);
    }
  }

  /** A text that could hold a command is read as a sum: for sure, only in a file a tool loads, or nowhere. */
  hides(): 'sure' | 'loaded' | 'no' {
    const holds = (name: string, seen: Set<string>): boolean => {
      if (name === '') return true;
      if (seen.has(name)) return false;
      seen.add(name);
      return [...(this.#made.get(name) ?? [])].some((from) => holds(from, seen));
    };
    const found = [...this.#read].filter(([name]) => holds(name, new Set()));
    return found.some(([, sure]) => sure) ? 'sure' : found.length > 0 ? 'loaded' : 'no';
  }
}
