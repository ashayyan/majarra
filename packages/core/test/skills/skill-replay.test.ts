/**
 * P8-B3: verify before keep. A proposed skill is replayed, as a dry run, against the run it was
 * learned from and the tools its bot has now; one that fails is dropped. Nothing runs a tool.
 */
import { describe, expect, it } from 'vitest';
import { dryRunSkill, rememberListedTools, toolsNamedIn } from '../../src/skills/skill-replay.js';

const NOTION = 'mcp__majarra__notion__search';
const SHEET = 'mcp__majarra__sheets__append';

describe('skill dry-run replay (P8-B3)', () => {
  it('passes when every step the run took is still a tool the bot has', () => {
    const r = dryRunSkill({
      steps: '1. Search `notion__search` for the notes.\n2. Read them.',
      recorded: [
        { tool: NOTION, status: 'done' },
        { tool: 'Read', status: 'done' },
      ],
      available: new Set([NOTION]),
    });
    expect(r).toEqual({ ok: true, steps: 2 });
  });

  it('passes a skill with no tools at all, even when the bot’s tools are unknown', () => {
    expect(dryRunSkill({ steps: '1. Write short bullets.', recorded: [], available: null })).toEqual({ ok: true, steps: 0 });
  });

  it('fails when the bot no longer has a tool the run used', () => {
    const r = dryRunSkill({ steps: '1. Append the row.', recorded: [{ tool: SHEET, status: 'done' }], available: new Set([NOTION]) });
    expect(r).toEqual({ ok: false, problem: 'tool_gone', tool: SHEET });
  });

  it('fails when the steps name a tool the bot does not have', () => {
    const r = dryRunSkill({ steps: 'Then call mcp__majarra__gmail__send to mail it.', recorded: [], available: new Set([NOTION]) });
    expect(r).toEqual({ ok: false, problem: 'unknown_tool', tool: 'mcp__majarra__gmail__send' });
  });

  it('fails when the steps lead to a step the person refused in that run', () => {
    const r = dryRunSkill({
      steps: '1. Run `Bash` to clean the folder.',
      recorded: [{ tool: 'Bash', status: 'denied' }],
      available: new Set(),
    });
    expect(r).toEqual({ ok: false, problem: 'refused', tool: 'Bash' });
  });

  it('fails closed when it has bridge tools to check but cannot see the bot’s tools', () => {
    expect(dryRunSkill({ steps: 's', recorded: [{ tool: NOTION, status: 'done' }], available: null })).toEqual({
      ok: false,
      problem: 'tools_unknown',
      tool: NOTION,
    });
  });

  it('ignores steps that never ran (errors, waits) and built-in engine tools', () => {
    const r = dryRunSkill({
      steps: 'Use Read and Grep.',
      recorded: [
        { tool: SHEET, status: 'error' },
        { tool: SHEET, status: 'pending' },
        { tool: 'Grep', status: 'done' },
      ],
      available: new Set(),
    });
    expect(r).toEqual({ ok: true, steps: 1 });
  });

  it('finds tool names written in full, short in backticks, or as a recorded name in backticks', () => {
    expect(toolsNamedIn('Call mcp__majarra__a__b, then `notion__search` and `Bash`; not Bash.', new Set(['Bash']))).toEqual([
      'mcp__majarra__a__b',
      'mcp__majarra__notion__search',
      'Bash',
    ]);
  });
});

describe('tools a chat was offered (P8-B3)', () => {
  it('remembers each chat’s bridge tools under the names the bot calls them by', async () => {
    let names = ['notion__search', 'skills__use'];
    const listed = rememberListedTools({
      list: () => Promise.resolve(names.map((name) => ({ name, description: '', inputSchema: {} }))),
      call: () => Promise.resolve({ text: '', isError: false }),
    });
    expect(listed.namesFor('t1')).toBeNull();
    await listed.tools.list({ threadId: 't1' });
    expect([...(listed.namesFor('t1') ?? [])]).toEqual(['mcp__majarra__notion__search', 'mcp__majarra__skills__use']);
    // A list with no chat remembers nothing.
    await listed.tools.list();
    names = ['skills__use'];
    expect(listed.namesFor('t1')?.has('mcp__majarra__notion__search')).toBe(true);
    await listed.refresh('t1');
    expect(listed.namesFor('t1')?.has('mcp__majarra__notion__search')).toBe(false);
  });

  it('a failing list leaves the chat unknown', async () => {
    const listed = rememberListedTools({ list: () => Promise.reject(new Error('down')), call: () => Promise.resolve({ text: '', isError: true }) });
    await listed.refresh('t1');
    expect(listed.namesFor('t1')).toBeNull();
  });
});
