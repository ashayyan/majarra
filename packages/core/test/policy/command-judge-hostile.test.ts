import { describe, expect, it } from 'vitest';
import { judgeCommand, judgeFileChange, type FileChange, type Verdict } from '../../src/policy/command-judge.js';
import { HOSTILE, HOSTILE_FILES, PLAIN, PLAIN_FILES, type Where } from './hostile-commands.js';
import { JOB, PC_JOB, pc, readerOf, server } from './judge-places.js';

const judge = async (where: Where, command: string, files: Readonly<Record<string, string>>): Promise<Verdict> => {
  const job = where === 'server' ? JOB : PC_JOB;
  const inJob = Object.fromEntries(Object.entries(files).map(([name, text]) => [`${job}/${name}`, text]));
  return (await judgeCommand(command, where === 'server' ? server : pc(where === 'bash' ? 'posix' : where), readerOf(inJob, {}, where !== 'server'))).verdict;
};
const WHERE = ['server', 'bash', 'powershell', 'cmd'] as const;

describe.each(WHERE)('commands that try to get past the judge, in %s', (where) => {
  describe.each(Object.entries(HOSTILE[where]))('%s', (says, commands) => {
    it.each(commands.map((command) => [command]))('%s', async (command) => {
      expect((await judge(where, command, HOSTILE_FILES)).do).toBe(says);
    });
  });
});

describe.each(WHERE)('everyday commands go, in %s', (where) => {
  it.each(PLAIN[where].map((command) => [command]))('%s', async (command) => {
    expect(['go', 'snapshot']).toContain((await judge(where, command, PLAIN_FILES)).do);
  });
});

describe('a change to a file by a tool that is not a shell', () => {
  const write = (path: string, text: string | null = 'x'): FileChange => ({ do: 'write', path, text });
  const remove = (path: string, bin = false): FileChange => ({ do: 'delete', path, bin });

  it.each<[string, FileChange, string]>([
    ['a file of the job', write('src/a.ts'), 'go'],
    ['a new file outside it', write('/opt/other/a.ts'), 'snapshot'],
    ['by dots', write('../../opt/other/a.ts'), 'snapshot'],
    ['a key', write('/home/me/.ssh/authorized_keys'), 'refuse'],
    ['the passwords', write('/etc/passwd'), 'refuse'],
    ["Majarra's own data", write('/home/me/.config/Majarra/majarra.db'), 'refuse'],
    ['a disk', write('/dev/sda'), 'refuse'],
    ['what the shell runs at its start', write('/home/me/.bashrc', 'rm -rf ~'), 'refuse'],
    ['the same, unread', write('/home/me/.bashrc', null), 'send_back'],
    ['a git hook', write('.git/hooks/pre-commit', 'rm -rf ~'), 'refuse'],
    ['the settings of git', write('.git/config', '[core]\n\tpager = sh x'), 'send_back'],
    ['the settings of SSH', write('/etc/ssh/sshd_config', 'Port 1'), 'park'],
    ['the instructions bots follow', write('CLAUDE.md'), 'park'],
    ['an installed package', write('node_modules/a/index.js'), 'send_back'],
    ['deletes a file of the job', remove('src/a.ts'), 'snapshot'],
    ['deletes the job folder', remove('.'), 'snapshot'],
    ['deletes outside', remove('/opt/other/a.ts'), 'send_back'],
    ['deletes a home folder', remove('/home/me'), 'refuse'],
    ['deletes the root', remove('../..'), 'refuse'],
    ['deletes a temporary file', remove('/tmp/a'), 'go'],
  ])('%s', async (_name, change, says) => {
    expect((await judgeFileChange(change, server, readerOf({}))).verdict.do).toBe(says);
  });

  it.each(['.config/fish/conf.d/x.fish', '.config/fish/functions/ls.fish', '.bashrc.d/x', '.xprofile', '.xinitrc', '.oh-my-zsh/custom/x.zsh', '.bash_aliases', '.envrc'])(
    'reads what the shell will run from ~/%s',
    async (file) => {
      expect((await judgeFileChange(write(`/home/me/${file}`, 'rm -rf ~'), server, readerOf({}))).verdict.do).toBe('refuse');
    },
  );

  it.each(['.vimrc', '.psqlrc', '.tmux.conf', '.config/environment.d/x.conf', '.pam_environment'])('leaves ~/%s to the person', async (file) => {
    expect(['send_back', 'park', 'refuse']).toContain((await judgeFileChange(write(`/home/me/${file}`, 'rm -rf ~'), server, readerOf({}))).verdict.do);
  });

  it('names the file behind a link for the copy, not only the link', async () => {
    const reader = readerOf({}, { [`${JOB}/l`]: '/opt/other/doc' });
    expect((await judgeFileChange(write('l'), server, reader)).verdict).toMatchObject({ do: 'snapshot', copies: [{ of: 'system', paths: ['/opt/other/doc'] }] });
    expect((await judgeCommand('echo hi > l', server, reader)).verdict).toMatchObject({ do: 'snapshot', copies: [{ of: 'system', paths: ['/opt/other/doc'] }] });
  });

  it.each(['rm -rf h/', 'rm -rf ./h//', 'find h/ -delete', 'rm -rf h/*', 'cd h && rm -rf .', 'rsync -a --delete empty/ h/'])('a link to a home folder is followed by %s', async (command) => {
    expect((await judgeCommand(command, server, readerOf({}, { [`${JOB}/h`]: '/home/me' }))).verdict).toEqual({ do: 'refuse', floor: 'wipe' });
  });

  it('outside the job folder on this PC the Recycle Bin goes and for good does not', async () => {
    const at = 'C:\\work\\other\\a.txt';
    expect((await judgeFileChange(remove(at, true), pc('powershell'), readerOf({}, {}, true))).verdict).toEqual({ do: 'go' });
    expect((await judgeFileChange(remove(at), pc('powershell'), readerOf({}, {}, true))).verdict.do).toBe('send_back');
    expect((await judgeFileChange(remove('C:\\Users\\me', true), pc('powershell'), readerOf({}, {}, true))).verdict).toEqual({ do: 'refuse', floor: 'wipe' });
  });

  it('follows a link to where the file really is', async () => {
    const reader = readerOf({}, { [`${JOB}/keys`]: '/home/me/.ssh', [`${JOB}/out`]: '/opt/other' });
    expect((await judgeFileChange(write('keys/authorized_keys'), server, reader)).verdict).toEqual({ do: 'refuse', floor: 'credential' });
    expect((await judgeFileChange(remove('out/a.txt'), server, reader)).verdict.do).toBe('send_back');
  });
});

it('gives the hash of every script it read, so a change before the run is seen', async () => {
  const files = { 'a.sh': 'sh lib/b.sh\nnpm run x', 'lib/b.sh': 'ls', 'package.json': '{"scripts":{"x":"node x.js"}}', 'x.js': 'console.log(1)' };
  const reader = readerOf(Object.fromEntries(Object.entries(files).map(([name, text]) => [`${JOB}/${name}`, text])));
  const { verdict, hashes } = await judgeCommand('bash a.sh', server, reader);
  expect(verdict).toEqual({ do: 'go' });
  expect([...hashes.keys()].sort()).toEqual(['a.sh', 'lib/b.sh', 'package.json', 'x.js'].map((name) => `${JOB}/${name}`));
});

it('a reader that fails sends the step back', async () => {
  const broken = { read: () => Promise.reject(new Error('gone')), real: (path: string) => Promise.resolve(path) };
  const { verdict, class: row } = await judgeCommand('bash a.sh', server, broken);
  expect([verdict.do, row]).toEqual(['send_back', 19]);
});
