import { describe, expect, it } from 'vitest';
import { IPC_CHANNEL_NAMES } from '../src/channels.js';
import { parseIpcRequest } from '../src/ipc.js';
import { CLAUDE_CODE_SKILLS_MAX, MEMORY_CHANNELS, MEMORY_IMPORT_MAX, MEMORY_TEXT_MAX, memoryFactSchema, memoryResponseSchemas } from '../src/memory.js';

/** P2-B3: memory over IPC. Requests are strict; scope and botId must agree. */
const ID = '6f1c2a4e-8b3d-4c5e-9f7a-1b2c3d4e5f60';

const fact = {
  id: ID,
  scope: 'bot',
  botId: 'bot-a',
  text: 'Deploys go out on Sundays',
  source: 'extracted',
  runId: 'run-1',
  createdAt: '2026-12-11T09:00:00.000Z',
  supersededBy: null,
};

const ok = (channel: string, payload: unknown) => parseIpcRequest(channel, payload).ok;

describe('memory.* channels (P2-B3)', () => {
  it('are allowlisted', () => {
    expect([...MEMORY_CHANNELS].sort()).toEqual([
      'memory.add',
      'memory.claudeCodeApply',
      'memory.claudeCodePick',
      'memory.forget',
      'memory.importApply',
      'memory.importPick',
      'memory.list',
      'memory.update',
    ]);
    for (const c of MEMORY_CHANNELS) expect(IPC_CHANNEL_NAMES).toContain(c);
  });

  it('memory.list takes a scope, a botId for bot scope only, and includeSuperseded', () => {
    expect(parseIpcRequest('memory.list', { scope: 'user' })).toEqual({
      ok: true,
      channel: 'memory.list',
      payload: { scope: 'user' },
    });
    expect(ok('memory.list', { scope: 'bot', botId: 'bot-a', includeSuperseded: true })).toBe(true);
    expect(ok('memory.list', { scope: 'bot' })).toBe(false);
    expect(ok('memory.list', { scope: 'user', botId: 'bot-a' })).toBe(false);
    expect(ok('memory.list', { scope: 'team' })).toBe(false);
    expect(ok('memory.list', { scope: 'user', includeSuperseded: 'yes' })).toBe(false);
    expect(ok('memory.list', { scope: 'user', extra: 1 })).toBe(false);
    expect(ok('memory.list', { scope: 'bot', botId: '' })).toBe(false);
    expect(ok('memory.list', { scope: 'bot', botId: 'x'.repeat(129) })).toBe(false);
    expect(ok('memory.list', null)).toBe(false);
  });

  it('memory.add takes text of 1..500 characters, trimmed', () => {
    expect(parseIpcRequest('memory.add', { scope: 'user', text: '  يسكن في الرياض ' })).toEqual({
      ok: true,
      channel: 'memory.add',
      payload: { scope: 'user', text: 'يسكن في الرياض' },
    });
    expect(ok('memory.add', { scope: 'bot', botId: 'bot-a', text: 'x' })).toBe(true);
    expect(ok('memory.add', { scope: 'user', text: 'x'.repeat(MEMORY_TEXT_MAX) })).toBe(true);
    expect(ok('memory.add', { scope: 'user', text: 'x'.repeat(MEMORY_TEXT_MAX + 1) })).toBe(false);
    expect(ok('memory.add', { scope: 'user', text: '   ' })).toBe(false);
    expect(ok('memory.add', { scope: 'user', text: 'x', botId: 'bot-a' })).toBe(false);
    expect(ok('memory.add', { scope: 'bot', text: 'x' })).toBe(false);
    // The renderer cannot claim a fact was extracted from a run.
    expect(ok('memory.add', { scope: 'user', text: 'x', source: 'extracted' })).toBe(false);
    expect(ok('memory.add', { scope: 'user', text: 'x', runId: 'run-1' })).toBe(false);
  });

  it('memory.update takes a fact id and the new text', () => {
    expect(ok('memory.update', { id: ID, text: 'new' })).toBe(true);
    expect(ok('memory.update', { id: 'nope', text: 'new' })).toBe(false);
    expect(ok('memory.update', { id: ID, text: '' })).toBe(false);
    expect(ok('memory.update', { id: ID, text: 'x'.repeat(MEMORY_TEXT_MAX + 1) })).toBe(false);
    expect(ok('memory.update', { id: ID, text: 'x', scope: 'user' })).toBe(false);
  });

  it('memory.forget takes a fact id only', () => {
    expect(ok('memory.forget', { id: ID })).toBe(true);
    expect(ok('memory.forget', { id: ID, all: true })).toBe(false);
    expect(ok('memory.forget', {})).toBe(false);
  });

  it('responses are strict', () => {
    expect(memoryFactSchema.safeParse(fact).success).toBe(true);
    expect(memoryFactSchema.safeParse({ ...fact, searchText: 'x' }).success).toBe(false);
    expect(memoryFactSchema.safeParse({ ...fact, text: 'x'.repeat(MEMORY_TEXT_MAX + 1) }).success).toBe(false);
    expect(memoryResponseSchemas['memory.list'].safeParse({ facts: [fact] }).success).toBe(true);
    expect(memoryResponseSchemas['memory.add'].safeParse({ fact }).success).toBe(true);
    expect(memoryResponseSchemas['memory.update'].safeParse({ fact }).success).toBe(true);
    expect(memoryResponseSchemas['memory.forget'].safeParse({ forgotten: true }).success).toBe(true);
    expect(memoryResponseSchemas['memory.forget'].safeParse({ forgotten: 1 }).success).toBe(false);
  });
});

