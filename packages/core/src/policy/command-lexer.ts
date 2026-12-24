import { Unreadable } from './command-parse.js';

/**
 * Cuts Python and JavaScript into words for command-code.ts: names, numbers, texts with the code
 * inside them, and signs. Each bracket knows where it closes. One walk; what it cannot cut is Unreadable.
 */

export interface Token {
  /** A name, a text, a number, a sign, or a pattern of JavaScript. */
  readonly k: 'n' | 's' | 'd' | 'o' | 'r' | '';
  readonly t: string;
  /** First on its line. */
  readonly nl: boolean;
  /** How many brackets are open around it. */
  readonly depth: number;
  /** For a bracket, the other one. */
  close: number;
  /** For a text: what it says, and the words of the code in it. */
  readonly parts: (string | readonly [number, number])[];
  /** An escape in it is not followed. */
  broken: boolean;
  /** For a text: the word after it and the code in it. */
  end: number;
}

export const NONE: Token = { k: '', t: '', nl: true, depth: 0, close: -1, parts: [], broken: false, end: 0 };

export function balancedEnd(t: Token): number {
  if (t.close < 0) throw new Unreadable('a bracket');
  return t.close;
}

const NEST_MAX = 60;
const PAIRS: Readonly<Record<string, string>> = { '(': ')', '[': ']', '{': '}' };
const JS_SIGN = />>>=|\.\.\.|===|!==|\*\*=|<<=|>>=|&&=|\|\|=|\?\?=|=>|==|!=|<=|>=|&&|\|\||\?\?|\?\.(?!\d)|\+\+|--|\+=|-=|\*=|\/=|%=|&=|\|=|\^=|\*\*|[-+*/%&|^~!<>=?:;,.(){}[\]@#]/y;
const PY_SIGN = /\*\*=|\/\/=|>>=|<<=|\.\.\.|->|:=|==|!=|<=|>=|<<|>>|\*\*|\/\/|\+=|-=|\*=|\/=|%=|&=|\|=|\^=|@=|[-+*/%&|^~<>=:;,.(){}[\]@]/y;
const NUMBER = /0[xXoObB][\da-fA-F_]+n?|(?:\d[\d_]*(?:\.(?![._a-zA-Z])[\d_]*)?|\.\d[\d_]*)(?:[eE][-+]?\d+)?[njJlL]?/y;
const NAME = /[\p{L}\p{Nl}_$#][\p{L}\p{N}\p{M}\p{Pc}$\u200c\u200d]*/uy;
/** After these words a slash opens a pattern. */
const BEFORE_PATTERN = /^(return|typeof|case|in|do|else|void|delete|throw|new|instanceof|default)$/;

export function lexCode(source: string, py: boolean): Token[] {
  return new Lexer(source, py).run();
}

class Lexer {
  readonly #s: string;
  readonly #py: boolean;
  readonly #out: Token[] = [];
  readonly #open: { sign: string; at: number }[] = [];
  #i = 0;
  #nl = true;
  #nest = 0;
  /** The first word of the code in a text: nothing stands before it. */
  #first = 0;

  constructor(source: string, py: boolean) {
    this.#s = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    this.#py = py;
    // Letters that stand for others, and signs that end a comment unseen.
    if (py ? /^(?:[^\n]*\n)?[ \t\f]*#.*?coding[:=][ \t]*(?!utf-?8|latin-?1|ascii|iso-8859-1\b)[\w.-]/i.test(this.#s) : /[\u2028\u2029]/.test(this.#s)) throw new Unreadable('letters that are read in another way');
  }

  run(): Token[] {
    if (this.#s.startsWith('#!')) this.#line();
    this.#walk(0);
    if (this.#open.length > 0) throw new Unreadable('open bracket');
    return this.#out;
  }

  #push(k: Token['k'], t: string): Token {
    const token: Token = { k, t, nl: this.#nl, depth: this.#open.length, close: -1, parts: [], broken: false, end: 0 };
    this.#nl = false;
    this.#out.push(token);
    return token;
  }
  #line(): void {
    const end = this.#s.indexOf('\n', this.#i);
    this.#i = end === -1 ? this.#s.length : end;
  }
  #match(re: RegExp): string | null {
    re.lastIndex = this.#i;
    const m = re.exec(this.#s);
    return m?.[0] ?? null;
  }

  /** `base`: how many brackets were open where this piece of code began. A piece inside a text ends at its `}`, and in Python at a `:` or `!` too. */
  #walk(base: number): void {
    const s = this.#s;
    while (this.#i < s.length) {
      const c = s[this.#i] ?? '';
      if (base > 0 && this.#open.length === base && (c === '}' || (this.#py && (c === ':' || (c === '!' && s[this.#i + 1] !== '=') || (c === '=' && /^=\s*[}:!]/.test(s.slice(this.#i, this.#i + 20))))))) return;
      if (c === '\n') {
        if (!this.#py || this.#open.length === 0) this.#nl = true;
        this.#i++;
      } else if (/\s/.test(c)) this.#i++;
      else if (this.#py && c === '#') this.#line();
      else if (this.#py && c === '\\' && s[this.#i + 1] === '\n') this.#i += 2;
      else if (!this.#py && (s.startsWith('<!--', this.#i) || (this.#nl && s.startsWith('-->', this.#i)))) throw new Unreadable('a comment of old web pages');
      else if (!this.#py && c === '/' && s[this.#i + 1] === '/') this.#line();
      else if (!this.#py && c === '/' && s[this.#i + 1] === '*') {
        const end = s.indexOf('*/', this.#i + 2);
        if (end === -1) throw new Unreadable('open comment');
        this.#i = end + 2;
      } else if (c === '"' || c === "'" || (!this.#py && c === '`')) this.#text('');
      else if (/\d/.test(c) || (c === '.' && /\d/.test(s[this.#i + 1] ?? ''))) {
        const number = this.#match(NUMBER) ?? c;
        this.#push('d', number.replace(/_/g, ''));
        this.#i += number.length;
      } else if (!this.#py && c === '/' && !this.#divides()) this.#pattern();
      else this.#word(c);
    }
    if (base > 0) throw new Unreadable('open quote');
  }

  #word(c: string): void {
    const name = this.#match(NAME);
    if (name !== null) {
      if (this.#py && /^[rbuft]{1,2}$/i.test(name) && /['"]/.test(this.#s[this.#i + name.length] ?? '')) {
        this.#i += name.length;
        return this.#text(name.toLowerCase());
      }
      if (this.#py && /[$#]/.test(name)) throw new Unreadable('a sign');
      // Python reads wide letters as plain ones.
      this.#push('n', this.#py ? name.normalize('NFKC') : name);
      this.#i += name.length;
      return;
    }
    const sign = this.#match(this.#py ? PY_SIGN : JS_SIGN);
    if (sign === null) {
      // The text of a page in JSX.
      if (this.#py || c <= '\x7f') throw new Unreadable('a stray sign');
      this.#i++;
      return;
    }
    this.#i += sign.length;
    if (sign in PAIRS) {
      this.#push('o', sign);
      this.#open.push({ sign, at: this.#out.length - 1 });
      return;
    }
    if (/^[)\]}]$/.test(sign)) {
      const from = this.#open.pop();
      if (from === undefined || PAIRS[from.sign] !== sign) throw new Unreadable('brackets do not match');
      const token = this.#push('o', sign);
      token.close = from.at;
      const opened = this.#out[from.at];
      if (opened) opened.close = this.#out.length - 1;
      return;
    }
    this.#push('o', sign);
  }

  /** The slash here divides; else it opens a pattern. */
  #divides(): boolean {
    const before = this.#out.at(-1);
    if (!before || this.#out.length === this.#first) return false;
    if (before.k === 'n') {
      if (/^\??\.$/.test(this.#out.at(-2)?.t ?? '')) return true;
      // Words of the language in one place and names in another.
      if (/^(of|await|yield)$/.test(before.t)) throw new Unreadable('a pattern or a division');
      return !BEFORE_PATTERN.test(before.t);
    }
    if (before.k !== 'o') return true;
    if (before.t === ')') {
      // `if (x) /a/.test(y)`.
      const word = this.#out[before.close - 1];
      return !(word?.k === 'n' && /^(if|while|for|with)$/.test(word.t));
    }
    if (before.t === ']' || before.t === '++' || before.t === '--') return true;
    if (before.t === '}') {
      // The end of a block or of an object: a quote behind it would hide the rest either way.
      const rest = /^\/[^\n]{0,2000}/.exec(this.#s.slice(this.#i, this.#i + 2_000))?.[0] ?? '';
      if (rest.indexOf('/', 1) !== -1 && /['"`*[]|\/\//.test(rest)) throw new Unreadable('a pattern or a division');
      return true;
    }
    // `</div>`.
    return before.t === '<';
  }

  #pattern(): void {
    const s = this.#s;
    let set = false;
    let i = this.#i + 1;
    for (; ; i++) {
      const c = s[i];
      if (c === undefined || c === '\n') throw new Unreadable('an open pattern');
      if (c === '\\') i++;
      else if (c === '[') set = true;
      else if (c === ']') set = false;
      else if (c === '/' && !set) break;
    }
    i++;
    while (/[a-z]/.test(s[i] ?? '')) i++;
    this.#push('r', '');
    this.#i = i;
  }

  #text(prefix: string): void {
    const s = this.#s;
    const c = s[this.#i] ?? '';
    const q = this.#py && s.startsWith(c.repeat(3), this.#i) ? c.repeat(3) : c;
    const raw = prefix.includes('r');
    const fills = /[ft]/.test(prefix) || c === '`';
    const token = this.#push('s', '');
    this.#i += q.length;
    this.#inside(token, q, raw, fills);
    this.#i += q.length;
    token.end = this.#out.length;
    if (token.parts.length === 0) token.parts.push('');
  }

  /** What stands between the quotes, or in the shape behind the `:` of a filled in value. */
  #inside(token: Token, q: string, raw: boolean, fills: boolean): void {
    const s = this.#s;
    if (++this.#nest > NEST_MAX) throw new Unreadable('texts inside texts');
    let text: string[] = [];
    const put = (): void => {
      if (text.length > 0) token.parts.push(text.join(''));
      text = [];
    };
    while (!s.startsWith(q, this.#i)) {
      const d = s[this.#i];
      if (d === undefined || (d === '\n' && q.length === 1 && q !== '`' && q !== '}')) throw new Unreadable('open quote');
      if (d === '\\' && this.#py && fills && s[this.#i + 1] === '{') {
        // Python keeps the stroke, and the bracket still opens a piece of code.
        text.push(d);
        this.#i++;
      } else if (d === '\\') {
        const e = unescape(s.slice(this.#i, this.#i + 12));
        if (raw) text.push(s.slice(this.#i, this.#i + 2));
        else if (e) text.push(e.text);
        else token.broken = true;
        this.#i += raw ? 2 : (e?.length ?? 2);
      } else if (fills && (this.#py ? d === '{' && s[this.#i + 1] !== '{' : d === '$' && s[this.#i + 1] === '{')) {
        put();
        this.#i += this.#py ? 1 : 2;
        token.parts.push(this.#code(token));
      } else {
        text.push(d);
        this.#i += fills && this.#py && /[{}]/.test(d) && s[this.#i + 1] === d ? 2 : 1;
      }
    }
    put();
    this.#nest--;
  }

  /** One piece of code in a text, up to and with its `}`. */
  #code(token: Token): readonly [number, number] {
    const s = this.#s;
    this.#open.push({ sign: '', at: -1 });
    const from = this.#out.length;
    this.#first = from;
    const nl = this.#nl;
    this.#walk(this.#open.length);
    this.#nl = nl;
    const to = this.#out.length;
    if (this.#py) {
      // `{x=}`, `{x!r}`, `{x:>10}`: the text is another than the value.
      const shape = /^=?\s*(?:![rsa])?\s*/.exec(s.slice(this.#i, this.#i + 40))?.[0] ?? '';
      if (shape.trim() !== '') token.broken = true;
      this.#i += shape.length;
      if (s[this.#i] === ':') {
        token.broken = true;
        this.#i++;
        this.#inside({ ...NONE, parts: [] }, '}', true, true);
      }
    }
    if (s[this.#i] !== '}') throw new Unreadable('open bracket');
    this.#i++;
    this.#open.pop();
    return [from, to];
  }
}

/** One escape at the start of `s`; null when it is not followed. */
export function unescape(s: string): { text: string; length: number } | null {
  const code = /^\\(?:x([0-9a-fA-F]{2})|u([0-9a-fA-F]{4})|u\{([0-9a-fA-F]{1,6})\}|U([0-9a-fA-F]{8})|([0-7]{1,3}))/.exec(s);
  if (code) {
    const n = code[5] !== undefined ? parseInt(code[5], 8) : parseInt(code[1] ?? code[2] ?? code[3] ?? code[4] ?? '', 16);
    return n > 0 && n <= 0x10ffff ? { text: String.fromCodePoint(n), length: code[0].length } : null;
  }
  const e = s[1] ?? '';
  if (e === 'N' || e === 'x' || e === 'u' || e === 'U' || e === '') return null;
  const simple: Record<string, string> = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', a: '\x07', '\n': '' };
  return { text: simple[e] ?? (/[\\'"`/$]/.test(e) ? e : `\\${e}`), length: 2 };
}
