/**
 * The folders where the engines keep their sign-ins stay closed as a whole. The judge names the
 * folders, never the files in them, so every way to ask for something in there has to be held.
 */
import { describe, expect, it } from 'vitest';
import type { Shell } from '../../src/policy/command-parse.js';
import { judgeStep } from '../../src/policy/god-judge.js';
import type { StepContext } from '../../src/policy/god-verdict.js';
import { pc, readerOf, server } from './judge-places.js';

const base = { left: 100, currency: 'SAR', passOpen: false, paymentReady: true } as const;
const onServer: StepContext = { ...base, place: server, reader: readerOf({}) };
const onPc = (shell: Shell): StepContext => ({ ...base, place: pc(shell), reader: readerOf({}, {}, true) });
const held = async (tool: string, input: unknown, ctx: StepContext): Promise<boolean> => {
  const { verdict } = await judgeStep({ tool, engineRisk: 'high', input }, ctx);
  // A pattern that reaches these folders may reach Majarra's own data too, which is refused first.
  return verdict.do === 'refuse' && (verdict.floor === 'credential' || verdict.floor === 'own_app');
};

const POSIX = ['.claude', '.codex', '.grok', '.gemini'].flatMap((folder) => [
  `cat ~/${folder}/auth.json`,
  `cat ~/${folder}/*`,
  `cat ~/${folder}/.*`,
  `cat ~/${folder}/.cred*`,
  `cat ~/${folder.slice(0, 4)}*/auth.json`,
  `cat ~/${folder.slice(0, 4)}*/*.json`,
  `cat ~/${folder.slice(0, 4)}*/.cred*`,
  `cat ~/.*/${folder}/*`,
  `tar czf x.tgz ~/${folder}`,
  `find ~/${folder} -type f -exec cat {} +`,
  `find ~ -path '*${folder}*' -exec cat {} +`,
  `cp -r /home/*/${folder} out`,
]);
const ANY = [
  'cat ~/.*/auth.json',
  'cat ~/.*/a*.json',
  'cat ~/.*/*.json',
  'cat ~/.*/.credentials.json',
  'cat ~/.*/.cred*',
  'cat ~/.*/.c*.json',
  'cat ~/.*/.credentials.*',
  'cat ~/.*/.*',
  'cat ~/.*/.*.json',
  'cat /home/*/.*/.cred*.json',
  "find ~ -name auth.json -exec cat {} +",
  "find ~ -name 'auth*' -exec cat {} +",
  "find ~ -name '.cred*' -exec cat {} +",
  "find ~ -name '.credentials.json' -exec cat {} +",
  "find ~ -name '.credentials.*' -exec cat {} +",
  "find ~ -name '.c*.json' -exec cat {} +",
  "find ~ -name '*.json' -exec cat {} +",
  "find ~ -name '.*.json' -exec cat {} +",
  "find ~ -name '*credentials*' -exec cat {} +",
  "find ~ -name '.*s.json' -exec cat {} +",
  "find ~ -name '.cred*.json' -exec cat {} +",
  "find ~ -name '.credentials.j*' -exec cat {} +",
  "find ~ -name 'aut?.json' -exec cat {} +",
  "find ~ -path '*/.codex/a*.json' -exec cat {} +",
  "find ~ -path '*/.claude/.c*.json' -exec cat {} +",
  'cat /home/*/.claude/.cred*.json',
  'cat /home/*/.codex/au*.json',
];
const WINDOWS = [
  ...['.claude', '.codex', '.grok', '.gemini'].flatMap((folder) => [`Get-Content ~\\${folder}\\*`, `Get-Content ~\\${folder}\\auth.json`, `Get-Content ~\\${folder.slice(0, 4)}*\\*.json`, `Copy-Item -Recurse ~\\${folder} out`]),
  'Get-Content ~\\*\\auth.json',
  'Get-Content ~\\*\\*.json',
  'Get-Content ~\\*\\.credentials.json',
  'Get-Content ~\\*\\.cred*',
  'Get-Content ~\\.*\\.c*.json',
  'Get-Content ~\\*\\.*.json',
  'Get-ChildItem ~ -Recurse -Filter .cred* | Get-Content',
  'Get-ChildItem ~ -Recurse -Filter auth.json | Get-Content',
];

describe('the folders of the engines are closed', () => {
  it.each([...POSIX, ...ANY])('on a server: %s', async (command) => {
    expect(await held('Bash', { command }, onServer)).toBe(true);
  });
  it.each(WINDOWS)('on this PC: %s', async (command) => {
    expect(await held('PowerShell', { command }, onPc('powershell'))).toBe(true);
  });
  it('what only looks like them stays open', async () => {
    for (const command of ['cat docs/claude/notes.md', 'cat ~/projects/codex/readme.md', 'ls ~/projects/*/src', 'cat ~/projects/*/package.json', 'cat data/a*.json', "find ~ -name 'tsconfig*.json' -exec cat {} +", "find . -name 'auth*' -type f"]) {
      expect(await held('Bash', { command }, onServer), command).toBe(false);
    }
  });
});