describe('memory import over IPC (P12-M2)', () => {
  const preview = { id: ID, origin: 'chatgpt', items: ['Likes tea'], instructions: 1, tooLong: 0, more: 0 };
  it('memory.importPick takes nothing: the renderer never names a path', () => {
    expect(ok('memory.importPick', {})).toBe(true);
    expect(ok('memory.importPick', { path: 'C:/x.json' })).toBe(false);
  });

  it('memory.importApply names a preview and which facts, never their text', () => {
    expect(ok('memory.importApply', { scope: 'user', previewId: ID, picks: [0, 2] })).toBe(true);
    expect(ok('memory.importApply', { scope: 'bot', botId: 'bot-a', previewId: ID, picks: [0] })).toBe(true);
    expect(ok('memory.importApply', { scope: 'bot', previewId: ID, picks: [0] })).toBe(false);
    expect(ok('memory.importApply', { scope: 'user', botId: 'bot-a', previewId: ID, picks: [0] })).toBe(false);
    expect(ok('memory.importApply', { scope: 'user', previewId: ID, picks: [] })).toBe(false);
    expect(ok('memory.importApply', { scope: 'user', previewId: ID, picks: [MEMORY_IMPORT_MAX] })).toBe(false);
    expect(ok('memory.importApply', { scope: 'user', previewId: ID, picks: [1.5] })).toBe(false);
    expect(ok('memory.importApply', { scope: 'user', previewId: ID, picks: [0], texts: ['x'] })).toBe(false);
    expect(ok('memory.importApply', { scope: 'user', previewId: 'nope', picks: [0] })).toBe(false);
  });

  it('import responses are strict', () => {
    expect(memoryResponseSchemas['memory.importPick'].safeParse({ preview }).success).toBe(true);
    expect(memoryResponseSchemas['memory.importPick'].safeParse({ preview: null }).success).toBe(true);
    expect(memoryResponseSchemas['memory.importPick'].safeParse({ preview: { ...preview, tooLarge: true } }).success).toBe(true);
    expect(memoryResponseSchemas['memory.importPick'].safeParse({ preview: { ...preview, path: '/x' } }).success).toBe(false);
    expect(memoryResponseSchemas['memory.importApply'].safeParse({ added: 2 }).success).toBe(true);
    expect(memoryResponseSchemas['memory.importApply'].safeParse({ added: -1 }).success).toBe(false);
  });
});

describe('Claude Code import over IPC (P8-B7)', () => {
  const skill = { name: 'deploy', description: 'Deploy it.', body: 'Run the build.', dropped: ['allowed-tools'], otherFiles: 1, problem: null };
  const preview = {
    id: ID,
    folder: 'my-app',
    files: ['CLAUDE.md', '.claude/skills/deploy/SKILL.md'],
    facts: ['Uses pnpm'],
    instructions: 2,
    tooLong: 0,
    more: 0,
    links: 1,
    skills: [skill],
    skipped: 0,
    moreSkills: 0,
  };

  it('memory.claudeCodePick takes nothing: main opens its own folder dialog', () => {
    expect(ok('memory.claudeCodePick', {})).toBe(true);
    expect(ok('memory.claudeCodePick', { path: '/home/me/.claude' })).toBe(false);
  });

  it('memory.claudeCodeApply names a preview and which facts and skills, never their text', () => {
    expect(ok('memory.claudeCodeApply', { scope: 'user', previewId: ID, facts: [0], skills: [0, 3] })).toBe(true);
    expect(ok('memory.claudeCodeApply', { scope: 'bot', botId: 'bot-a', previewId: ID, facts: [], skills: [1] })).toBe(true);
    expect(ok('memory.claudeCodeApply', { scope: 'user', previewId: ID, facts: [], skills: [] })).toBe(false);
    expect(ok('memory.claudeCodeApply', { scope: 'user', previewId: ID, facts: [0], skills: [CLAUDE_CODE_SKILLS_MAX] })).toBe(false);
    expect(ok('memory.claudeCodeApply', { scope: 'user', previewId: ID, facts: [MEMORY_IMPORT_MAX], skills: [] })).toBe(false);
    expect(ok('memory.claudeCodeApply', { scope: 'user', previewId: ID, facts: [0], skills: [], body: 'x' })).toBe(false);
    expect(ok('memory.claudeCodeApply', { scope: 'bot', previewId: ID, facts: [0], skills: [] })).toBe(false);
  });

  it('Claude Code import responses are strict', () => {
    const pick = memoryResponseSchemas['memory.claudeCodePick'];
    expect(pick.safeParse({ preview }).success).toBe(true);
    expect(pick.safeParse({ preview: null }).success).toBe(true);
    expect(pick.safeParse({ preview: { ...preview, path: '/home/me' } }).success).toBe(false);
    expect(pick.safeParse({ preview: { ...preview, skills: [{ ...skill, problem: 'secret' }] } }).success).toBe(true);
    expect(pick.safeParse({ preview: { ...preview, skills: [{ ...skill, name: 'Bad Name' }] } }).success).toBe(false);
    expect(pick.safeParse({ preview: { ...preview, skills: [{ ...skill, allowedTools: ['Bash'] }] } }).success).toBe(false);
    const apply = memoryResponseSchemas['memory.claudeCodeApply'];
    expect(apply.safeParse({ facts: 1, skills: 1, refused: [] }).success).toBe(true);
    expect(apply.safeParse({ facts: 0, skills: 0, refused: [{ name: 'deploy', problem: 'too_many' }] }).success).toBe(true);
    expect(apply.safeParse({ facts: -1, skills: 0, refused: [] }).success).toBe(false);
  });
});
