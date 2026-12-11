/**
 * P11-B1 named checks: a goal step proven by the workspace's own test or build script.
 */
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { EvidenceChecker } from '../../src/jobs/evidence.js';
import { itemPrompt, planPrompt } from '../../src/jobs/job-protocol.js';
import { SCRIPT_CHECKS, createScriptChecks, partShown, runScriptCheck, scriptCannotFail, scriptEnv, scriptHidesFailure } from '../../src/jobs/script-checks.js';

const workspace = (scripts?: Record<string, string>): string => {
  const dir = mkdtempSync(path.join(tmpdir(), 'majarra-checks-'));
  if (scripts) writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'w', scripts }));
  return dir;
};

// `node -e` with double quotes runs the same under sh and cmd.exe.
const node = (code: string): string => `node -e "${code}"`;

/** The person said yes to every script (the runner's job; see job-runner.test.ts). */
const yes = { approved: () => true };

describe('script checks (P11-B1)', () => {
  it('registers tests, build, lint and typecheck, and the checker offers them to the plan', () => {
    const checks = createScriptChecks({ cwd: workspace() });
    expect(Object.keys(checks).sort()).toEqual(['build', 'lint', 'tests', 'typecheck']);
    expect(SCRIPT_CHECKS.tests).toBe('test');
    expect(new EvidenceChecker({ workspaceDirs: [], checks }).checkNames()).toEqual(['build', 'lint', 'tests', 'typecheck']);
  });

  it('fails without package.json, with broken JSON, or without the script', async () => {
    expect(await runScriptCheck('test', { cwd: workspace() })).toEqual({ ok: false, detail: 'the workspace has no package.json' });
    const broken = workspace();
    writeFileSync(path.join(broken, 'package.json'), '{nope');
    expect((await runScriptCheck('test', { cwd: broken })).detail).toBe('package.json is not valid JSON');
    expect(await runScriptCheck('build', { cwd: workspace({ test: node('0') }) })).toEqual({
      ok: false,
      detail: 'package.json has no "build" script',
    });
  });

  it('refuses a script that cannot fail', async () => {
    for (const s of ['true', 'exit 0', ':', 'echo "no tests"', 'rem nothing', '']) {
      expect(scriptCannotFail(s), s).toBe(true);
    }
    for (const s of ['vitest run', 'echo building && tsc -p .', 'npm run lint && jest', 'node -e "process.exit(1)"', 'exit 1']) {
      expect(scriptCannotFail(s), s).toBe(false);
    }
    const result = await runScriptCheck('test', { cwd: workspace({ test: 'echo "no tests yet"' }) });
    expect(result.ok).toBe(false);
    expect(result.detail).toContain('cannot fail, so it proves nothing');
  });

  it('refuses a script whose last command can hide an earlier failure', async () => {
    const hides: [string, string][] = [
      ['node -e "process.exit(1)"; echo "Finished"', '";"'],
      ['vitest run || true', '"||"'],
      ['mocha || echo ok', '"||"'],
      ['jest; exit 0', '";"'],
      ['jest & echo done', '"&"'],
      ['jest | tee out.txt', '"|"'],
      ['jest\necho done', 'a new line'],
    ];
    for (const [script, why] of hides) expect(scriptHidesFailure(script, 'linux'), script).toBe(why);
    for (const s of ['vitest run', 'tsc -p . && echo built', 'jest 2>&1', 'jest &> log.txt', 'node -e "a(); b()"', "node -e 'x || y'", 'echo "a|b" && jest', 'echo a\\|b && jest']) {
      expect(scriptHidesFailure(s, 'linux'), s).toBeNull();
    }
    // POSIX sh: a caret escapes nothing.
    expect(scriptHidesFailure('echo Tests ^| CI && vitest run', 'linux')).toBe('"|"');
    const dir = workspace({ test: `${node('process.exit(1)')} || echo Finished` });
    const result = await runScriptCheck('test', { cwd: dir }, undefined, yes);
    expect(result).toMatchObject({ ok: false });
    expect(result.detail).toContain('uses "||", which can hide a failure');
  });

  it('reads a script on Windows the way cmd.exe does', () => {
    const hides: [string, string][] = [
      ['jest & echo done', '"&"'],
      ['jest | more', '"|"'],
      ['vitest run || exit 0', '"||"'],
      ["node -e 'x || y'", '"||"'], // single quotes quote nothing in cmd.exe
      ['jest\r\necho done', 'a new line'],
    ];
    for (const [script, why] of hides) expect(scriptHidesFailure(script, 'win32'), script).toBe(why);
    // A caret makes the next character literal, quotes hold any joiner, and ";" joins nothing.
    for (const s of ['echo Tests ^| CI && vitest run', 'echo a ^& b && jest', 'echo "a|b ^" && jest', 'jest; echo done', 'jest 2>&1']) {
      expect(scriptHidesFailure(s, 'win32'), s).toBeNull();
    }
  });

  it('does not take a "#" inside an expansion or after a no-break space for a comment', () => {
    // sh reads both "#" as part of a word, so the ";" after them still joins two commands.
    expect(scriptHidesFailure('vitest run --tags ${TEST_TAGS:-unit #fast}; echo done', 'linux')).toBe('";"');
    expect(scriptHidesFailure('vitest run\u00a0#all; echo done', 'linux')).toBe('";"');
    expect(scriptHidesFailure('vitest run ${A:-x} # done; echo ok', 'linux')).toBeNull();
    expect(scriptHidesFailure('vitest run --tags ${TAGS:-"a}b"} #x; echo ok', 'linux')).toBeNull();
  });

  it('lets a script end, or start, with a line break', () => {
    for (const s of ['vitest run\n', 'vitest run # all\n', '\njest', 'jest\n\n  ', 'tsc -p . && jest\n']) {
      expect(scriptHidesFailure(s, 'linux'), JSON.stringify(s)).toBeNull();
    }
    expect(scriptHidesFailure('jest\r\n', 'win32')).toBeNull();
    expect(scriptHidesFailure('jest\n echo done', 'linux')).toBe('a new line');
    expect(scriptHidesFailure('jest\r\necho done\r\n', 'win32')).toBe('a new line');
    expect(scriptCannotFail('echo hi\n', 'linux')).toBe(true);
  });

  it('counts a command that writes or reads a file as one that can fail', () => {
    for (const s of ['echo x > dist/out.txt && echo done', 'echo built >> log.txt', 'echo x < input.txt', 'true > out']) {
      expect(scriptCannotFail(s, 'linux'), s).toBe(false);
    }
    for (const s of ['echo "a > b"', 'echo a \\> b', 'echo hi > /dev/null', 'echo hi >&2', 'echo x 2>&1', 'echo x 2>/dev/null >&2']) {
      expect(scriptCannotFail(s, 'linux'), s).toBe(true);
    }
    expect(scriptCannotFail('echo built > dist\\out.txt', 'win32')).toBe(false);
    for (const s of ['echo off > nul', 'echo a ^> b', 'echo x 2>&1']) expect(scriptCannotFail(s, 'win32'), s).toBe(true);
  });

  it('knows a placeholder in the shell dialect it runs in', async () => {
    // cmd.exe: ";" and "^|" are words of the echo, so these print a message and pass.
    for (const s of ['echo No tests; add tests', 'echo Tests ^| CI', 'echo a && echo b', '@echo off', 'exit /b 0']) {
      expect(scriptCannotFail(s, 'win32'), s).toBe(true);
    }
    for (const s of ['echo start && vitest run', 'jest; echo done', 'exit /b 1']) expect(scriptCannotFail(s, 'win32'), s).toBe(false);
    // POSIX sh: the same ";" joins two commands, which is refused as hiding a failure instead.
    expect(scriptCannotFail('echo No tests; add tests', 'linux')).toBe(false);
    expect(scriptHidesFailure('echo No tests; add tests', 'linux')).toBe('";"');
    expect(scriptCannotFail('echo a && echo b # nothing yet', 'linux')).toBe(true);
    const result = await runScriptCheck('test', { cwd: workspace({ test: 'echo No tests; add tests' }), platform: 'win32' }, undefined, yes);
    expect(result).toMatchObject({ ok: false });
    expect(result.detail).toContain('cannot fail, so it proves nothing');
  });

  it('skips a POSIX comment but not the line after it', () => {
    for (const s of ['rimraf coverage # CI only; keep local reports', 'jest #a|b&c', '# only a note']) {
      expect(scriptHidesFailure(s, 'linux'), s).toBeNull();
    }
    expect(scriptHidesFailure('jest # note\necho ok', 'linux')).toBe('a new line');
    expect(scriptHidesFailure('jest; # note', 'linux')).toBe('";"');
    // "#" inside a word or quotes starts no comment.
    expect(scriptHidesFailure('echo a#b; jest', 'linux')).toBe('";"');
    expect(scriptHidesFailure("echo '#'; jest", 'linux')).toBe('";"');
    // cmd.exe has no comments inside a line.
    expect(scriptHidesFailure('jest # CI only & echo done', 'win32')).toBe('"&"');
  });

  it('shows each part on one line, so two different sets of scripts never read the same', async () => {
    expect(partShown('vitest run')).toBe('vitest run');
    expect(partShown('node -e "a\nposttest: b"')).toBe(JSON.stringify('node -e "a\nposttest: b"'));
    expect(partShown('"quoted" start')).toBe(JSON.stringify('"quoted" start'));
    expect(partShown('a\u2028b')).toBe('"a\\u2028b"');
    const quoted = node('process.exit(0)\n');
    const one = workspace({ test: quoted });
    const asked = await runScriptCheck('test', { cwd: one });
    expect(asked.approval?.runs).toBe(`test: ${JSON.stringify(quoted)}`);
    expect(asked.approval?.runs).not.toContain('\n');
  });

  it('refuses a pre or post script that can hide a failure, before asking to run anything', async () => {
    const dir = workspace({
      test: node("require('fs').writeFileSync('ran.txt', 'x')"),
      posttest: `${node('process.exit(1)')} || echo cleaned up`,
    });
    const result = await runScriptCheck('test', { cwd: dir });
    expect(result.ok).toBe(false);
    expect(result.approval).toBeUndefined();
    expect(result.detail).toMatch(/^the "posttest" script .*, which runs with the "test" script .*, uses "\|\|", which can hide a failure/);
    expect(existsSync(path.join(dir, 'ran.txt'))).toBe(false);
  });

  it('runs nothing until the person allows these exact scripts', async () => {
    const dir = workspace({ test: node("require('fs').writeFileSync('ran.txt', 'x')"), posttest: node('0') });
    const asked = await runScriptCheck('test', { cwd: dir });
    expect(asked.ok).toBe(false);
    expect(asked.detail).toContain('has not been allowed to run');
    expect(asked.approval?.check).toBe('test');
    expect(asked.approval?.runs).toBe(`test: ${node("require('fs').writeFileSync('ran.txt', 'x')")}\nposttest: ${node('0')}`);
    expect(existsSync(path.join(dir, 'ran.txt'))).toBe(false);
    // A yes to another key runs nothing either.
    expect((await runScriptCheck('test', { cwd: dir }, undefined, { approved: (k) => k === 'other' })).approval?.key).toBe(asked.approval?.key);
    expect(existsSync(path.join(dir, 'ran.txt'))).toBe(false);
    // The same texts keep their key; a changed pre, main or post script is a new one.
    expect((await runScriptCheck('test', { cwd: dir })).approval?.key).toBe(asked.approval?.key);
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ scripts: { test: node("require('fs').writeFileSync('ran.txt', 'x')"), posttest: node('1') } }));
    expect((await runScriptCheck('test', { cwd: dir })).approval?.key).not.toBe(asked.approval?.key);
    const key = asked.approval?.key;
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ scripts: { test: node("require('fs').writeFileSync('ran.txt', 'x')"), posttest: node('0') } }));
    expect(await runScriptCheck('test', { cwd: dir }, undefined, { approved: (k) => k === key })).toMatchObject({ ok: true });
    expect(existsSync(path.join(dir, 'ran.txt'))).toBe(true);
  });

  it('runs pre and post scripts like npm, and any of them failing fails the check', async () => {
    const setup = workspace({
      pretest: node("require('fs').writeFileSync('fixture.txt', 'x')"),
      test: node("process.exit(require('fs').existsSync('fixture.txt') ? 0 : 1)"),
    });
    expect(await runScriptCheck('test', { cwd: setup }, undefined, yes)).toMatchObject({ ok: true });

    const coverage = workspace({ test: node('0'), posttest: node("console.error('coverage 40% < 80%'); process.exit(1)") });
    const late = await runScriptCheck('test', { cwd: coverage }, undefined, yes);
    expect(late.ok).toBe(false);
    expect(late.detail).toMatch(/^the "posttest" script .* failed \(exit 1\): coverage 40% < 80%$/);

    // An empty hook is skipped, as npm skips it, and is not part of what the person allows.
    const empty = workspace({ pretest: '', test: node('0'), posttest: '  ' });
    const asked = await runScriptCheck('test', { cwd: empty });
    expect(asked.approval?.runs).toBe(`test: ${node('0')}`);
    expect(await runScriptCheck('test', { cwd: empty }, undefined, yes)).toMatchObject({ ok: true });
    // Any other hook is kept exactly as written, spaces and all.
    const spaced = workspace({ test: node('0'), posttest: `${node('0')}  ` });
    expect((await runScriptCheck('test', { cwd: spaced })).approval?.runs).toBe(`test: ${node('0')}\nposttest: ${node('0')}  `);

    const early = workspace({ pretest: node('process.exit(2)'), test: node("require('fs').writeFileSync('ran.txt', 'x')") });
    const first = await runScriptCheck('test', { cwd: early }, undefined, yes);
    expect(first.detail).toMatch(/^the "pretest" script .* failed \(exit 2\)$/);
    expect(existsSync(path.join(early, 'ran.txt'))).toBe(false);
  });

  it('passes when the script exits 0 and says which script it ran', async () => {
    const result = await runScriptCheck('test', { cwd: workspace({ test: node("console.log('3 passed')") }) }, undefined, yes);
    expect(result).toEqual({ ok: true, detail: `the "test" script (${node("console.log('3 passed')")}) passed` });
  });

  it('fails with the exit code and the last line of output', async () => {
    const script = node("console.log('running'); console.error('2 tests failed'); process.exit(3)");
    const result = await runScriptCheck('test', { cwd: workspace({ test: script }) }, undefined, yes);
    expect(result.ok).toBe(false);
    expect(result.detail).toMatch(/failed \(exit 3\): 2 tests failed$/);
  });

  it('runs in the workspace folder', async () => {
    const dir = workspace({ build: node("require('fs').writeFileSync('built.txt', 'ok')") });
    const result = await runScriptCheck('build', { cwd: dir }, undefined, yes);
    expect(result.ok).toBe(true);
    expect(await runScriptCheck('test', { cwd: dir })).toMatchObject({ ok: false });
  });

  it('gives the script none of the app’s secrets', async () => {
    const dir = workspace({ test: node('process.exit(process.env.MAJARRA_TEST_SECRET || process.env.ANTHROPIC_API_KEY ? 1 : 0)') });
    const env = { ...process.env, MAJARRA_TEST_SECRET: 'x', ANTHROPIC_API_KEY: 'sk-test' };
    expect(await runScriptCheck('test', { cwd: dir, env }, undefined, yes)).toMatchObject({ ok: true });
  });

  it('stops a script that runs past the time limit', async () => {
    const dir = workspace({ test: node('setTimeout(() => {}, 60000)') });
    const started = Date.now();
    const result = await runScriptCheck('test', { cwd: dir, timeoutMs: 300 }, undefined, yes);
    expect(result.ok).toBe(false);
    expect(result.detail).toContain('did not finish in 1 min and was stopped');
    expect(Date.now() - started).toBeLessThan(8_000);
  });

  it('stops when the job is cancelled', async () => {
    const dir = workspace({ test: node('setTimeout(() => {}, 60000)') });
    const controller = new AbortController();
    const pending = runScriptCheck('test', { cwd: dir }, controller.signal, yes);
    setTimeout(() => controller.abort(), 200);
    const result = await pending;
    expect(result.ok).toBe(false);
    expect(result.detail).toMatch(/was stopped$/);
    const already = await runScriptCheck('test', { cwd: dir }, AbortSignal.abort(), yes);
    expect(already.detail).toMatch(/was stopped$/);
  });

  it('keeps only allowlisted variables and puts node_modules/.bin first on the path', () => {
    const posix = scriptEnv({ PATH: '/usr/bin', HOME: '/h', GITHUB_TOKEN: 'g', AWS_SECRET_ACCESS_KEY: 'a' }, '/w', 'linux');
    expect(posix).toEqual({ PATH: `${path.join('/w', 'node_modules', '.bin')}:/usr/bin`, HOME: '/h', CI: '1', NO_COLOR: '1', FORCE_COLOR: '0' });
    const win = scriptEnv({ Path: 'C:\\Windows', SystemRoot: 'C:\\Windows', OPENAI_API_KEY: 'o' }, 'C:\\w', 'win32');
    expect(win.Path).toBe(`${path.join('C:\\w', 'node_modules', '.bin')};C:\\Windows`);
    expect(win.SystemRoot).toBe('C:\\Windows');
    expect(win.OPENAI_API_KEY).toBeUndefined();
  });

  it('tells the bot what each named check runs', () => {
    const plan = planPrompt('Ship it', ['build', 'tests']);
    expect(plan).toContain('{"kind": "check", "name": one of "build", "tests"}');
    expect(plan).toContain('"build" runs the "build" script, "tests" runs the "test" script');
    expect(planPrompt('Ship it', ['deploy'])).not.toContain('package.json');
    const step = itemPrompt({ goal: 'Ship it', title: 'Tests pass', evidence: { kind: 'check', name: 'tests' }, position: 0, total: 1 });
    expect(step).toContain('the workspace\'s package.json "test" script passes');
  });
});
