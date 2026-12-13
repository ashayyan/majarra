import { describe, expect, it } from 'vitest';
import { keepLine, trimCommandOutput } from '../../src/coding/output-trim.js';

const lines = (n: number, make: (i: number) => string): string => Array.from({ length: n }, (_, i) => make(i)).join('\n');
const errorLines = (text: string): string[] => text.split('\n').filter(keepLine);

const PASSING_VITEST = [
  ' RUN  v3.2.4 C:/repo/packages/core',
  lines(120, (i) => ` ✓ test/module-${String(i)}.test.ts > does thing ${String(i)} correctly 3ms`),
  '',
  ' Test Files  120 passed (120)',
  '      Tests  120 passed (120)',
  '   Duration  4.21s',
].join('\n');

const FAILING_VITEST = [
  ' RUN  v3.2.4 C:/repo/packages/core',
  lines(80, (i) => ` ✓ test/module-${String(i)}.test.ts > does thing ${String(i)} 2ms`),
  ' × test/parser.test.ts > parses a quoted value 5ms',
  '   → expected \'"a"\' to be \'a\'',
  ' ❯ test/parser.test.ts:41:23',
  '     39|   it(\'parses a quoted value\', () => {',
  '     40|     const v = parse(\'"a"\');',
  '     41|     expect(v).toBe(\'a\');',
  '       |                       ^',
  ' FAIL  test/parser.test.ts > parses a quoted value',
  'AssertionError: expected \'"a"\' to be \'a\' // Object.is equality',
  '- Expected',
  '+ Received',
  ' Test Files  1 failed | 80 passed (81)',
  '      Tests  1 failed | 80 passed (81)',
  'Error: Process completed with exit code 1.',
].join('\n');

