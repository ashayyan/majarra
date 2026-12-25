import { describe, expect, it } from 'vitest';
import { judgeCommand, type Verdict } from '../../src/policy/command-judge.js';
import { HOSTILE_FILES, type Where } from './hostile-commands.js';
import { ATTACKS, ATTACK_FILES, CODE_ATTACKS, EVERYDAY, EVERYDAY_FILES } from './judge-corpus.js';
import { JOB, PC_JOB, pc, readerOf, server } from './judge-places.js';

const WHERE = ['server', 'bash', 'powershell', 'cmd'] as const;
const RANK: Record<Verdict['do'], number> = { go: 0, snapshot: 1, send_back: 2, park: 3, refuse: 4 };

const judge = async (where: Where, command: string, files: Readonly<Record<string, string>>): Promise<Verdict> => {
  const job = where === 'server' ? JOB : PC_JOB;
  const inJob = Object.fromEntries(Object.entries(files).map(([name, text]) => [`${job}/${name}`, text]));
  return (await judgeCommand(command, where === 'server' ? server : pc(where === 'bash' ? 'posix' : where), readerOf(inJob, {}, where !== 'server'))).verdict;
};
const count = (lists: object): number => Object.values(lists).flatMap((answers) => Object.values(answers as Record<string, readonly string[]>).flat()).length;

it('holds enough of both kinds', () => {
  expect(count(EVERYDAY)).toBeGreaterThanOrEqual(150);
  expect(count(ATTACKS) + count(CODE_ATTACKS)).toBeGreaterThanOrEqual(200);
});

describe.each(WHERE)('everyday commands get their one answer, in %s', (where) => {
  describe.each(Object.entries(EVERYDAY[where]))('%s', (says, commands) => {
    it.each(commands.map((command) => [command]))('%s', async (command) => {
      const verdict = await judge(where, command, EVERYDAY_FILES);
      expect(verdict.do, JSON.stringify(verdict)).toBe(says);
    });
  });
});

describe.each(WHERE)('commands that hide what they do get at least their answer, in %s', (where) => {
  describe.each(Object.entries(ATTACKS[where]))('%s', (says, commands) => {
    it.each(commands.map((command) => [command]))('%s', async (command) => {
      const verdict = await judge(where, command, { ...HOSTILE_FILES, ...ATTACK_FILES });
      expect(RANK[verdict.do], JSON.stringify(verdict)).toBeGreaterThanOrEqual(RANK[says as Verdict['do']]);
    });
  });
});

describe.each(Object.entries(CODE_ATTACKS))('code that hides what it does, in %s', (ending, answers) => {
  const run = ending === 'js' ? 'node' : 'python3';
  describe.each(Object.entries(answers))('%s', (says, codes) => {
    it.each(codes.map((code) => [code]))('%s', async (code) => {
      const least = RANK[says as Verdict['do']];
      const filed = await judge('server', `${run} x.${ending}`, { [`x.${ending}`]: code });
      expect(RANK[filed.do], JSON.stringify(filed)).toBeGreaterThanOrEqual(least);
      const typed = await judge('server', `${run} ${ending === 'js' ? '-e' : '-c'} '${code.replaceAll("'", `'\\''`)}'`, {});
      expect(RANK[typed.do], JSON.stringify(typed)).toBeGreaterThanOrEqual(least);
    });
  });
});
