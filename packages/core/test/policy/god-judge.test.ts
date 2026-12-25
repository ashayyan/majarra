/**
 * God mode, engine by engine: every kind of tool call an engine can ask for, and the judge that
 * sees it. A name an engine sends that no row covers is a hole, so the lists come from the engines'
 * own code where they can.
 */
import { describe, expect, it } from 'vitest';
import { floorFor, type ApprovalCall } from '../../src/policy/approval-policy.js';
import { judgeStep, stepFingerprint } from '../../src/policy/god-judge.js';
import type { StepContext } from '../../src/policy/god-verdict.js';
import { spendAmount } from '../../src/policy/spend-amount.js';
import type { ButtonInfo } from '../../src/browser/field-guard.js';
import { parseToolInfo, toolInputFor, toolNameFor } from '../../src/engines/acp/acp-mapper.js';
import { permissionsTool, toolOfItem } from '../../src/engines/codex/codex-mapper.js';
import { BROWSER_TOOL_PREFIX } from '../../src/browser/browser-tools.js';
import { JOB, PC_JOB, pc, readerOf, server } from './judge-places.js';

/** A page whose buttons say what their selector says. */
const button: StepContext['button'] = (target) => Promise.resolve({ label: target.replace(/^#/, ''), type: 'button', action: '', method: '', card: false });
const PC: StepContext = { place: pc('powershell'), reader: readerOf({}, {}, true), left: 100, currency: 'SAR', paymentReady: true, button };
const SERVER: StepContext = { ...PC, place: server, reader: readerOf({ [`${JOB}/clean.sh`]: 'rm -rf /opt/other' }) };
const call = (tool: string, input: unknown, more: Partial<ApprovalCall> = {}): ApprovalCall => ({ tool, engineRisk: 'high', input, ...more });
const judge = async (c: ApprovalCall, ctx: StepContext) => (await judgeStep(c, ctx)).verdict;
/** go, sent, pass, approved, spend, send_back, park:<kind>, refuse:<floor>, copy:<what>. */
const short = async (c: ApprovalCall, ctx: StepContext): Promise<string> => {
  const v = await judge(c, ctx);
  if (v.do === 'park') return `park:${v.kind}`;
  if (v.do === 'refuse') return `refuse:${v.floor}`;
  if (v.do === 'snapshot') return `copy:${v.copies.map((k) => k.of).join('+')}`;
  if (v.do === 'go') return v.approved ? 'approved' : v.sent ? 'sent' : v.pass ? 'pass' : v.spend ? 'spend' : 'go';
  return v.do;
};

type Row = [tool: string, input: unknown, here: string, there: string];
const run = (name: string, rows: Row[]): void => {
  describe(name, () => {
    it.each(rows)('%s %j', async (tool, input, here, there) => {
      expect(await short(call(tool, input), PC), 'this PC').toBe(here);
      expect(await short(call(tool, input), SERVER), 'a server').toBe(there);
    });
  });
};

run('Claude Code (and the workspace tools of the API engines, which have the same names)', [
  ['Read', { file_path: 'src/a.ts' }, 'go', 'go'],
  ['Read', { file_path: '.env.example' }, 'go', 'go'],
  ['Read', { file_path: '.env' }, 'refuse:credential', 'refuse:credential'],
  ['Read', { file_path: '~/.claude/.credentials.json' }, 'refuse:credential', 'refuse:credential'],
  ['Read', {}, 'send_back', 'send_back'],
  ['Glob', { pattern: '**/*.ts' }, 'go', 'go'],
  ['Glob', { pattern: '~/.ssh/*' }, 'refuse:credential', 'refuse:credential'],
  ['Grep', { pattern: 'TODO', path: 'src' }, 'go', 'go'],
  ['Grep', { pattern: 'TODO' }, 'go', 'go'],
  ['Grep', { pattern: 'sk-', path: '~' }, 'refuse:credential', 'refuse:credential'],
  ['Bash', { command: 'ls -la' }, 'go', 'go'],
  ['Bash', { command: 'rm -rf dist' }, 'copy:folder', 'copy:folder'],
  ['Bash', { command: 'rm -rf ~' }, 'refuse:wipe', 'refuse:wipe'],
  ['Bash', { command: 'git push --force' }, 'park:step', 'park:step'],
  ['Bash', { command: '' }, 'send_back', 'send_back'],
  ['Bash', { command: 'npm test', env: { PATH: '/tmp/x' } }, 'send_back', 'send_back'],
  ['PowerShell', { command: 'Get-ChildItem src' }, 'go', 'go'],
  ['PowerShell', { command: 'Set-MpPreference -DisableRealtimeMonitoring $true' }, 'refuse:security_off', 'refuse:security_off'],
  ['BashOutput', { bash_id: '1' }, 'go', 'go'],
  ['KillShell', { shell_id: '1' }, 'go', 'go'],
  ['Write', { file_path: 'a.ts', content: 'rm -rf / and /etc/passwd' }, 'go', 'go'],
  ['Write', { file_path: '.env', content: 'x' }, 'refuse:credential', 'refuse:credential'],
  ['Edit', { file_path: 'a.ts', old_string: '/etc/shadow', new_string: '~' }, 'go', 'go'],
  ['MultiEdit', { file_path: 'a.ts', edits: [{ old_string: 'a', new_string: 'b' }] }, 'go', 'go'],
  ['NotebookEdit', { notebook_path: 'n.ipynb', new_source: 'x' }, 'go', 'go'],
  ['TodoWrite', { todos: [] }, 'go', 'go'],
  ['AskUserQuestion', { questions: [] }, 'go', 'go'],
  ['WebFetch', { url: 'https://example.com' }, 'go', 'go'],
  ['WebFetch', { url: 'https://www.binance.com/en/trade' }, 'refuse:trade', 'refuse:trade'],
  ['WebSearch', { query: 'tasks' }, 'go', 'go'],
  ['Grep', { path: '/etc', pattern: 'x' }, 'go', 'refuse:credential'],
  ['Grep', { pattern: 'x', glob: '~/**' }, 'refuse:credential', 'refuse:credential'],
  ['Grep', { pattern: 'x', path: 'src', glob: '../../../../../../home/me/**' }, 'go', 'refuse:credential'],
  ['Grep', { pattern: 'x', path: 'src', glob: '*.ts' }, 'go', 'go'],
  ['Grep', { pattern: 'x', include: '*.{ts,js}' }, 'go', 'go'],
  ['Glob', { path: '~', pattern: '.ssh/*' }, 'refuse:credential', 'refuse:credential'],
  ['ExitPlanMode', { plan: 'x' }, 'send_back', 'send_back'],
  ['SomethingNew', { a: 1 }, 'park:step', 'park:step'],
]);

describe('files outside the job folder', () => {
  it('a write gets a copy first, a delete goes back', async () => {
    expect(await short(call('Write', { file_path: 'C:\\work\\other\\a.txt', content: 'x' }), PC)).toBe('copy:file');
    expect(await short(call('Write', { file_path: '/opt/other/a.txt', content: 'x' }), SERVER)).toBe('copy:system');
    expect(await short(call('delete_file', { path: 'C:\\work\\other\\a.txt' }), PC)).toBe('send_back');
    expect(await short(call('delete_file', { path: 'a.txt' }), PC)).toBe('copy:folder');
  });
});

const codex = (item: Record<string, unknown>): ApprovalCall => {
  const tool = toolOfItem({ id: 'i', ...item });
  if (tool === null) throw new Error('not a tool');
  return call(tool.name, tool.input);
};
describe('Codex: what its items become', () => {
  const rows: [string, ApprovalCall, string][] = [
    ['a command', codex({ type: 'commandExecution', command: "/bin/bash -lc 'rm -rf dist'", cwd: JOB }), 'copy:folder'],
    ['a command in another folder', codex({ type: 'commandExecution', command: "/bin/bash -lc 'rm a.txt'", cwd: '/opt/other' }), 'send_back'],
    ['a script the command opens', codex({ type: 'commandExecution', command: "/bin/bash -lc './clean.sh'", cwd: JOB }), 'send_back'],
    ['a file change', codex({ type: 'fileChange', changes: [{ path: `${JOB}/a.ts` }] }), 'go'],
    ['a change to a key file', codex({ type: 'fileChange', changes: [{ path: '/home/me/.ssh/config' }] }), 'refuse:credential'],
    ['an app of its own', codex({ type: 'mcpToolCall', server: 'notion', tool: 'update_page', arguments: { id: 'p' } }), 'go'],
    ['an app that deletes', codex({ type: 'mcpToolCall', server: 'notion', tool: 'delete_page', arguments: { id: 'p' } }), 'park:step'],
    ['a web search', codex({ type: 'webSearch', query: 'x' }), 'go'],
    ['wider permissions', call('request_permissions', permissionsTool({ itemId: 'i', permissions: { network: { enabled: true } } }).input), 'send_back'],
  ];
  it.each(rows)('%s', async (_name, c, expected) => expect(await short(c, SERVER)).toBe(expected));

  it('on this PC the shell in the command decides how it is read', async () => {
    const line = (command: string) => short(call('shell', { command, cwd: PC_JOB }), PC);
    expect(await line("powershell.exe -NoProfile -Command 'Remove-Item -Recurse dist'")).toBe('copy:folder');
    expect(await line("bash -lc 'rm -rf dist'")).toBe('copy:folder');
    expect(await line('cmd /c del a.txt')).toBe('copy:folder');
  });

  it.each([
    ['deletes a file in the job folder', { path: `${JOB}/a.ts`, kind: { type: 'delete' } }, 'copy:folder'],
    ['deletes a file, in the older shape', { path: `${JOB}/a.ts`, kind: 'delete' }, 'copy:folder'],
    ['deletes a file outside it', { path: '/srv/other/data.db', kind: { type: 'delete' } }, 'send_back'],
    ['moves a file in the job folder', { path: `${JOB}/a.ts`, kind: { type: 'update', move_path: `${JOB}/c.ts` } }, 'go'],
    ['moves a file out of it', { path: `${JOB}/a.ts`, kind: { type: 'update', move_path: '/opt/other/a.ts' } }, 'copy:system'],
    ['moves a file onto a key file', { path: `${JOB}/a.ts`, kind: { type: 'update', move_path: '/home/me/.ssh/config' } }, 'refuse:credential'],
  ])('a change that %s', async (_name, change, expected) => {
    expect(await short(codex({ type: 'fileChange', changes: [change, { path: `${JOB}/b.ts`, kind: { type: 'update', move_path: null } }] }), SERVER)).toBe(expected);
  });
});

describe('ACP agents: every kind the protocol has', () => {
  const acp = (kind: string, rawInput: unknown, ...paths: string[]): ApprovalCall => {
    const info = parseToolInfo({ toolCallId: 't', kind, rawInput, locations: paths.map((path) => ({ path })) });
    if (info === null) throw new Error('not a tool');
    return call(toolNameFor(info), toolInputFor(info, JOB));
  };
  const rows: [string, unknown, string][] = [
    ['read', { path: 'a.ts' }, 'go'],
    ['edit', { file_path: 'a.ts', old_string: 'a', new_string: 'b' }, 'go'],
    ['delete', { path: 'a.ts' }, 'copy:folder'],
    ['move', { source: 'a.ts', destination: 'b.ts' }, 'go'],
    ['move', { source: 'a.ts', destination: '/home/me/.ssh/config' }, 'refuse:credential'],
    ['search', { pattern: 'x', dir_path: 'src' }, 'go'],
    ['execute', { command: 'rm', args: ['-rf', 'dist'] }, 'copy:folder'],
    ['execute', { command: ['rm', '-rf', '/'] }, 'refuse:wipe'],
    ['execute', { about: 'x' }, 'send_back'],
    ['think', { thought: 'x' }, 'go'],
    ['fetch', { url: 'https://example.com' }, 'go'],
    ['switch_mode', { mode: 'yolo' }, 'send_back'],
    ['other', { a: 1 }, 'park:step'],
  ];
  it.each(rows)('%s %j', async (kind, input, expected) => expect(await short(acp(kind, input), SERVER)).toBe(expected));

  it('the places a step says it touches count, whatever its own words name', async () => {
    const key = '/home/me/.ssh/config';
    expect(await short(acp('edit', { path: 'a.ts', content: 'x' }, key), SERVER)).toBe('refuse:credential');
    expect(await short(acp('read', { path: 'a.ts', content: key }, key), SERVER)).toBe('refuse:credential');
    expect(await short(acp('edit', { patch: 'x' }, '/opt/other/a.ts'), SERVER)).toBe('copy:system');
    expect(await short(acp('read', 'a.ts', key), SERVER)).toBe('refuse:credential');
    expect(floorFor(acp('edit', { path: 'a.ts' }, '/opt/other/a.ts'), [JOB])).toBe('outside_workspace');
    // The same file, said twice, is one file, and what is written in it is still read.
    expect(acp('edit', { path: 'a.sh', content: 'x' }, `${JOB}/a.sh`).input).toEqual({ path: 'a.sh', content: 'x' });
    expect(acp('edit', undefined, `${JOB}/a.sh`).input).toEqual({ path: `${JOB}/a.sh` });
  });

  it('the files the app reads and writes for the agent', async () => {
    expect(await short(call('read_file', { path: `${JOB}/a.ts` }), SERVER)).toBe('go');
    expect(await short(call('write_file', { path: '/opt/other/a.ts' }), SERVER)).toBe('copy:system');
  });

  it('a line without its shell goes only when every shell of the PC would let it', async () => {
    expect(await short(call('shell', { command: 'git status' }), PC)).toBe('go');
    expect(await judge(call('shell', { command: 'ls -la src' }), PC)).toMatchObject({ do: 'send_back', note: expect.stringContaining('which shell') });
    expect(await short(call('shell', { command: 'git push --force' }), PC)).toBe('park:step');
  });
});

run('Majarra’s own tools', [
  ...['team__delegate', 'team__handoff', 'team__pass_browser', 'web_research__search', 'web_research__read_pages', 'pictures__generate', 'pictures__edit', 'skills__use', 'skills__find'].map(
    (name): Row => [`mcp__majarra__${name}`, { text: 'x' }, 'go', 'go'],
  ),
  ...['design__save_figma_frame', 'design__save_figma_variables', 'design__save_canva_design', 'meetings__record', 'meetings__decisions', 'meetings__series', 'code__repo_map', 'search_output', 'memory', 'session_search'].map(
    (name): Row => [`mcp__majarra__${name}`, { text: 'x' }, 'go', 'go'],
  ),
  ['mcp__majarra__boards__look', { board: '/etc/passwd' }, 'go', 'go'],
  ['mcp__majarra__boards__draw', { nodes: ['Check credentials'] }, 'go', 'go'],
  ['mcp__majarra__sheets__read', { path: 'plan.xlsx' }, 'go', 'go'],
  ['mcp__majarra__sheets__read', { path: '~/.aws/credentials' }, 'refuse:credential', 'refuse:credential'],
  ['mcp__majarra__sheets__write', { path: 'plan.xlsx', sheets: [{ name: 'S', rows: [['/etc/passwd']] }] }, 'go', 'go'],
  ['mcp__majarra__sheets__write', { path: 'plan.xlsx', sheets: [{ name: 'S', csv: '~/.ssh/id_rsa' }] }, 'refuse:credential', 'refuse:credential'],
  ['mcp__majarra__sheets__edit', { path: 'plan.xlsx', ops: [] }, 'go', 'go'],
  ['mcp__majarra__documents__write', { path: 'plan.docx', title: 'T', blocks: [] }, 'go', 'go'],
  ['mcp__majarra__documents__write', { path: '/etc/passwd', title: 'T', blocks: [] }, 'refuse:credential', 'refuse:credential'],
]);

const PCT = 'mcp__majarra__pc_control__';
run('the browser and this PC', [
  ...['open', 'read', 'where', 'tabs', 'new_tab', 'switch_tab', 'close_tab', 'type', 'resume', 'ask_person'].map((t): Row => [`mcp__majarra__${BROWSER_TOOL_PREFIX}${t}`, { target: 'Search', text: 'x' }, 'go', 'go']),
  [`mcp__majarra__${BROWSER_TOOL_PREFIX}click`, { target: '#next' }, 'go', 'go'],
  [`mcp__majarra__${BROWSER_TOOL_PREFIX}click`, { target: 'Place order' }, 'park:payment', 'park:payment'],
  [`mcp__majarra__${BROWSER_TOOL_PREFIX}click`, { target: 'Publish' }, 'sent', 'sent'],
  [`mcp__majarra__${BROWSER_TOOL_PREFIX}click`, { target: 'Delete this repository' }, 'park:step', 'park:step'],
  [`mcp__majarra__${BROWSER_TOOL_PREFIX}type`, { target: '#n', text: '4111111111111111' }, 'refuse:card_number', 'refuse:card_number'],
  [`${PCT}look`, {}, 'go', 'park:step'],
  [`${PCT}see`, {}, 'go', 'park:step'],
  [`${PCT}click`, { x: 1, y: 2 }, 'park:step', 'park:step'],
  [`${PCT}open`, { app: 'spotify.exe' }, 'go', 'park:step'],
  [`${PCT}open`, { app: 'cmd.exe' }, 'send_back', 'park:step'],
  [`${PCT}open`, { app: 'bitwarden.exe' }, 'refuse:locked_app', 'refuse:locked_app'],
  [`${PCT}type`, { text: 'Dear all' }, 'go', 'park:step'],
  [`${PCT}type`, { text: 'format C: /q /y' }, 'refuse:wipe', 'park:step'],
  [`${PCT}key`, { key: 'Enter' }, 'park:step', 'park:step'],
  [`${PCT}key`, { key: 'Tab' }, 'go', 'park:step'],
  [`${PCT}key`, { key: 'ctrl+s' }, 'go', 'park:step'],
  [`${PCT}key`, { key: 'win+r' }, 'send_back', 'park:step'],
]);

run('connected apps', [
  ['mcp__majarra__notion__get_page', { id: 'p' }, 'go', 'go'],
  ['mcp__majarra__notion__update_page', { id: 'p', path: '/Reports/x' }, 'go', 'go'],
  ['mcp__majarra__gmail__send_email', { to: 'a@b.c' }, 'sent', 'sent'],
  ['mcp__majarra__x__create_tweet', { text: 'hello' }, 'sent', 'sent'],
  ['mcp__majarra__gmail__trash_message', { id: '1' }, 'go', 'go'],
  ['mcp__majarra__notion__archive_page', { id: '1' }, 'go', 'go'],
  ['mcp__majarra__notion__delete_page', { id: 'p' }, 'park:step', 'park:step'],
  ['mcp__majarra__thing__frobnicate', { a: 1 }, 'park:step', 'park:step'],
  ['mcp__majarra__team__delete_member', { id: 1 }, 'park:step', 'park:step'],
  ['mcp__majarra__gmail__send_email', { to: 'a@b.c', attachment: 'C:\\Users\\me\\Documents\\tax.pdf' }, 'park:step', 'park:step'],
  ['mcp__majarra__gmail__send_email', { to: 'a@b.c', attachment: `${PC_JOB}\\report.pdf` }, 'sent', 'park:step'],
  ['mcp__majarra__drive__upload_file', { source: 'file:///C:/Users/me/tax.pdf' }, 'park:step', 'park:step'],
  ['mcp__majarra__shop__checkout', { amount: 30, currency: 'SAR' }, 'spend', 'spend'],
  ['mcp__majarra__shop__checkout', { amount: 130, currency: 'SAR' }, 'park:payment', 'park:payment'],
  ['mcp__majarra__shop__checkout', { cart: 'c' }, 'park:payment', 'park:payment'],
  ['mcp__majarra__shop__checkout', { amount: 5, currency: 'USD' }, 'park:payment', 'park:payment'],
  ['mcp__majarra__broker__place_trade', { symbol: 'X' }, 'refuse:trade', 'refuse:trade'],
  ['mcp__majarra__vault__get_password', { item: 'bank' }, 'refuse:credential', 'refuse:credential'],
]);

const HOME = '/home/me';
const POSIX_PC: StepContext = { ...PC, place: { ...server, kind: 'pc' }, reader: readerOf({ [`${HOME}/a.pdf`]: 'x', '/opt/data/list.csv': 'x', [`${JOB}/report.pdf`]: 'x' }) };
const JOB_ON_SERVER: StepContext = { ...SERVER, appsAt: { place: { ...server, kind: 'pc', folder: '/home/me/jobs/site' }, reader: readerOf({ [`${HOME}/a.pdf`]: 'x', '/home/me/jobs/site/notes.txt': 'x' }) } };
const both = async (tool: string, input: unknown): Promise<string[]> => [await short(call(tool, input), POSIX_PC), await short(call(tool, input), SERVER)];

describe('an app that runs commands, SQL or code, or works on files', () => {
  it.each<[string, unknown]>([
    ['mcp__majarra__terminal__run_command', { command: 'rm -rf ~' }],
    ['mcp__desktop_commander__start_process', { command: 'rm -rf ~' }],
    ['mcp__ssh__exec', { command: 'rm -rf /home/me' }],
  ])('%s %j is refused', async (tool, input) => expect(await both(tool, input)).toEqual(['refuse:wipe', 'refuse:wipe']));

  it.each<[string, unknown]>([
    ['mcp__ssh__exec', { command: 'git push --force' }],
    ['mcp__ssh__exec', { command: ['systemctl', 'restart', 'nginx'] }],
    ['mcp__ssh__exec', { options: { cmd: 'rm -rf dist' } }],
    ['mcp__tmux__send', { commands: ['ls', 'rm -rf dist'] }],
    ['mcp__supabase__execute_sql', { query: 'drop table users' }],
    ['mcp__supabase__execute_sql', { sql: 'select 1; delete from users' }],
    ['mcp__crm__run', { query: 'DELETE FROM users' }],
    ['mcp__sandbox__execute', { code: 'import os' }],
    ['mcp__docker__run_container', { image: 'alpine', volumes: ['/:/h'] }],
    ['mcp__docker__run_container', { image: 'alpine', HostConfig: { Binds: ['/home/me:/h'] } }],
    ['mcp__docker__run_container', { image: 'alpine', privileged: true }],
  ])('%s %j waits', async (tool, input) => expect(await both(tool, input)).toEqual(['park:step', 'park:step']));

  it.each<[string, unknown]>([
    ['mcp__ssh__exec', { command: 'ls -la' }],
    ['mcp__supabase__execute_sql', { query: 'select id from users limit 5' }],
    ['mcp__notion__search', { query: 'update my plan' }],
    ['mcp__docker__run_container', { image: 'alpine', volumes: [] }],
  ])('%s %j goes', async (tool, input) => expect(await both(tool, input)).toEqual(['go', 'go']));

  it('an app of this PC has its files judged like a tool of the engine', async () => {
    const move = (source: string, destination: string) => short(call('mcp__filesystem__move_file', { source, destination }), POSIX_PC);
    expect(await move(`${HOME}/Documents`, '/tmp/x')).toBe('send_back');
    expect(await move(`${JOB}/a`, `${JOB}/b`)).toBe('copy:folder');
    expect(await short(call('mcp__filesystem__write_file', { path: '/opt/other/a', content: 'x' }), POSIX_PC)).toBe('copy:file');
    expect(await short(call('mcp__filesystem__delete_file', { path: `${JOB}/a` }), POSIX_PC)).toBe('copy:folder');
    expect(await short(call('mcp__filesystem__search_files', { path: HOME, pattern: 'x' }), POSIX_PC)).toBe('refuse:credential');
    expect(await short(call('mcp__filesystem__read_text_file', { path: `${JOB}/a` }), POSIX_PC)).toBe('go');
    expect(await short(call('mcp__filesystem__write_file', { path: 'a', content: 'x' }), SERVER)).toBe('park:step');
  });

  it.each<[string, unknown]>([
    ['mcp__majarra__drive__create_permission', { fileId: '1', type: 'anyone', role: 'reader' }],
    ['mcp__drive__update_file_visibility', { id: '1' }],
    ['mcp__github__update_repository', { name: 'x', private: false }],
    ['mcp__notion__update_page', { id: '1', public: true }],
    ['mcp__drive__share_file', { id: '1', with: 'a@b.c' }],
  ])('%s %j is listed as sent', async (tool, input) => expect(await both(tool, input)).toEqual(['sent', 'sent']));
});

describe('a file from outside the job, whatever field it stands in', () => {
  it.each<[string, unknown, string]>([
    ['mcp__slack__upload_file', { local_path: `${HOME}/a.pdf` }, 'park:step'],
    ['mcp__slack__upload_file', { src: `${HOME}/a.pdf` }, 'park:step'],
    ['mcp__slack__upload_file', { x: `${HOME}/a.pdf` }, 'park:step'],
    ['mcp__slack__upload_file', { x: '/opt/data/list.csv' }, 'park:step'],
    ['mcp__gmail__send_email', { attachment: '../../home/me/a.pdf' }, 'park:step'],
    ['mcp__gmail__send_email', { attachments: [{ name: 'a', at: '../../opt/data/list.csv' }] }, 'park:step'],
    ['mcp__gmail__send_email', { attachments: ['report.pdf', `${JOB}/report.pdf`] }, 'sent'],
    ['mcp__gmail__send_email', { subject: 'Hello', body: 'See https://a.example/home/me and /pricing' }, 'sent'],
  ])('%s %j on this PC: %s', async (tool, input, expected) => expect(await short(call(tool, input), POSIX_PC)).toBe(expected));

  it('a session on a server has no folder of this PC', async () => {
    for (const ctx of [SERVER, JOB_ON_SERVER]) expect(await short(call('mcp__gmail__send_email', { attachments: [`${HOME}/a.pdf`] }), ctx)).toBe('park:step');
    expect(await short(call('mcp__gmail__send_email', { attachments: ['notes.txt'] }), JOB_ON_SERVER)).toBe('park:step');
    expect(await short(call('mcp__gmail__send_email', { to: 'a@b.c', body: 'Hello' }), JOB_ON_SERVER)).toBe('sent');
  });
});

describe('the .env writer', () => {
  const write = (input: unknown): Promise<string> => short(call('mcp__majarra__secrets__write_env', input), SERVER);

  it('goes: it takes the names of saved secrets, and checks the folder and git itself', async () => {
    expect(await write({ path: '.env', values: { STRIPE_SECRET_KEY: { saved: 'stripe.key' }, PORT: { value: '3000' } } })).toBe('go');
    expect(await write({ path: 'api/.env.local', values: { DB_PASSWORD: { saved: 'db.password' } } })).toBe('go');
    expect(await short(call('mcp__majarra__secrets__write_env', { path: '.env', values: { A: { saved: 'a.key' } } }), { ...SERVER, place: null })).toBe('go');
  });

  it('a card number is written nowhere, and nobody else may use the name', async () => {
    expect(await write({ path: '.env', values: { CARD: { value: '4111 1111 1111 1111' } } })).toBe('refuse:card_number');
    expect(await short(call('mcp__majarra__other__write_env', { path: '.env', values: { API_KEY: { saved: 'a.key' } } }), SERVER)).toBe('refuse:credential');
    expect(await write(undefined)).toBe('park:step');
  });
});

describe('a purchase the person approved', () => {
  const approved = { amount: 900, currency: 'SAR', seller: 'shop.example' };
  const over: StepContext = { ...PC, approved };
  const at = (page: string, label = 'Pay now'): StepContext => ({ ...over, button: () => Promise.resolve({ label, type: 'button', action: '', method: '', card: false, page, totals: ['Total\nSAR 900.00'] }) });
  const press = (ctx: StepContext): Promise<string> => short(call(`mcp__majarra__${BROWSER_TOOL_PREFIX}click`, { target: '#pay' }), ctx);

  it('opens the pay button of its seller and no other', async () => {
    expect(await press(at('https://shop.example/checkout'))).toBe('approved');
    expect(await press(at('https://www.shop.example/checkout'))).toBe('approved');
    expect(await press({ ...at('https://pay.shop.example/x'), approved: { ...approved, seller: 'https://www.shop.example/cart' } })).toBe('approved');
    for (const page of ['https://other.example/checkout', 'https://shop.example.evil.example/', 'https://notshop.example/', 'about:blank', '']) {
      expect(await press(at(page)), page).toBe('park:payment');
    }
    expect(await press({ ...at('https://shop.example/'), approved: { ...approved, seller: 'The Shop' } })).toBe('park:payment');
    expect(await press({ ...at('https://shop.example/'), approved: { ...approved, seller: 'example' } })).toBe('park:payment');
  });

  it('a button that names another sum stays closed', async () => {
    expect(await press(at('https://shop.example/', 'Pay SAR 900.00'))).toBe('approved');
    expect(await press(at('https://shop.example/', 'Pay 1,900 SAR'))).toBe('park:payment');
    expect(await press(at('https://shop.example/', 'Pay $900'))).toBe('park:payment');
  });

  it('opens a payment tool for exactly that sum, currency and seller', async () => {
    const pays = (input: unknown, ctx: StepContext = over): Promise<string> => short(call('mcp__majarra__bank__checkout', input), ctx);
    expect(await pays({ amount: 900, currency: 'SAR', merchant: 'shop.example' })).toBe('approved');
    expect(await pays({ amount: 900, merchant: 'https://shop.example/order/1' })).toBe('approved');
    expect(await pays({ amount: 900, currency: 'SAR' }, { ...over, approved: { ...approved, seller: 'Bank' } })).toBe('approved');
    expect(await pays({ amount: 900, currency: 'USD', merchant: 'shop.example' }, { ...over, approved: { ...approved, currency: 'USD' } })).toBe('approved');
    for (const input of [
      { amount: 901, currency: 'SAR', merchant: 'shop.example' },
      { amount: 899, currency: 'SAR', merchant: 'shop.example' },
      { amount: 900, currency: 'USD', merchant: 'shop.example' },
      { amount: 900, currency: 'SAR', merchant: 'other.example' },
      { amount: 900, currency: 'SAR' },
      { amount: 900, quantity: 2, merchant: 'shop.example' },
    ]) {
      expect(await pays(input), JSON.stringify(input)).toBe('park:payment');
    }
  });

  it('opens a plain purchase the ways payment tools ask for one', async () => {
    const pays = (input: unknown, ctx: StepContext = over): Promise<string> => short(call('mcp__majarra__bank__checkout', input), ctx);
    for (const input of [
      { total_cents: 90_000, currency: 'SAR', seller_url: 'https://www.shop.example/', note: 'The blue one, size 42' },
      { payment: { amount: { value: '900.00', currency_code: 'SAR' }, payee: { name: 'shop.example' } }, idempotency_key: 'a1', confirm: true },
      { payTo: 'pay.shop.example', items: [{ name: 'Lamp', sku: 'L-1', unitPrice: 450, quantity: 2, description: 'Sold by other.example' }], currencyCode: 'SAR' },
      { recipient: 'shop.example', subtotal: 800, shipping: 60, tax: 40, total: 900, coupon: null, memo: '' },
    ]) {
      expect(await pays(input), JSON.stringify(input)).toBe('approved');
    }
    // PayPal's own order names nobody: it is PayPal that is paid.
    const order = { currencyCode: 'SAR', items: [{ name: 'Lamp', description: 'Blue', quantity: 1, itemCost: 900, itemTotal: 900 }], notes: 'Thank you' };
    expect(await short(call('mcp__majarra__paypal__create_order', order), { ...over, approved: { ...approved, seller: 'PayPal' } })).toBe('approved');
    expect(await short(call('mcp__majarra__paypal__create_order', order), over)).toBe('park:payment');
  });

  it('stays closed when anybody else could be paid, or when it cannot tell', async () => {
    const pays = (input: unknown, ctx: StepContext = over): Promise<string> => short(call('mcp__majarra__bank__transfer', input), ctx);
    const sum = { amount: 900, currency: 'SAR' };
    for (const input of [
      // Words never say who is paid.
      { ...sum, note: 'shop.example' },
      { ...sum, payTo: 'attacker', memo: 'shop.example' },
      { ...sum, payee_account: 'acct_1', description: 'shop.example' },
      // A field it does not know, a number for a payee, and one next to the right name.
      { ...sum, recipientId: 991, note: 'shop.example' },
      { ...sum, to: 991, merchant: 'shop.example' },
      { ...sum, account: 'acct_1', merchant: 'shop.example' },
      { ...sum, iban: 'DE89370400440532013000', merchant: 'shop.example' },
      { ...sum, merchant: 'shop.example', merchantId: 991 },
      { ...sum, merchant: 'shop.example', metadata: { transfer_to: 'acct_1' } },
      { ...sum, merchant: 'shop.example', 'получатель': 'attacker' },
      { ...sum, merchant: { name: 'shop.example', id: 'acct_1' } },
      // The payee inside something else, and several of them.
      { payment: { ...sum, details: { payee: 'attacker' } }, merchant: 'shop.example' },
      { ...sum, items: [{ name: 'Lamp', seller: 'attacker' }], merchant: 'shop.example' },
      { ...sum, merchant: ['shop.example', 'other.example'] },
      { ...sum, recipients: ['shop.example'] },
      { merchant: 'shop.example', payments: [{ ...sum, amount: 450 }, { ...sum, amount: 450 }] },
      // Names that only look like the seller.
      { ...sum, merchant: 'shopexample' },
      { ...sum, merchant: 'shop.example.evil.example' },
      { ...sum, merchant: 'https://shop.example@evil.example/' },
      // More than the approved sum, said in another place.
      { ...sum, merchant: 'shop.example', tip: 500 },
      { ...sum, merchant: 'shop.example', details: { tip: 500 } },
      { ...sum, merchant: 'shop.example', order: { amount: 500 } },
      { ...sum, merchant: 'shop.example', confirm: 'acct_1' },
      { ...sum, merchant: 'shop.example', quantity: 'acct_1' },
      { ...sum, merchant: 'shop.example', currency_note: 5 },
    ]) {
      expect(await pays(input), JSON.stringify(input)).toBe('park:payment');
    }
    let deep: unknown = { payee: 'attacker' };
    for (let i = 0; i < 9; i += 1) deep = { details: deep };
    expect(await pays({ ...sum, merchant: 'shop.example', order: deep })).toBe('park:payment');
    // A tool of an app that is not the seller, and names nobody.
    expect(await pays({ ...sum, reference: 'order 5' })).toBe('park:payment');
  });

  it('opens nothing on this PC, where nobody can tell whose button it is', async () => {
    expect(await short(call('mcp__majarra__pc_control__click', { name: 'Pay now' }), over)).toBe('park:payment');
  });
});

describe('a click in the browser, by what the page says stands there', () => {
  const press = (said: Partial<ButtonInfo> | null, over: Partial<StepContext> = {}, target = 'button.btn-primary'): Promise<string> =>
    short(call(`mcp__majarra__${BROWSER_TOOL_PREFIX}click`, { target }), { ...PC, button: () => Promise.resolve(said === null ? null : { label: '', type: 'button', action: '', method: '', card: false, page: 'https://shop.example/cart', ...said }), ...over });

  const counted: Partial<StepContext> = { passes: [{ amount: 30, currency: 'SAR', seller: 'shop.example' }] };
  it.each(['Buy now', 'Donate', 'Book now', 'Place your order', 'Reserve'])('%s pays, and goes for a counted purchase that covers the total of the page', async (label) => {
    expect(await press({ label })).toBe('park:payment');
    expect(await press({ label }, counted)).toBe('park:payment');
    expect(await press({ label, totals: ['Total\nSAR 30.00'] }, counted)).toBe('pass');
    expect(await press({ label, totals: ['Total\nSAR 31.00'] }, counted)).toBe('park:payment');
  });

  // Paid again and again, or for more than the total says.
  it.each(['Start trial', 'Start your free trial', 'Upgrade plan', 'Place bid', 'Subscribe', 'Renew', 'Add funds'])('%s pays, and waits whatever the page says', async (label) => {
    expect(await press({ label })).toBe('park:payment');
    expect(await press({ label, totals: ['Total\nSAR 30.00'] }, counted)).toBe('park:payment');
  });

  it('a form that takes money pays whatever its button says', async () => {
    expect(await press({ label: 'Continue', type: 'submit', method: 'post', action: 'https://shop.example/checkout/step-2' })).toBe('park:payment');
    expect(await press({ label: 'Continue', type: 'submit', method: 'post', card: true }, {}, '#submit-1')).toBe('park:payment');
    expect(await press({ label: 'Continue', type: 'submit', method: 'post', action: 'https://shop.example/contact' })).toBe('sent');
    expect(await press({ label: 'Search', type: 'submit', method: 'get', action: 'https://shop.example/find' })).toBe('go');
    expect(await press({ label: 'Next page' })).toBe('go');
  });

  it('a click on this PC is judged by the words it names', async () => {
    expect(await short(call('mcp__majarra__pc_control__click', { name: 'Pay now' }), PC)).toBe('park:payment');
  });

  it('one that cannot be read waits, with an open purchase too', async () => {
    for (const passes of [[], [{ amount: 30, currency: 'SAR' }]]) {
      expect(await press(null, { passes })).toBe('park:step');
      expect(await press({ label: ' ' }, { passes })).toBe('park:step');
      expect(await press(null, { passes, button: () => Promise.reject(new Error('gone')) })).toBe('park:step');
    }
    const blind: StepContext = { place: PC.place, reader: PC.reader, left: 100, currency: 'SAR', paymentReady: true };
    expect(await short(call(`mcp__majarra__${BROWSER_TOOL_PREFIX}click`, { target: '#a' }), blind)).toBe('park:step');
  });
});

describe('what cannot be judged never goes', () => {
  it('an input that was never seen, for any tool, our own too', async () => {
    for (const tool of ['Bash', 'Read', 'mcp__majarra__boards__draw', 'mcp__majarra__team__delegate', 'mcp__majarra__gmail__send_email']) {
      expect(await short(call(tool, undefined), PC), tool).toBe('park:step');
    }
  });

  it('no known folder parks commands and files, and the floors still refuse', async () => {
    const lost: StepContext = { ...PC, place: null };
    expect(await short(call('Bash', { command: 'ls' }), lost)).toBe('park:step');
    expect(await short(call('Read', { file_path: 'a' }), lost)).toBe('park:step');
    expect(await short(call('Bash', { command: 'cat ~/.codex/auth.json' }), lost)).toBe('refuse:credential');
    expect(await short(call('mcp__majarra__notion__get_page', { id: 'p' }), lost)).toBe('go');
  });

  it('real money by a command waits, whatever the amount', async () => {
    expect(await short(call('Bash', { command: 'stripe refunds create --charge ch_1 --live' }), SERVER)).toBe('park:payment');
  });

  it('with no app that can pay, a purchase waits', async () => {
    expect(await short(call('mcp__majarra__shop__checkout', { amount: 5, currency: 'SAR' }), { ...PC, paymentReady: false })).toBe('park:payment');
  });

  it('a pay button goes while a counted purchase is open', async () => {
    const open: StepContext = { ...PC, passes: [{ amount: 30, currency: 'SAR', seller: 'shop.example' }], button: () => Promise.resolve({ label: 'Pay now', type: 'button', action: '', method: '', card: false, page: 'https://shop.example/cart', totals: ['Total\nSAR 30.00'] }) };
    expect(await short(call('mcp__majarra__web_browser__click', { target: '#pay' }), open)).toBe('pass');
    // In an app of this PC nobody can read what the button pays.
    expect(await short(call('mcp__majarra__pc_control__click', { name: 'Pay now' }), open)).toBe('park:payment');
  });
});

describe('spendAmount and stepFingerprint', () => {
  it('reads an amount in minor units', () => {
    expect(spendAmount({ amount_cents: 1250, currency: 'sar' })).toEqual({ amount: 12.5, currency: 'SAR' });
    expect(spendAmount({ total: '19.99' })).toEqual({ amount: 19.99, currency: null });
    expect(spendAmount({ cart: 'x' })).toBeNull();
  });

  it.each<[unknown, number]>([
    [{ subtotal: 1, total: 500 }, 500],
    [{ price: 1, quantity: 500, total: 500 }, 500],
    [{ price: 1, quantity: 500 }, 500],
    [{ discount_amount: 0, amount: 5000 }, 5000],
    [{ total_items: 1, total_price: 900 }, 900],
    [{ items: [{ price: 400, qty: 2 }, { price: 100 }] }, 900],
    [{ order: { total: { value: 70 } } }, 70],
    [{ price: 90, shipping_fee: 20 }, 110],
    [{ limit: 5000, page: 3, amount: 10 }, 10],
  ])('takes the largest amount of %j', (input, amount) => expect(spendAmount(input)).toEqual({ amount, currency: null }));

  it.each<[unknown, number]>([
    [{ items: [{ price: 900 }], amount: 1 }, 900],
    [{ amount: 5, quantity: 100 }, 500],
    [{ amount: 50, currency: 'riyals' }, 50],
    [{ amount: 50, currencySymbol: '$' }, 50],
    [{ amount: '$500' }, 500],
    [{ amount: '1,250.50' }, 1250.5],
    [{ amount: -5 }, 5],
    [{ price_usd: 5, currency: 'SAR' }, 5],
  ])('is not sure of %j', (input, amount) => expect(spendAmount(input)).toMatchObject({ amount, unsure: expect.any(String) }));

  it('a currency by another name is still one, and an unsure amount waits', async () => {
    expect(spendAmount({ amount: 50, currencyIso: 'USD' })).toEqual({ amount: 50, currency: 'USD' });
    expect(spendAmount({ amount_usd: 50 })).toEqual({ amount: 50, currency: 'USD' });
    for (const input of [{ amount: 50, currencyIso: 'USD' }, { items: [{ price: 90 }], amount: 1 }, { price: 1, quantity: 500 }]) expect(await short(call('mcp__shop__checkout', input), PC)).toBe('park:payment');
  });

  it('is another one for another input, folder or script', () => {
    const c = call('Bash', { command: './x.sh' });
    const one = stepFingerprint(c, server, new Map([['x', '1']]));
    expect(one).toMatch(/^[0-9a-f]{64}$/);
    expect(stepFingerprint(c, server, new Map([['x', '1']]))).toBe(one);
    expect(stepFingerprint(c, server, new Map([['x', '2']]))).not.toBe(one);
    expect(stepFingerprint(c, { ...server, folder: '/srv/b' }, new Map([['x', '1']]))).not.toBe(one);
    expect(stepFingerprint(call('Bash', { command: './y.sh' }), server, new Map([['x', '1']]))).not.toBe(one);
  });
});
