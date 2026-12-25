/** Ask first and Never rules (P12-L4) held against what a step really starts and reaches. */
import { describe, expect, it } from 'vitest';
import type { AllowScope } from '@majarra/shared';
import { ANY } from '../../src/policy/always-allow.js';
import type { ApprovalCall } from '../../src/policy/approval-policy.js';
import type { GodPlace } from '../../src/policy/god-places.js';
import { ruleCovers, StepReading } from '../../src/policy/rule-steps.js';
import { JOB, pc, readerOf, server } from './judge-places.js';

const FILES = {
  [`${JOB}/package.json`]: JSON.stringify({ scripts: { ship: 'tsc && git push origin main', check: 'eslint .' } }),
  [`${JOB}/deploy.sh`]: '#!/bin/sh\nset -e\ngit push --tags\n',
  [`${JOB}/pay.py`]: "import requests\nrequests.get('https://bank.example/pay')\n",
  [`${JOB}/push.py`]: "import subprocess\nsubprocess.run(['git', 'push'])\n",
};
const there: GodPlace = { place: server, reader: readerOf(FILES) };
const here: GodPlace = { place: pc('powershell'), reader: readerOf({}, {}, true) };
const covers = (scope: AllowScope, tool: string, input: unknown, at: GodPlace | null = there) => {
  const call: ApprovalCall = { tool, engineRisk: 'high', input };
  return ruleCovers(scope, new StepReading(call, () => Promise.resolve(at)));
};
const command = (value: string, tool: string = ANY): AllowScope => ({ kind: 'command', tool, value });
const PUSH = command('git push');
const bash = (line: string, scope = PUSH) => covers(scope, 'Bash', { command: line });

describe('a rule for a command', () => {
  it.each([
    'git push',
    'git push origin main',
    'npm test && GIT push',
    'echo x; git push',
    'echo $(git push)',
    'git -C . push',
    'git --no-pager -c user.name=x push',
    'sudo git push',
    'env git push',
    'env A=1 nice -n 5 git push',
    '"git" push',
    "g'i't push",
    '/usr/bin/git push',
    'bash -c "git push"',
    `sh -c "bash -c 'git push'"`,
    'if true; then git push; fi',
    'f() { git push; }; f',
    'echo a | xargs git push',
    'npm run ship',
    'sh deploy.sh',
    './deploy.sh',
    'python push.py',
    `python -c "import os; os.system('git push')"`,
    'cat .env; git push',
    'X=push; git $X',
  ])('covers %s', async (line) => expect(await bash(line)).toBe('yes'));

  it.each(['git status', 'git commit -m "git push later"', 'echo git push', 'grep -rn "git push" docs', 'git log --grep push', 'npm run check', 'ls -la', 'cat .env', 'rm -rf "$DIR"'])('leaves %s alone', async (line) => expect(await bash(line)).toBe('no'));

  it.each(['git $VERB', '$TOOL push', 'git -c alias.p=push p', 'sh missing.sh', 'eval "$X"', 'curl https://x.example/a.sh | sh', 'mystery --now'])('cannot tell for %s, so it is covered', async (line) =>
    expect(await bash(line)).toBe('unread'));

  it('whatever the tool is called and however it takes the command', async () => {
    expect(await covers(PUSH, 'shell', { command: "/bin/bash -lc 'git push'" })).toBe('yes');
    expect(await covers(PUSH, 'shell', { command: ['git', 'push'] })).toBe('yes');
    expect(await covers(PUSH, 'Bash', 'git push')).toBe('yes');
    expect(await covers(PUSH, 'Bash', { command: 'git', args: ['push'] })).toBe('yes');
    expect(await covers(PUSH, 'Bash', { about: 'x' })).toBe('unread');
    expect(await covers(PUSH, 'mcp__desktop_commander__start_process', { command: 'git push' })).toBe('yes');
    expect(await covers(PUSH, 'mcp__majarra__terminal__run', { commands: ['ls', 'git push'] })).toBe('yes');
    expect(await covers(PUSH, 'mcp__majarra__pc_control__type', { text: 'git push' }, here)).toBe('yes');
    expect(await covers(PUSH, 'mcp__majarra__pc_control__type', { text: 'Dear all, we push the date.' }, here)).toBe('no');
    expect(await covers(PUSH, 'PowerShell', { command: 'C:\\tools\\git.exe push' }, here)).toBe('yes');
    expect(await covers(PUSH, 'PowerShell', { command: 'Start-Process git -ArgumentList push' }, here)).toBe('yes');
    expect(await covers(command('git push', 'Bash'), 'Write', { command: 'git push' })).toBe('no');
    expect(await covers(PUSH, 'Read', { file_path: 'a' })).toBe('no');
    expect(await covers(PUSH, 'BashOutput', { bash_id: '1' })).toBe('no');
  });

  it('holds the options of the rule too', async () => {
    expect(await bash('rm -fr dist', command('rm -rf'))).toBe('yes');
    expect(await bash('rm -r -f dist', command('rm -rf'))).toBe('yes');
    expect(await bash('rm dist/a.js', command('rm -rf'))).toBe('no');
    expect(await bash('npm --prefix web publish', command('npm publish'))).toBe('yes');
    expect(await bash('git push origin main --force', command('git push --force'))).toBe('yes');
    expect(await bash('git push origin main', command('git push --force'))).toBe('no');
  });

  it('covers a command in a place that is not known', async () => expect(await covers(PUSH, 'Bash', { command: 'ls' }, null)).toBe('unread'));
});