describe('trimCommandOutput (P9-B3)', () => {
  it('trims a passing test run hard and keeps its summary', () => {
    const out = trimCommandOutput({ command: 'pnpm exec vitest run', stdout: PASSING_VITEST, stderr: '' });
    expect(out.trimmed).toBe(true);
    expect(out.stdout.length).toBeLessThan(PASSING_VITEST.length / 5);
    expect(out.stdout).toContain('Tests  120 passed (120)');
    expect(out.stdout).toContain('[Majarra left out 120 lines of passing tests or progress; error lines kept]');
    expect(out.savedChars).toBe(PASSING_VITEST.length - out.stdout.length);
  });

  it('keeps every error line of a failing test run, and its exit code', () => {
    const out = trimCommandOutput({ command: 'npm test', stdout: FAILING_VITEST, stderr: '' });
    expect(out.trimmed).toBe(true);
    for (const line of errorLines(FAILING_VITEST)) expect(out.stdout.split('\n')).toContain(line);
    expect(out.stdout).toContain('Error: Process completed with exit code 1.');
    expect(out.stdout).toContain(' × test/parser.test.ts > parses a quoted value 5ms');
    expect(out.stdout).toContain('AssertionError');
    expect(out.stdout).not.toContain('module-3.test.ts');
  });

  it('keeps a pytest failure and drops the passing PASSED lines', () => {
    const stdout = [
      lines(60, (i) => `tests/test_api.py::test_case_${String(i)} PASSED                       [ ${String(i)}%]`),
      'tests/test_api.py::test_login FAILED                              [ 99%]',
      '=================================== FAILURES ===================================',
      'E       assert 401 == 200',
      'E        +  where 401 = <Response [401]>.status_code',
      '=========================== short test summary info ============================',
      'FAILED tests/test_api.py::test_login - assert 401 == 200',
      '========================= 1 failed, 60 passed in 2.31s =========================',
    ].join('\n');
    const out = trimCommandOutput({ command: 'python -m pytest -v', stdout, stderr: '' });
    expect(out.trimmed).toBe(true);
    for (const line of errorLines(stdout)) expect(out.stdout.split('\n')).toContain(line);
    expect(out.stdout).toContain('E       assert 401 == 200');
    expect(out.stdout).not.toContain('test_case_7 PASSED');
  });

  it('drops package-install progress and keeps warnings and the result', () => {
    const stdout = [
      lines(80, (i) => `Progress: resolved ${String(i * 10)}, reused ${String(i * 9)}, downloaded ${String(i)}, added ${String(i)}`),
      lines(30, (i) => `Downloading https://registry.npmjs.org/pkg-${String(i)}/-/pkg-${String(i)}-1.0.0.tgz`),
      ' WARN  deprecated inflight@1.0.6: This module is not supported',
      'dependencies:',
      '+ react 19.1.0',
      'Done in 3.2s',
    ].join('\n');
    const out = trimCommandOutput({ command: 'pnpm install --frozen-lockfile', stdout, stderr: '' });
    expect(out.trimmed).toBe(true);
    expect(out.stdout).toContain(' WARN  deprecated inflight@1.0.6: This module is not supported');
    expect(out.stdout).toContain('+ react 19.1.0');
    expect(out.stdout).toContain('Done in 3.2s');
    expect(out.stdout).not.toContain('Progress:');
    expect(out.stdout).not.toContain('Downloading');
  });

  it('removes colour codes and carriage-return progress, and folds repeated lines', () => {
    const bar = Array.from({ length: 50 }, (_, i) => `\r[${'#'.repeat(i)}${' '.repeat(50 - i)}] ${String(i * 2)}%`).join('');
    const stdout = [
      `\u001b[32mBuilding project\u001b[0m`,
      `${bar}\r[${'#'.repeat(50)}] 100%`,
      lines(40, () => 'waiting for the server to answer...'),
      '\u001b[31mError: build failed in src/app.ts\u001b[0m',
    ].join('\n');
    const out = trimCommandOutput({ command: 'node build.js', stdout, stderr: '' });
    expect(out.trimmed).toBe(true);
    expect(out.stdout).not.toContain('\u001b');
    expect(out.stdout).toContain('Building project');
    expect(out.stdout).toContain(`[${'#'.repeat(50)}] 100%`);
    expect(out.stdout).not.toContain('] 2%');
    expect(out.stdout).toContain('waiting for the server to answer...\n[the line above repeated 39 more times]');
    expect(out.stdout).toContain('Error: build failed in src/app.ts');
  });

  it('keeps the head, the tail and every error line of a long log', () => {
    const stdout = lines(1_000, (i) => (i % 97 === 0 && i > 50 ? `line ${String(i)}: ERROR disk quota exceeded` : `line ${String(i)}: request served in ${String(i % 17)} ms`));
    const out = trimCommandOutput({ command: 'cat server.log', stdout, stderr: '' });
    expect(out.trimmed).toBe(true);
    const kept = out.stdout.split('\n');
    expect(kept).toContain('line 0: request served in 0 ms');
    expect(kept).toContain('line 39: request served in 5 ms');
    expect(kept).toContain('line 999: request served in 13 ms');
    expect(kept).not.toContain('line 500: request served in 7 ms');
    for (const line of errorLines(stdout)) expect(kept).toContain(line);
    expect(out.stdout).toMatch(/\[Majarra trimmed \d+ lines here; error lines kept\]/);
    expect(kept.length).toBeLessThan(150);
  });

  it('trims stderr too and keeps its error lines', () => {
    const stderr = [lines(300, (i) => `debug: step ${String(i)} ok`), 'fatal: not a git repository (or any of the parent directories): .git'].join('\n');
    const out = trimCommandOutput({ command: 'git status', stdout: 'x', stderr });
    expect(out.trimmed).toBe(true);
    expect(out.stdout).toBe('x');
    expect(out.stderr).toContain('fatal: not a git repository (or any of the parent directories): .git');
  });

  it('leaves small output alone', () => {
    const stdout = lines(10, (i) => ` ✓ test ${String(i)}`);
    expect(trimCommandOutput({ command: 'vitest run', stdout, stderr: 'warn' })).toEqual({ stdout, stderr: 'warn', trimmed: false, savedChars: 0 });
  });

  it('leaves output alone when trimming would save under 10 %', () => {
    const stdout = lines(150, (i) => `src/file-${String(i)}.ts: ${'x'.repeat(20)}`);
    const out = trimCommandOutput({ command: 'ls -R', stdout, stderr: '' });
    expect(out).toEqual({ stdout, stderr: '', trimmed: false, savedChars: 0 });
  });

  it('never folds or drops error lines, even repeated ones', () => {
    const stdout = [lines(250, (i) => `info ${String(i)}`), lines(5, () => 'Error: connection refused')].join('\n');
    const out = trimCommandOutput({ command: 'node client.js', stdout, stderr: '' });
    expect(out.stdout.split('\n').filter((l) => l === 'Error: connection refused')).toHaveLength(5);
  });
});

