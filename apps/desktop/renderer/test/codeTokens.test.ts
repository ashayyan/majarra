import { describe, expect, it } from 'vitest';
import { tokenize, type CodeKind } from '../src/messages/codeTokens';

const joined = (code: string, lang: string) =>
  tokenize(code, lang)
    .map((line) => line.map((token) => token.text).join(''))
    .join('\n');
/** The words of one kind, in order. */
const words = (code: string, lang: string, kind: CodeKind) =>
  tokenize(code, lang)
    .flat()
    .filter((token) => token.kind === kind)
    .map((token) => token.text);

const FIXTURES: Record<string, string> = {
  ts: "import { a } from 'b';\n// a note\nexport const n: number = 0x1f; /* two\nlines */\nconst s = `x ${n}\n y`;\nfoo(\"q\\\"r\", 1.5e3);",
  js: "function f() { return 'it' }\nlet open = 'never closed\nnext()",
  json: '{\n  "name": "Majarra",\n  "n": -1.5,\n  "ok": true, "none": null\n}',
  python: "@cache\ndef add(a, b=2):\n    \"\"\"Two\n    lines\"\"\"\n    return f'{a}' + str(b)  # sum",
  bash: 'if [ -f "$HOME/a" ]; then\n  echo ${USER} # hi\nfi\ncurl https://a.b/#x',
  powershell: "<# a\nb #>\nGet-ChildItem -Path $env:TEMP | ForEach-Object { Write-Host 'x' } # end",
  html: '<!-- a -->\n<a href="https://x.y" class=\'k\' hidden>Tom & "Jerry"</a>\n<br/>',
  css: '@media (max-width: 760px) {\n  .a:hover { color: #ff0000; margin: 1.5rem; } /* x */\n}',
  sql: "SELECT id, 'it''s' FROM chats -- all\nWHERE n > 10 and title is not null;",
  yaml: 'name: build # first\non:\n  - push\nsteps: 3\nurl: http://a.b/#c\nok: true',
  go: 'package main\nfunc main() { fmt.Println(`raw\nline`, "x", \'a\') }',
  rust: "fn main<'a>(x: &'a str) -> u32 { let c = 'z'; println!(\"{}\", x); 1_000 }",
  java: 'public class A { @Override int f() { return 0; } }',
  c: '#include <stdio.h>\nint main(void) { return 0; }',
  'c++': 'std::vector<int> v; // x\nauto n = nullptr;',
  'c#': 'var s = $"a{1}"; await Task.Delay(5);',
  php: "<?php\n$name = 'a'; # x\necho strtoupper($name);",
  diff: 'diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1 +1 @@\n-old\n+new\n same',
};

