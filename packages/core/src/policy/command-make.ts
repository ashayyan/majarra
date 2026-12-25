import { HOLE, Unreadable } from './command-parse.js';

/**
 * The commands `make` would run for some targets (God mode, command-judge.ts). Follows plain
 * variables, rules and pattern rules; anything that builds a makefile while it runs is Unreadable.
 */

interface MakeRule {
  readonly targets: readonly string[];
  readonly needs: readonly string[];
  readonly lines: string[];
}

const BUILT_IN: Readonly<Record<string, string>> = { CC: 'cc', CXX: 'c++', AR: 'ar', RM: 'rm -f', MAKE: 'make', CURDIR: '.', CFLAGS: '', CXXFLAGS: '', CPPFLAGS: '', LDFLAGS: '', LDLIBS: '', MAKEFLAGS: '' };
const DEPTH_MAX = 20;
const TEXT_MAX = 100_000;

/** `given` are the variables on the command line, `taken` the names the command sets around it. */
export function makeCommands(source: string, targets: readonly string[], given: ReadonlyMap<string, string>, taken: ReadonlySet<string>): string[] {
  const text = source.replace(/\r\n?/g, '\n').replace(/\\\n[ \t]*/g, ' ');
  if (/^\s*-?s?include\b|^\s*define\b|^\s*\.ONESHELL\b|!=|\$[({](eval|call|foreach|file|guile|load)\b/m.test(text)) throw new Unreadable('a makefile that writes itself');
  const values = new Map<string, string | null>();
  const rules: MakeRule[] = [];
  let rule: MakeRule | null = null;
  for (const line of text.split('\n')) {
    if (line.startsWith('\t')) {
      if (rule && line.trim() !== '') rule.lines.push(line.trim());
      continue;
    }
    const plain = line.replace(/(^|\s)#.*$/, '').trim();
    if (plain === '' || /^(ifeq|ifneq|ifdef|ifndef|else|endif|unexport|vpath)\b/.test(plain) || /^\$[({](info|warning|error)\b/.test(plain)) continue;
    const set = /^(?:export\s+|override\s+)*([\w.-]+)\s*(:{0,3}=|\+=|\?=)\s*(.*)$/.exec(plain);
    if (set) {
      const name = set[1] ?? '';
      if (/^\.?SHELL(FLAGS)?$/.test(name) && !/^((\/usr)?\/bin\/)?(ba)?sh$/.test(set[3] ?? '')) throw new Unreadable('another shell');
      // Set twice, or in a branch: which one counts is not followed.
      values.set(name, values.has(name) || set[2] === '+=' ? null : (set[3] ?? ''));
      rule = null;
      continue;
    }
    if (/^export\b/.test(plain)) continue;
    const head = /^([^:]+)::?(?!=)([^;]*)(?:;(.*))?$/.exec(plain);
    if (!head) throw new Unreadable('a makefile line');
    const own = /^\s*(?:export\s+|override\s+)*([\w.-]+)\s*[:+?]?=/.exec(head[2] ?? '');
    if (own) {
      // A variable of one target.
      values.set(own[1] ?? '', null);
      continue;
    }
    rule = { targets: names(expand(head[1] ?? '')), needs: names(expand((head[2] ?? '').replace('|', ' '))), lines: head[3] !== undefined && head[3].trim() !== '' ? [head[3].trim()] : [] };
    rules.push(rule);
  }

  const out: string[] = [];
  // `$(shell …)` runs while the file is read, asked for or not.
  for (const m of text.matchAll(/\$([({])shell\s/g)) out.push(expand(text.slice(m.index + m[0].length, closing(text, m.index + 2))));
  const done = new Set<string>();
  const first = rules.find((r) => r.targets.some((t) => !t.startsWith('.') && !t.includes('%')))?.targets[0];
  const goal = values.get('.DEFAULT_GOAL') ?? first;
  const want = (target: string): void => {
    if (done.has(target)) return;
    done.add(target);
    let named = rules.filter((r) => r.targets.includes(target));
    // Made by a pattern: which one is not followed, so all of them count.
    if (named.every((r) => r.lines.length === 0)) named = [...named, ...rules.filter((r) => r.targets.some((t) => t.includes('%') || /^\.[a-z0-9]+(\.[a-z0-9]+)?$/.test(t)))];
    for (const r of named) {
      r.needs.forEach(want);
      const stem = stemOf(r.targets, target);
      const needs = stem === null ? r.needs : r.needs.map((need) => need.replace('%', stem));
      // `.c.o:` makes x.o from x.c.
      const suffix = /^(\.[a-z0-9]+)\.[a-z0-9]+$/.exec(r.targets[0] ?? '')?.[1];
      const first = suffix === undefined ? needs[0] : `${target.replace(/\.\w+$/, '')}${suffix}`;
      const own = { '@': target, '<': first ?? '', '^': needs.join(' '), '+': needs.join(' '), '?': needs.join(' '), ...(stem !== null && { '*': stem }) };
      for (const line of r.lines) out.push(expand(line.replace(/^[@\-+\s]+/, ''), own));
    }
  };
  for (const target of targets.length > 0 ? targets : goal === undefined ? [] : [goal]) want(target);
  if (out.length === 0) throw new Unreadable('no such target');
  return out;

  function names(s: string): string[] {
    return s.split(/\s+/).filter((n) => n !== '');
  }

  /** What `$@`, `$<`, `$^`, `$+`, `$?` and `$*` stand for in a rule. */
  function expand(s: string, own: Readonly<Record<string, string>> = {}, depth = 0): string {
    if (depth > DEPTH_MAX || s.length > TEXT_MAX) throw new Unreadable('a makefile that is too deep');
    let result = '';
    for (let i = 0; i < s.length; i++) {
      if (s[i] !== '$') {
        result += s[i] ?? '';
        continue;
      }
      const next = s[i + 1] ?? '';
      if (next === '(' || next === '{') {
        const end = closing(s, i + 2);
        result += valueOf(s.slice(i + 2, end), own, depth);
        i = end;
      } else {
        result += next === '$' ? '$' : /[@<^*+?%|]/.test(next) ? (own[next] ?? HOLE) : valueOf(next, own, depth);
        i++;
      }
    }
    return result;
  }

  function valueOf(name: string, own: Readonly<Record<string, string>>, depth: number): string {
    const known = given.get(name);
    if (known !== undefined) return known;
    if (taken.has(name)) throw new Unreadable('a variable from outside');
    if (!/^[\w.-]+$/.test(name)) return HOLE;
    const value = values.get(name);
    if (value === null) return HOLE;
    // make takes every variable around it as its own. The shell that runs the line knows these few; of another only the run says what it is.
    return value === undefined ? (BUILT_IN[name] ?? (/^(HOME|PWD|USER|LOGNAME|TMPDIR)$/.test(name) ? `\${${name}}` : HOLE)) : expand(value, own, depth + 1);
  }
}

/** What `%` stands for when one of these patterns makes the target. */
function stemOf(patterns: readonly string[], target: string): string | null {
  for (const pattern of patterns) {
    const [head = '', tail] = pattern.split('%');
    if (tail !== undefined && target.length >= head.length + tail.length && target.startsWith(head) && target.endsWith(tail)) return target.slice(head.length, target.length - tail.length);
  }
  return null;
}

/** The place of the bracket that closes the one before `from`. */
function closing(s: string, from: number): number {
  let depth = 1;
  for (let i = from; i < s.length; i++) {
    if (s[i] === '(' || s[i] === '{') depth++;
    else if ((s[i] === ')' || s[i] === '}') && --depth === 0) return i;
  }
  throw new Unreadable('open bracket');
}