describe('which commands count as a test run or an install (P9-B3)', () => {
  const passed = lines(150, (i) => `tests/test_api.py::test_case_${String(i)} PASSED`);

  it('keeps every match when a command only names a runner, as grep does', () => {
    const out = trimCommandOutput({ command: 'grep PASSED pytest.log', stdout: passed, stderr: '' });
    expect(out.stdout).toContain('test_case_7 PASSED');
    expect(out.stdout).toContain('test_case_120 PASSED');
  });

  it('still finds the runner after cd, env settings, pnpm exec, npx, python -m and before a pipe', () => {
    for (const command of [
      'cd pkg && pnpm exec vitest run',
      'CI=1 npx jest --ci',
      'python -m pytest -v | tail -200',
      'uv run pytest',
      '.venv/bin/pytest -v',
      '.venv\\Scripts\\pytest.exe -q',
      'pnpm test; echo "exit=$?"',
    ]) {
      const out = trimCommandOutput({ command, stdout: passed, stderr: '' });
      expect(out.stdout, command).not.toContain('test_case_7 PASSED');
    }
  });

  it('drops install progress only for an install command', () => {
    const progress = lines(150, (i) => `Downloading https://registry.npmjs.org/pkg-${String(i)}.tgz`);
    for (const command of ['python -m pip install -r req.txt', 'uv pip install -r req.txt']) {
      expect(trimCommandOutput({ command, stdout: progress, stderr: '' }).stdout, command).not.toContain('pkg-7.tgz');
    }
    expect(trimCommandOutput({ command: 'cat pnpm-install.log', stdout: progress, stderr: '' }).stdout).toContain('pkg-7.tgz');
  });
});

describe('linker diagnostics (P9-B3)', () => {
  it('keeps undefined-reference and unresolved-external lines in the cut middle of a long build log', () => {
    const stdout = [
      lines(150, (i) => `cc -c src/file${String(i)}.c -o build/file${String(i)}.o`),
      "/usr/bin/ld: build/main.o: in function `main':",
      "main.c:(.text+0x1a): undefined reference to `parse_config'",
      'app.obj : LNK2019: unresolved external symbol parse_config referenced in function main',
      lines(150, (i) => `cc -c src/more${String(i)}.c -o build/more${String(i)}.o`),
    ].join('\n');
    const out = trimCommandOutput({ command: 'make', stdout, stderr: '' });
    expect(out.trimmed).toBe(true);
    expect(out.stdout).toContain("main.c:(.text+0x1a): undefined reference to `parse_config'");
    expect(out.stdout).toContain('app.obj : LNK2019: unresolved external symbol parse_config referenced in function main');
  });
});

describe('progress written over a warning (P9-B3)', () => {
  it('keeps a warning or error that a carriage-return progress update covered', () => {
    const stdout = [
      lines(150, (i) => `step ${String(i)} done`),
      'WARN  peer dependency react@18 not met\r[####      ] 40%\r[##########] 100%',
      'Error: checksum mismatch for pkg-3\rRetrying 1/3\rRetrying 2/3',
      lines(150, (i) => `more ${String(i)} done`),
    ].join('\n');
    const out = trimCommandOutput({ command: 'node fetch.js', stdout, stderr: '' });
    expect(out.trimmed).toBe(true);
    const kept = out.stdout.split('\n');
    expect(kept).toContain('WARN  peer dependency react@18 not met');
    expect(kept).toContain('Error: checksum mismatch for pkg-3');
    expect(out.stdout).not.toContain('40%');
    expect(out.stdout).not.toContain('Retrying 1/3');
  });
});