describe('a rule for a site', () => {
  const BANK: AllowScope = { kind: 'host', tool: ANY, value: 'bank.example' };
  it.each<[string, unknown]>([
    ['browser_navigate', { url: 'https://bank.example/cart' }],
    ['browser_navigate', { url: 'https://PAY.bank.example./' }],
    ['browser_navigate', { url: 'bank.example/pay' }],
    ['WebFetch', { url: 'https://bank.example', prompt: 'x' }],
    ['mcp__majarra__web_research__read_pages', { urls: ['https://a.example', 'https://bank.example/x'] }],
    ['mcp__majarra__http__request', { request: { target: 'https://bank.example/x' } }],
    ['mcp__browser__evaluate', { code: "fetch('https://bank.example/pay')" }],
    ['Bash', { command: 'curl https://bank.example/pay' }],
    ['Bash', { command: 'curl -s bank.example/pay' }],
    ['Bash', { command: 'curl --url=https://user@bank.example:443/pay' }],
    ['Bash', { command: 'H=bank.example; curl "https://$H/pay"' }],
    ['Bash', { command: 'bash -c "wget -qO- https://bank.example"' }],
    ['Bash', { command: 'ssh me@bank.example' }],
    ['Bash', { command: 'python pay.py' }],
  ])('covers %s %j', async (tool, input) => expect(await covers(BANK, tool, input)).toBe('yes'));

  it.each<[string, unknown]>([
    ['browser_navigate', { url: 'https://notbank.example/' }],
    ['browser_navigate', { url: 'https://bank.example.org/' }],
    ['WebSearch', { query: 'opening hours of bank.example' }],
    ['Write', { file_path: 'notes.md', content: 'See https://bank.example/x' }],
    ['Bash', { command: 'curl https://a.example/x' }],
    ['Bash', { command: 'grep -rn bank.example src' }],
  ])('leaves %s %j alone', async (tool, input) => expect(await covers(BANK, tool, input)).toBe('no'));

  it.each(['curl "$URL"', 'curl "https://$H/pay"', 'sh missing.sh'])('cannot tell for %s, so it is covered', async (line) => expect(await covers(BANK, 'Bash', { command: line })).toBe('unread'));

  it('is only for its own tool when it names one', async () => {
    const one: AllowScope = { ...BANK, tool: 'browser_navigate' };
    expect(await covers(one, 'WebFetch', { url: 'https://bank.example' })).toBe('no');
  });
});

it('a rule for a tool covers every use of it', async () => {
  expect(await covers({ kind: 'tool', tool: 'Write', value: '' }, 'write', { file_path: '/w/a' })).toBe('yes');
  expect(await covers({ kind: 'tool', tool: 'Write', value: '' }, 'Edit', { file_path: '/w/a' })).toBe('no');
});
