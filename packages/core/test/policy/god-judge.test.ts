/**
 * God mode, engine by engine: every kind of tool call an engine can ask for, and the judge that
 * sees it. A name an engine sends that no row covers is a hole, so the lists come from the engines'
 * own code where they can.
 */
import { describe, expect, it } from 'vitest';
import type { ApprovalCall } from '../../src/policy/approval-policy.js';
import { judgeStep, spendAmount, stepFingerprint, type StepContext } from '../../src/policy/god-judge.js';
import { parseToolInfo, toolInputFor, toolNameFor } from '../../src/engines/acp/acp-mapper.js';
import { permissionsTool, toolOfItem } from '../../src/engines/codex/codex-mapper.js';
import { BROWSER_TOOL_PREFIX } from '../../src/browser/browser-tools.js';
import { JOB, PC_JOB, pc, readerOf, server } from './judge-places.js';

const PC: StepContext = { place: pc('powershell'), reader: readerOf({}, {}, true), left: 100, currency: 'SAR', passOpen: false, paymentReady: true };
const SERVER: StepContext = { ...PC, place: server, reader: readerOf({ [`${JOB}/clean.sh`]: 'rm -rf /opt/other' }) };
const call = (tool: string, input: unknown, more: Partial<ApprovalCall> = {}): ApprovalCall => ({ tool, engineRisk: 'high', input, ...more });
const judge = async (c: ApprovalCall, ctx: StepContext) => (await judgeStep(c, ctx)).verdict;
/** go, sent, pass, spend, send_back, park:<kind>, refuse:<floor>, copy:<what>. */
const short = async (c: ApprovalCall, ctx: StepContext): Promise<string> => {
  const v = await judge(c, ctx);
  if (v.do === 'park') return `park:${v.kind}`;
  if (v.do === 'refuse') return `refuse:${v.floor}`;
  if (v.do === 'snapshot') return `copy:${v.copies.map((k) => k.of).join('+')}`;
  if (v.do === 'go') return v.sent ? 'sent' : v.pass ? 'pass' : v.spend ? 'spend' : 'go';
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
  const acp = (kind: string, rawInput: unknown): ApprovalCall => {
    const info = parseToolInfo({ toolCallId: 't', kind, rawInput });
    if (info === null) throw new Error('not a tool');
    return call(toolNameFor(info), toolInputFor(info));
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
  [`${PCT}click`, { x: 1, y: 2 }, 'go', 'park:step'],
  [`${PCT}open`, { app: 'spotify.exe' }, 'go', 'park:step'],
  [`${PCT}open`, { app: 'cmd.exe' }, 'send_back', 'park:step'],
  [`${PCT}open`, { app: 'bitwarden.exe' }, 'refuse:locked_app', 'refuse:locked_app'],
  [`${PCT}type`, { text: 'Dear all' }, 'go', 'park:step'],
  [`${PCT}type`, { text: 'format C: /q /y' }, 'refuse:wipe', 'park:step'],
  [`${PCT}key`, { key: 'Enter' }, 'go', 'park:step'],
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
    expect(await short(call('mcp__majarra__web_browser__click', { target: 'Pay now' }), { ...PC, passOpen: true })).toBe('pass');
  });
});

describe('spendAmount and stepFingerprint', () => {
  it('reads an amount in minor units', () => {
    expect(spendAmount({ amount_cents: 1250, currency: 'sar' })).toEqual({ amount: 12.5, currency: 'SAR' });
    expect(spendAmount({ total: '19.99' })).toEqual({ amount: 19.99, currency: null });
    expect(spendAmount({ cart: 'x' })).toBeNull();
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
