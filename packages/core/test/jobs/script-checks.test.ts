/**
 * P11-B1 named checks: a goal step proven by the workspace's own test or build script.
 */
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { EvidenceChecker } from '../../src/jobs/evidence.js';
import { itemPrompt, planPrompt } from '../../src/jobs/job-protocol.js';
import { SCRIPT_CHECKS, createScriptChecks, runScriptCheck, scriptCannotFail, scriptEnv } from '../../src/jobs/script-checks.js';

const workspace = (scripts?: Record<string, string>): string => {
  const dir = mkdtempSync(path.join(tmpdir(), 'majarra-checks-'));
  if (scripts) writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'w', scripts }));
  return dir;
};

// `node -e` with double quotes runs the same under sh and cmd.exe.
const node = (code: string): string => `node -e "${code}"`;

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
    for (const s of ['true', 'exit 0', ':', 'echo "no tests"', 'vitest run || true', 'jest; exit 0', 'rem nothing', '', 'mocha || echo ok']) {
      expect(scriptCannotFail(s), s).toBe(true);
    }
    for (const s of ['vitest run', 'echo building && tsc -p .', 'npm run lint && jest', 'node -e "process.exit(1)"', 'exit 1']) {
      expect(scriptCannotFail(s), s).toBe(false);
    }
    const result = await runScriptCheck('test', { cwd: workspace({ test: 'echo "Error: no test specified" || true' }) });
    expect(result.ok).toBe(false);
    expect(result.detail).toContain('cannot fail, so it proves nothing');
  });

  it('passes when the script exits 0 and says which script it ran', async () => {
    const result = await runScriptCheck('test', { cwd: workspace({ test: node("console.log('3 passed')") }) });
    expect(result).toEqual({ ok: true, detail: `the "test" script (${node("console.log('3 passed')")}) passed` });
  });

  it('fails with the exit code and the last line of output', async () => {
    const script = node("console.log('running'); console.error('2 tests failed'); process.exit(3)");
    const result = await runScriptCheck('test', { cwd: workspace({ test: script }) });
    expect(result.ok).toBe(false);
    expect(result.detail).toMatch(/failed \(exit 3\): 2 tests failed$/);
  });

  it('runs in the workspace folder', async () => {
    const dir = workspace({ build: node("require('fs').writeFileSync('built.txt', 'ok')") });
    const result = await runScriptCheck('build', { cwd: dir });
    expect(result.ok).toBe(true);
    expect(await runScriptCheck('test', { cwd: dir })).toMatchObject({ ok: false });
  });

  it('gives the script none of the app’s secrets', async () => {
    const dir = workspace({ test: node('process.exit(process.env.MAJARRA_TEST_SECRET || process.env.ANTHROPIC_API_KEY ? 1 : 0)') });
    const env = { ...process.env, MAJARRA_TEST_SECRET: 'x', ANTHROPIC_API_KEY: 'sk-test' };
    expect(await runScriptCheck('test', { cwd: dir, env })).toMatchObject({ ok: true });
  });

  it('stops a script that runs past the time limit', async () => {
    const dir = workspace({ test: node('setTimeout(() => {}, 60000)') });
    const started = Date.now();
    const result = await runScriptCheck('test', { cwd: dir, timeoutMs: 300 });
    expect(result.ok).toBe(false);
    expect(result.detail).toContain('did not finish in 1 min and was stopped');
    expect(Date.now() - started).toBeLessThan(8_000);
  });

  it('stops when the job is cancelled', async () => {
    const dir = workspace({ test: node('setTimeout(() => {}, 60000)') });
    const controller = new AbortController();
    const pending = runScriptCheck('test', { cwd: dir }, controller.signal);
    setTimeout(() => controller.abort(), 200);
    const result = await pending;
    expect(result.ok).toBe(false);
    expect(result.detail).toMatch(/was stopped$/);
    const already = await runScriptCheck('test', { cwd: dir }, AbortSignal.abort());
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
