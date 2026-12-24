/** What a file change of Codex becomes: the judge, the card and the floors all read this. */
import { describe, expect, it } from 'vitest';
import { toolOfItem } from '../../src/engines/codex/codex-mapper.js';
import { floorFor } from '../../src/policy/approval-policy.js';
import { mayBeLowRisk } from '../../src/policy/low-risk.js';
import { DEFAULT_YES_RULES } from '@majarra/shared';

const change = (...changes: unknown[]) => {
  const tool = toolOfItem({ id: 'i', type: 'fileChange', changes });
  if (tool === null) throw new Error('not a tool');
  return tool;
};
const call = (...changes: unknown[]) => {
  const { name, input } = change(...changes);
  return { tool: name, engineRisk: 'high', input } as const;
};

describe('a file change of Codex', () => {
  it('says what happens to each file', () => {
    const tool = change(
      { path: '/w/new.ts', kind: { type: 'add' }, diff: 'x' },
      { path: '/w/a.ts', kind: { type: 'update', move_path: null }, diff: 'x' },
      { path: '/w/old.ts', kind: { type: 'delete' }, diff: 'x' },
      { path: '/w/b.ts', kind: { type: 'update', move_path: '/w/c.ts' }, diff: 'x' },
    );
    expect(tool.input).toEqual({
      changes: [
        { path: '/w/new.ts', kind: 'add' },
        { path: '/w/a.ts', kind: 'update' },
        { path: '/w/old.ts', kind: 'delete' },
        { path: '/w/b.ts', kind: 'update' },
        { path: '/w/c.ts', kind: 'move' },
      ],
    });
    expect(tool.summary).toBe('Edit /w/new.ts, /w/a.ts. Delete /w/old.ts. Move /w/b.ts to /w/c.ts');
  });

  it('reads the older shapes, where the kind is a word or missing', () => {
    expect(change({ path: '/w/a', kind: 'delete' })).toMatchObject({ input: { changes: [{ path: '/w/a', kind: 'delete' }] }, summary: 'Delete /w/a' });
    expect(change({ path: '/w/a' })).toMatchObject({ input: { changes: [{ path: '/w/a' }] }, summary: 'Edit /w/a' });
    expect(change()).toMatchObject({ input: { changes: [] }, summary: 'Edit files' });
  });

  it('a move out of the folder hits the floor its target hits', () => {
    const to = (move_path: string) => floorFor(call({ path: '/w/a.txt', kind: { type: 'update', move_path } }), ['/w']);
    expect(to('/w/b.txt')).toBeNull();
    expect(to('/home/me/.bashrc')).toBe('outside_workspace');
    expect(to('/w/.env')).toBe('credential');
  });

  it('is never low risk when it deletes or moves a file', async () => {
    const low = (kind: unknown) => mayBeLowRisk(call({ path: '/w/a.txt', kind }, { path: '/w/b.txt', kind: { type: 'update' } }), DEFAULT_YES_RULES, ['/w']);
    expect(await low({ type: 'update', move_path: null })).toBe(true);
    expect(await low({ type: 'delete' })).toBe(false);
    expect(await low({ type: 'update', move_path: '/w/c.txt' })).toBe(false);
  });
});
