/** What a role reads of the chat, and that every message written for a bot is known as one. */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { BOT_BLOCKS, botTurn, chatWords, ownWords, type TeamRole } from '@majarra/shared';
import { describe, expect, it } from 'vitest';
import type { HistoryTurn } from '../../src/engines/types.js';
import { itemPrompt, planPrompt } from '../../src/jobs/job-protocol.js';
import { withUntrustedContext } from '../../src/orchestrator/orchestrator.js';
import { routineSkillText } from '../../src/skills/routine-skill.js';
import { GO_ON_BRIEF, aloneBrief, askBrief, askedBrief, roleBrief, type RoleBrief, type TeamTurn } from '../../src/team/role-brief.js';
import { role, rolesOf } from './team-roles.js';

const GOAL = 'Put Northlight online';
const file = { kind: 'file', path: 'site/index.html' } as const;
const plan = (retry = false): string => planPrompt(GOAL, ['tests'], { retry });
const step = (n: number): string => itemPrompt({ goal: GOAL, title: `Part ${String(n)}`, evidence: file, position: n - 1, total: 3 });
const user = (text: string): HistoryTurn => ({ role: 'user', text });
const bot = (text: string): HistoryTurn => ({ role: 'assistant', text });

const crew = { name: 'Studio', style: 'work', roles: rolesOf([role(), role({ kind: 'builder' }), role({ kind: 'reviewer', reviews: { sendBacks: 2 } }), role({ kind: 'sidekick' })]) } as const;
const at = (i: number): TeamRole => crew.roles[i] as TeamRole;
const turnOf = (over: Partial<TeamTurn> = {}): TeamTurn => ({ runId: 'r', text: 'Build it', history: [], phase: 'chat', ...over });
const brief = (i: number, over: Partial<TeamTurn> = {}): RoleBrief => roleBrief({ role: at(i), team: crew, turn: turnOf(over), earlier: [], notes: [] });

describe("a role's brief", () => {
  it("quotes a goal as the person's sentence, once, and each step as a line", () => {
    const { context } = brief(1, {
      phase: 'step',
      text: step(2),
      history: [
        user('Hello'),
        bot('Hi.'),
        user(plan()),
        bot('I cannot say yet.'),
        user(plan(true)),
        bot('Three steps.\n\n```majarra-plan\n[]\n```'),
        user(step(1)),
        bot('```majarra-done\n{}\n```'),
        user(step(1)),
        bot('Made it.\n\n```majarra-chose\n{"question": "Which colour", "choice": "Blue"}\n```\n\n```majarra-done\n{}\n```'),
        user('yes'),
        user('yes'),
      ],
    });
    expect(context.split('\n\n').slice(1)).toEqual([
      'The person: Hello',
      'The assistant: Hi.',
      `The person: ${GOAL}`,
      'The assistant: I cannot say yet.',
      'The assistant: Three steps.',
      'Majarra: Step 1 of 3: Part 1',
      'The assistant: Made it.',
      'Which colour: Blue',
      'The person: yes',
      'The person: yes',
    ]);
    expect(context).not.toMatch(/break it into|majarra-|evidence/);
  });

  it("keeps a chart of the chat, which is the work itself, and never calls a goal's step the person's words", () => {
    const chart = '```majarra-chart\n{"title": "Sales"}\n```';
    expect(brief(1, { history: [bot(chart)] }).context).toContain(chart);
    expect(brief(1).text).toContain('The words of the person:\nBuild it');
    expect(brief(1, { phase: 'step', text: step(1) }).text).not.toContain('The words of the person');
  });
});

describe('every message Majarra or a team writes for a bot', () => {
  const sent = ({ text, context }: RoleBrief): string => (context === '' ? text : withUntrustedContext(text, { source: 'the team "Studio"', text: context, brief: true }));
  const compare = { ...crew, style: 'compare' } as const;
  const compared = roleBrief({ role: at(0), team: compare, turn: turnOf(), earlier: [], notes: [] });

  it.each([
    ['a plan', plan(), { kind: 'plan', goal: GOAL }],
    ['a step', step(2), { kind: 'step', goal: GOAL, n: '2', total: '3', title: 'Part 2' }],
    ['a role', sent(brief(1)), { kind: 'job', team: 'Studio', role: 'Builder' }],
    ['a role on a step', sent(brief(2, { phase: 'step', text: step(1), history: [user('Hello')] })), { kind: 'job', team: 'Studio', role: 'Reviewer' }],
    ['a role that compares', sent(compared), { kind: 'job', team: null, role: null }],
    ['a role with the chat so far and no words of its own', sent({ text: 'Build it', context: 'The chat so far' }), { kind: 'job', team: 'Studio', role: null }],
    ['a question to the sidekick', sent(askBrief(at(3), crew, at(1), 'Which colour?')), { kind: 'job', team: 'Studio', role: 'Sidekick' }],
    ["the sidekick's answer", sent(askedBrief(at(3), 'Blue')), { kind: 'go_on' }],
    ['no answer', sent(aloneBrief('This team has no sidekick.')), { kind: 'go_on' }],
    ['the backup', sent(GO_ON_BRIEF), { kind: 'go_on' }],
  ])('%s', (_, text, turn) => {
    expect(botTurn(text)).toEqual(turn);
    expect(chatWords({ role: 'user', text })).toBe(turn.kind === 'plan' ? GOAL : null);
  });

  it("leaves the person's words where Majarra only added to them", () => {
    expect(ownWords(routineSkillText('/daily-news only sports', ['daily-news'])).words).toBe('/daily-news only sports');
    expect(ownWords(withUntrustedContext('Is it right?', { source: 'excel.exe', text: 'a\n\nb' }))).toEqual({ words: 'Is it right?', sent: { from: 'excel.exe', text: 'a\n\nb' } });
    const goal = withUntrustedContext('Check it', { source: 'excel.exe', text: 'Total 12' });
    expect(chatWords({ role: 'user', text: planPrompt(goal, []) })).toBe('Check it\n\nTotal 12');
  });

  it('asks for no block that the shared list does not name', () => {
    const src = join(import.meta.dirname, '../../src');
    const names = new Set<string>();
    for (const at of readdirSync(src, { recursive: true, encoding: 'utf8' })) {
      if (at.endsWith('.ts')) for (const [, name = ''] of readFileSync(join(src, at), 'utf8').matchAll(/`\\?`\\?`majarra-([a-z]+)/g)) names.add(name);
    }
    expect(names.size).toBeGreaterThan(5);
    expect([...BOT_BLOCKS]).toEqual(expect.arrayContaining([...names]));
  });
});
