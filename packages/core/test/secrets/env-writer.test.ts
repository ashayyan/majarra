/** `secrets__write_env`: a saved secret goes into a .env file of the chat's folder, and nowhere else. */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Machine } from '@majarra/shared';
import type { ServedTools } from '../../src/browser/browser-tools.js';
import { createParkForPerson, type ParkAsk } from '../../src/jobs/god-job.js';
import { MachineExec } from '../../src/machines/machine-exec.js';
import { SecretEnvTools, withSecretTools, type SecretEnvToolsOptions } from '../../src/secrets/env-writer.js';
import { DONE, JobKit, fence } from '../jobs/job-god-kit.js';
import { asThere, onThisComputer } from '../machines/on-this-computer.js';

const KEY = 'not-a-real-key-VALUE-0123456789x';
const TOOL = 'secrets__write_env';
const ID = '44444444-4444-4444-8444-444444444444';
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.example', ...args], { cwd, stdio: 'pipe' });

let root: string;
let folder: string;
let saved: Map<string, string>;
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'majarra-env-'));
  folder = path.join(root, 'app');
  mkdirSync(folder);
  git(folder, 'init', '-q');
  writeFileSync(path.join(folder, '.gitignore'), 'node_modules\n.env*\n!.env.example\n');
  saved = new Map([['stripe.key', KEY]]);
});
afterEach(() => rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
/** Who may read the file. Windows keeps that with the folder, not in these bits. */
const rights = (file: string, bits: number): number | null => (process.platform === 'win32' ? null : statSync(path.join(folder, file)).mode & bits);

const vault = { has: (l: string) => saved.has(l), get: (l: string) => saved.get(l) ?? null };
const make = (over: Partial<SecretEnvToolsOptions> = {}) =>
  new SecretEnvTools({ vault: () => vault, folderOf: () => folder, machineOf: () => null, exec: { run: () => Promise.reject(new Error('no')) }, ...over });
const write = (tools: SecretEnvTools, file: string, values: Record<string, unknown>) => tools.call(TOOL, { path: file, values }, undefined, { threadId: 'chat' });
const text = (file: string) => readFileSync(path.join(folder, file), 'utf8');

/** The same rules on this PC and on another computer. */
const places: [string, () => SecretEnvTools, (file: string) => string][] = [
  ['on this PC', () => make(), (file) => file],
  [
    'on a connected computer',
    () => {
      const machine: Machine = { id: ID, name: 'Server', createdAt: '2026-12-24', kind: 'docker', container: 'web', context: null, workdir: asThere(folder) };
      return make({ folderOf: () => path.join(root, 'elsewhere'), machineOf: () => machine, exec: new MachineExec({ machine: () => machine, spawn: onThisComputer() }) });
    },
    asThere,
  ],
];
describe.each(places)('%s', (_, tools, named) => {
  it('writes saved secrets and plain settings, and answers with names only', async () => {
    const said = await write(tools(), '.env', { STRIPE_KEY: { saved: 'stripe.key' }, PORT: { value: '3000' }, TITLE: { value: 'My sky $app' }, PEM: { value: 'a\r\nb' } });
    expect(said).toEqual({ text: 'Wrote .env: added STRIPE_KEY, PORT, TITLE, PEM. The values are not shown to you.', isError: false });
    expect(text('.env')).toBe(`STRIPE_KEY=${KEY}\nPORT=3000\nTITLE='My sky $app'\nPEM="a\\nb"\n`);
    expect(rights('.env', 0o077) ?? 0).toBe(0);
    expect(readdirSync(folder).sort()).toEqual(['.env', '.git', '.gitignore']);
  });

  it('keeps the other lines, and replaces a variable where it stands', async () => {
    writeFileSync(path.join(folder, '.env.local'), '# mine\r\nexport STRIPE_KEY = "old\nPORT=1\nend"\nPORT=2\nKEEP=\'x y\'\nPORT=4', { mode: 0o640 });
    const said = await write(tools(), '.env.local', { STRIPE_KEY: { saved: 'stripe.key' }, PORT: { value: '5' }, NEW: { value: '' } });
    expect(said.text).toBe('Wrote .env.local: added NEW; replaced STRIPE_KEY, PORT. The values are not shown to you.');
    expect(text('.env.local')).toBe(`# mine\nSTRIPE_KEY=${KEY}\nPORT=5\nKEEP='x y'\nNEW=\n`);
    expect(rights('.env.local', 0o777) ?? 0o640).toBe(0o640);
  });

  it('a path outside the folder is refused', async () => {
    mkdirSync(path.join(root, 'other'));
    symlinkSync(path.join(root, 'other'), path.join(folder, 'out'));
    symlinkSync(path.join(root, 'other', 'notes'), path.join(folder, '.env.link'));
    for (const file of ['../.env', '../other/.env', named(path.join(root, '.env')), 'out/.env', '.env.link']) {
      const said = await write(tools(), file, { A: { saved: 'stripe.key' } });
      expect(said.isError, file).toBe(true);
      expect(said.text, file).toMatch(/inside this chat's folder|link to another place/);
    }
    expect(readdirSync(path.join(root, 'other'))).toEqual([]);
    expect(existsSync(path.join(root, '.env'))).toBe(false);
  });

  it('git ignores the file or the tool refuses', async () => {
    writeFileSync(path.join(folder, '.gitignore'), 'node_modules\n');
    const refused = await write(tools(), '.env', { A: { saved: 'stripe.key' } });
    expect(refused.text).toBe('The file was not written: git would commit it. Add a line ".env" to .gitignore first (and take the file out of git if it is in it), then call this again.');
    // In git already, ignored or not: a new value would be committed.
    writeFileSync(path.join(folder, '.env'), 'A=1\n');
    git(folder, 'add', '-f', '.env');
    git(folder, 'commit', '-qm', 'x');
    writeFileSync(path.join(folder, '.gitignore'), '.env\n');
    expect((await write(tools(), '.env', { A: { saved: 'stripe.key' } })).isError).toBe(true);
    expect(text('.env')).toBe('A=1\n');
  });

  it('before the folder is under git, .gitignore has to list the file all the same', async () => {
    rmSync(path.join(folder, '.git'), { recursive: true });
    expect((await write(tools(), '.env', { A: { value: '1' } })).isError).toBe(false);
    writeFileSync(path.join(folder, '.gitignore'), 'node_modules\n');
    expect((await write(tools(), '.env.local', { A: { value: '1' } })).text).toContain('git would commit it');
    rmSync(path.join(folder, '.gitignore'));
    expect((await write(tools(), '.env.local', { A: { value: '1' } })).text).toContain('git would commit it');
  });
});

describe('what is asked for', () => {
  it('only .env files, only names that are variables', async () => {
    const tools = make();
    for (const file of ['config.json', '.envrc', 'app/env', '.env/x', '.env.a b', 'src/.npmrc']) expect((await write(tools, file, { A: { value: '1' } })).text, file).toContain('only a .env file');
    for (const values of [{}, { 'A B': { value: '1' } }, { A: '1' }, { A: { value: '1', saved: 'x' } }, { A: { secret: 'stripe.key' } }]) expect((await write(tools, '.env', values)).isError, JSON.stringify(values)).toBe(true);
    expect((await write(tools, '.env', { A: { value: `'"\n` } })).text).toContain('cannot hold');
    expect((await tools.call(TOOL, { path: '.env', values: { A: { value: '1' } } })).isError).toBe(true);
    mkdirSync(path.join(folder, '.env'));
    expect((await write(tools, '.env', { A: { value: '1' } })).text).toContain('not a file');
  });

  it("never Majarra's own keys", async () => {
    const own = ['god-mode-seal', 'gmail.client-secret', 'own-server.device-key', 'telegram.bot-token', 'slack.app-token', 'slack.bot-token', 'devin.key', 'research.brave.key', 'api.openai.key', 'mcp.local.abc.token'];
    for (const label of own) saved.set(label, 'TOP');
    for (const label of own) expect((await write(make(), '.env', { A: { saved: label } })).text, label).toContain('belongs to Majarra itself');
    expect(existsSync(path.join(folder, '.env'))).toBe(false);
  });

  it('a store that cannot be read writes nothing', async () => {
    const broken = { has: () => true, get: () => { throw new Error('locked'); } };
    for (const v of [null, broken]) expect((await write(make({ vault: () => v }), '.env', { A: { saved: 'stripe.key' } })).text).toContain('cannot be read');
  });

  it('a name that is not saved is asked for once, or waits in God mode', async () => {
    const tools = make();
    const said = await write(tools, '.env', { A: { saved: 'maps.key' }, B: { saved: 'stripe.key' } });
    expect(said).toMatchObject({ isError: true, text: expect.stringContaining('Ask the person to save it in Majarra\'s settings under exactly that name') });
    expect(existsSync(path.join(folder, '.env'))).toBe(false);
    expect(tools.takeMissing('other')).toBeNull();
    expect(tools.takeMissing('chat')).toBe('maps.key');
    expect(tools.takeMissing('chat')).toBeNull();
    await write(tools, '.env', { A: { saved: 'maps.key' } });
    saved.set('maps.key', 'm');
    expect(tools.takeMissing('chat')).toBeNull();

    const asked: ParkAsk[] = [];
    const covered = make({ park: (_, ask) => asked.push(ask) > 0 });
    expect((await write(covered, '.env', { A: { saved: 'one.key' }, B: { saved: 'two.key' }, C: { saved: 'one.key' } })).text).toContain('this step waits for them');
    expect(asked).toEqual(['one.key', 'two.key'].map((about) => ({ kind: 'secret', text: `Save a secret with the name "${about}"`, about })));
    expect(covered.takeMissing('chat')).toBeNull();
  });

  it('is served beside the other tools, and judged as a write', async () => {
    const tools = make();
    const rest: ServedTools = { list: () => Promise.reject(new Error('down')), call: (name) => Promise.resolve({ text: name, isError: false }) };
    const served = withSecretTools(rest, tools);
    expect((await served.list()).map((t) => t.name)).toEqual([TOOL]);
    expect(await served.call('x__y', {}, new AbortController().signal)).toEqual({ text: 'x__y', isError: false });
    expect((await served.call(TOOL, {}, new AbortController().signal)).isError).toBe(true);
    expect(tools.hints(`mcp__majarra__${TOOL}`)).toMatchObject({ trusted: true, hints: { readOnly: false } });
    expect(tools.hints(`mcp__other__${TOOL}`)).toBeUndefined();
  });
});

describe('in a goal', () => {
  const steps = fence('plan', [{ title: 'Set the keys', evidence: { kind: 'file', path: '.env' } }, { title: 'b', evidence: { kind: 'file', path: 'b.md' } }]);
  const goal = (covered: boolean) => {
    const said: string[] = [];
    const kit: JobKit = new JobKit(
      async (turn) => {
        if (turn.step === null) return steps;
        if (turn.step === 1) return kit.write('b.md'), DONE;
        const result = await tools.call(TOOL, { path: '.env', values: { KEY: { saved: 'stripe.key' } } }, undefined, { threadId: turn.threadId });
        said.push(result.text);
        return result.text + DONE;
      },
      { missingSecret: (threadId) => tools.takeMissing(threadId) },
    );
    const tools: SecretEnvTools = make({ folderOf: () => kit.work, ...(covered && { park: createParkForPerson({ db: kit.god.db, godMode: kit.god.god, report: kit.god.store }) }) });
    kit.write('.gitignore', '.env\n');
    return { kit, said };
  };

  it('the value is in the file and in no event, log, tool result or prompt', async () => {
    saved.clear();
    const { kit, said } = goal(true);
    const { id, session } = await kit.carry('x');
    expect(kit.step(id, 0).parked).toEqual({ kind: 'secret', text: 'Save a secret with the name "stripe.key"' });
    expect(kit.step(id, 1).status).toBe('done');
    const [entry] = kit.god.store.pending(session);
    expect(entry).toMatchObject({ about: 'stripe.key', itemPosition: 0 });
    saved.set('stripe.key', KEY);
    kit.runner.answerEntry(entry?.id ?? '', 'done');
    await kit.runner.idle();
    expect(kit.job(id).status).toBe('done');
    expect(readFileSync(path.join(kit.work, '.env'), 'utf8')).toBe(`KEY=${KEY}\n`);

    const tables = kit.god.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '%fts%'").all() as { name: string }[];
    const stored = tables.map(({ name }) => JSON.stringify(kit.god.db.prepare(`SELECT * FROM "${name}"`).all()));
    for (const seen of [...stored, ...said, ...kit.player.prompts, JSON.stringify(kit.pushed), JSON.stringify(kit.changes)]) expect(seen).not.toContain(KEY);
  });

  it('without God mode the job stops and asks for the secret by name', async () => {
    saved.clear();
    const { kit } = goal(false);
    const { id } = kit.runner.start({ threadId: kit.chat, goal: 'x' });
    await kit.runner.idle();
    expect(kit.job(id)).toMatchObject({ status: 'blocked', block: { kind: 'secret', position: 0, question: 'Step 1 ("Set the keys") needs a secret saved as "stripe.key". Save it in Majarra, not in the chat, then tell me to go on.' } });
    saved.set('stripe.key', KEY);
    kit.runner.answer(id, 'Saved');
    await kit.runner.idle();
    expect(kit.job(id).status).toBe('done');
  });
});
