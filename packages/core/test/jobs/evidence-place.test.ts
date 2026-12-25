/** Where the proof of a step is read: the chat's own copy of a project, or the computer it works on. */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Evidence, Machine } from '@majarra/shared';
import { EvidenceChecker, type CheckContext } from '../../src/jobs/evidence.js';
import { createEvidencePlaces } from '../../src/jobs/evidence-place.js';
import { createScriptChecks } from '../../src/jobs/script-checks.js';
import { MachineExec } from '../../src/machines/machine-exec.js';
import { hand, rows } from '../sheets/helpers.js';
import { asThere, onThisComputer } from '../machines/on-this-computer.js';

const ID = '44444444-4444-4444-8444-444444444444';
let pc: string;
let copy: string;
let server: string;
let checker: EvidenceChecker;
beforeEach(() => {
  [pc, copy, server] = ['pc', 'copy', 'server'].map((name) => mkdtempSync(path.join(tmpdir(), `majarra-${name}-`))) as [string, string, string];
  const machine: Machine = { id: ID, name: 'Server', createdAt: '2026-12-24', kind: 'docker', container: 'web', context: null, workdir: asThere(server) };
  const exec = new MachineExec({ machine: (id) => (id === ID ? machine : undefined), spawn: onThisComputer() });
  checker = new EvidenceChecker({
    workspaceDirs: [pc],
    fetch: () => Promise.resolve({ status: 200 }),
    checks: createScriptChecks({ cwd: pc }),
    placeFor: createEvidencePlaces({
      folderOf: (thread) => (thread === 'copy' ? copy : pc),
      machineOf: (thread) => (thread === 'server' ? machine : null),
      exec,
    }),
  });
});
afterEach(() => {
  for (const dir of [pc, copy, server]) rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});
const check = (threadId: string, evidence: Evidence, context?: CheckContext, signal?: AbortSignal) =>
  checker.check(evidence, { threadId, ...(context && { context }), ...(signal && { signal }) });
const file = (name: string): Evidence => ({ kind: 'file', path: name });
const tests: Evidence = { kind: 'check', name: 'tests' };
const yes: CheckContext = { approved: () => true };
const project = (dir: string, script: string) => writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ scripts: { test: script } }));

describe('a chat with its own copy of a project', () => {
  it('proof of a worktree chat is read in the worktree', async () => {
    writeFileSync(path.join(copy, 'done.md'), 'done');
    expect(await check('copy', file('done.md'))).toMatchObject({ ok: true });
    expect(await check('other', file('done.md'))).toEqual({ ok: false, detail: 'done.md does not exist' });
    expect(await check('copy', file('../done.md'))).toEqual({ ok: false, detail: '../done.md is outside the workspace' });
  });

  it("runs the script of the copy, not the app's own folder", async () => {
    project(pc, 'exit 3');
    project(copy, 'test -f here.txt');
    writeFileSync(path.join(copy, 'here.txt'), 'x');
    expect(await check('copy', tests, yes)).toMatchObject({ ok: true });
    expect(await check('other', tests, yes)).toMatchObject({ ok: false });
  });
});