describe('code in colour', () => {
  it.each(Object.entries(FIXTURES))('%s keeps every character', (lang, code) => {
    expect(joined(code, lang)).toBe(code);
    expect(tokenize(code, lang).flat().some((token) => token.kind !== 'plain')).toBe(true);
  });

  it('knows a language by its other names, in any case', () => {
    for (const [one, other] of [['ts', 'TypeScript'], ['ts', 'tsx'], ['python', 'py'], ['bash', 'sh'], ['powershell', 'ps1'], ['yaml', 'yml'], ['c++', 'cpp'], ['c#', 'csharp'], ['diff', 'patch'], ['html', 'xml'], ['rust', 'rs']] as const)
      expect(tokenize(FIXTURES[one] ?? '', other), other).toEqual(tokenize(FIXTURES[one] ?? '', one));
  });

  it('leaves a language it does not know plain', () => {
    expect(tokenize("if 'a' // b\n1", 'klingon')).toEqual([[{ text: "if 'a' // b", kind: 'plain' }], [{ text: '1', kind: 'plain' }]]);
    expect(tokenize('const a = 1', '')).toEqual([[{ text: 'const a = 1', kind: 'plain' }]]);
    expect(tokenize('x', 'constructor')).toEqual([[{ text: 'x', kind: 'plain' }]]);
  });

  it('tells words, strings, numbers, notes and names apart', () => {
    const ts = FIXTURES.ts ?? '';
    expect(words(ts, 'ts', 'keyword')).toEqual(expect.arrayContaining(['import', 'from', 'export', 'const']));
    expect(words(ts, 'ts', 'comment')).toEqual(['// a note', '/* two', 'lines */']);
    expect(words(ts, 'ts', 'number')).toEqual(['0x1f', '1.5e3']);
    expect(words(ts, 'ts', 'name')).toEqual(['foo']);
    expect(words(ts, 'ts', 'string')).toEqual(["'b'", '`x ${n}', ' y`', '"q\\"r"']);
  });

  it('a string left open ends with its line', () => {
    expect(words(FIXTURES.js ?? '', 'js', 'name')).toContain('next');
  });

  it('the names of a JSON object differ from its values', () => {
    expect(words(FIXTURES.json ?? '', 'json', 'name')).toEqual(['"name"', '"n"', '"ok"', '"none"']);
    expect(words(FIXTURES.json ?? '', 'json', 'string')).toEqual(['"Majarra"']);
    expect(words(FIXTURES.json ?? '', 'json', 'number')).toEqual(['-1.5']);
    expect(words(FIXTURES.json ?? '', 'json', 'keyword')).toEqual(['true', 'null']);
  });

  it('a # inside an address is no note', () => {
    expect(words(FIXTURES.bash ?? '', 'bash', 'comment')).toEqual(['# hi']);
    expect(words(FIXTURES.yaml ?? '', 'yaml', 'comment')).toEqual(['# first']);
  });

  it('SQL and PowerShell words count in any case', () => {
    expect(words(FIXTURES.sql ?? '', 'sql', 'keyword')).toEqual(expect.arrayContaining(['SELECT', 'and', 'null']));
    expect(words(FIXTURES.powershell ?? '', 'powershell', 'name')).toEqual(expect.arrayContaining(['Get-ChildItem', '$env:TEMP', 'Write-Host']));
  });

  it('a lifetime in Rust is no string', () => {
    expect(words(FIXTURES.rust ?? '', 'rust', 'string')).toEqual(["'z'", '"{}"']);
  });

  it('a diff shows what was added and removed, and its heads as neither', () => {
    expect(words(FIXTURES.diff ?? '', 'diff', 'add')).toEqual(['+new']);
    expect(words(FIXTURES.diff ?? '', 'diff', 'remove')).toEqual(['-old']);
  });

  it('is quick on long text of any kind and keeps every character', () => {
    const signs = ' \n\t"\'`/*#-<>=:;$@{}()\\abcXYZ019._!';
    let seed = 7;
    const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648);
    let text = '';
    while (text.length < 200_000) text += signs[next() % signs.length];
    for (const lang of Object.keys(FIXTURES)) {
      tokenize(text.slice(0, 20_000), lang);
      let best = Infinity;
      for (let run = 0; run < 3; run++) {
        const from = performance.now();
        tokenize(text, lang);
        best = Math.min(best, performance.now() - from);
      }
      expect(best, lang).toBeLessThan(50);
      expect(joined(text, lang)).toBe(text);
    }
  });

  it('is quick on text made to be slow', () => {
    for (const lang of Object.keys(FIXTURES))
      for (const text of ['"'.repeat(100_000), '\\'.repeat(100_000), '/*'.repeat(50_000), ' '.repeat(100_000), 'a'.repeat(100_000), '<a '.repeat(30_000), '1'.repeat(100_000), 'a-'.repeat(50_000), '- '.repeat(50_000)]) {
        const from = performance.now();
        expect(joined(text, lang)).toBe(text);
        expect(performance.now() - from, `${lang} ${text.slice(0, 4)}`).toBeLessThan(500);
      }
  });
});