describe('a chat that works on another computer', () => {
  it('proof of a server job is read on the server', async () => {
    writeFileSync(path.join(pc, 'done.md'), 'on the PC');
    expect(await check('server', file('done.md'))).toEqual({ ok: false, detail: 'done.md does not exist' });
    writeFileSync(path.join(server, "it's done.md"), 'four');
    writeFileSync(path.join(server, 'empty.md'), '');
    mkdirSync(path.join(server, 'folder'));
    expect(await check('server', file("it's done.md"))).toEqual({ ok: true, detail: "it's done.md exists (4 bytes)" });
    writeFileSync(path.join(server, 'one.md'), 'x');
    writeFileSync(path.join(server, 'big.md'), 'x'.repeat(18 * 1024));
    expect(await check('server', file('one.md'))).toEqual({ ok: true, detail: 'one.md exists (1 byte)' });
    expect(await check('server', file('big.md'))).toEqual({ ok: true, detail: 'big.md exists (18 KB)' });
    expect(await check('server', file(`${asThere(server)}/it's done.md`))).toMatchObject({ ok: true });
    expect(await check('server', file('empty.md'))).toEqual({ ok: false, detail: 'empty.md is empty' });
    expect(await check('server', file('folder'))).toEqual({ ok: false, detail: 'folder is not a file' });
    expect(await check('server', file('../../etc/hostname'))).toEqual({ ok: false, detail: '../../etc/hostname is outside the workspace' });
  });

  it('opens a document of the server', async () => {
    writeFileSync(path.join(server, 'costs.xlsx'), hand(rows('<row r="1"><c r="A1" t="inlineStr"><is><t>Rent</t></is></c></row>')));
    expect(await check('server', { kind: 'document', path: 'costs.xlsx', contains: 'rent' })).toMatchObject({ ok: true });
    expect(await check('server', { kind: 'document', path: 'costs.xlsx', contains: 'salary' })).toMatchObject({ ok: false });
    expect(await check('server', { kind: 'document', path: 'none.xlsx' })).toEqual({ ok: false, detail: 'none.xlsx does not exist' });
  });

  it("asks for a yes, then runs the server's script there, and says how it failed", async () => {
    project(server, 'node -e "process.exit(0)" && test -f here.txt');
    expect(await check('server', tests)).toMatchObject({ ok: false, approval: { check: 'test', runs: 'test: node -e "process.exit(0)" && test -f here.txt', command: 'node -e "process.exit(0)" && test -f here.txt' } });
    writeFileSync(path.join(server, 'here.txt'), 'x');
    expect(await check('server', tests, yes)).toMatchObject({ ok: true });
    project(server, 'echo two tests failed >&2 && exit 7');
    expect(await check('server', tests, yes)).toMatchObject({ ok: false, detail: expect.stringMatching(/failed \(exit 7\): two tests failed$/) as string });
    project(server, 'echo fine');
    expect(await check('server', tests, yes)).toMatchObject({ ok: false, detail: expect.stringContaining('cannot fail') as string });
  });

  it('gives the script no variable that could sign in anywhere', async () => {
    process.env['MAJARRA_TEST_TOKEN'] = 'secret';
    project(server, 'test -z "$MAJARRA_TEST_TOKEN" && test -n "$PATH" && test -n "$HOME"');
    expect(await check('server', tests, yes)).toMatchObject({ ok: true });
    delete process.env['MAJARRA_TEST_TOKEN'];
  });

  it('a script that is stopped ends there too', async () => {
    project(server, 'sleep 30 && echo done');
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 200);
    expect(await check('server', tests, yes, stop.signal)).toMatchObject({ ok: false, detail: expect.stringContaining('was stopped') as string });
  });

  it.skipIf(spawnSync('curl', ['--version']).status !== 0)("asks for a page of the server's own at the server, and for any other from here", async () => {
    const web = createServer((req, res) => res.writeHead(req.url === '/up' ? 200 : 404).end());
    await new Promise<void>((done) => web.listen(0, '127.0.0.1', done));
    const port = (web.address() as AddressInfo).port;
    expect(await check('server', { kind: 'url', url: `http://localhost:${port}/up` })).toEqual({ ok: true, detail: `http://localhost:${port}/up answered 200` });
    expect(await check('server', { kind: 'url', url: `http://127.0.0.1:${port}/gone` })).toMatchObject({ ok: false });
    web.close();
    expect(await check('server', { kind: 'url', url: `http://localhost:${port}/up` })).toMatchObject({ ok: false, detail: `http://localhost:${port}/up did not load` });
    expect(await check('server', { kind: 'url', url: 'https://example.com/' })).toMatchObject({ ok: true });
  });

  it('a server that does not answer is no proof', async () => {
    const lost = new EvidenceChecker({
      workspaceDirs: [pc],
      placeFor: createEvidencePlaces({
        folderOf: () => pc,
        machineOf: () => ({ id: ID, name: 'Server', createdAt: '', kind: 'docker', container: 'web', context: null, workdir: asThere(server) }),
        exec: new MachineExec({ machine: () => undefined }),
      }),
    });
    writeFileSync(path.join(pc, 'done.md'), 'x');
    expect(await lost.check(file('done.md'), { threadId: 't' })).toEqual({ ok: false, detail: 'done.md could not be read on the connected computer' });
  });
});
