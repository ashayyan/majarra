import { describe, expect, it, vi } from 'vitest';
import { createFrameBatch } from '../src/chat/frameBatch';

/** A hand-driven frame clock, so a test decides when the next frame comes. */
function frames() {
  let next = 1;
  const queued = new Map<number, () => void>();
  return {
    schedule: (cb: () => void) => {
      const id = next++;
      queued.set(id, cb);
      return id;
    },
    cancel: (id: number) => void queued.delete(id),
    tick() {
      const due = [...queued.values()];
      queued.clear();
      for (const cb of due) cb();
    },
    get waiting() {
      return queued.size;
    },
  };
}

describe('createFrameBatch', () => {
  it('commits many items pushed within one frame once, in order, on the next frame', () => {
    const clock = frames();
    const commit = vi.fn();
    const batch = createFrameBatch<number>(commit, clock);
    for (let i = 0; i < 500; i++) batch.push(i);
    expect(commit).not.toHaveBeenCalled();
    expect(clock.waiting).toBe(1);
    clock.tick();
    expect(commit).toHaveBeenCalledTimes(1);
    expect(commit).toHaveBeenCalledWith(Array.from({ length: 500 }, (_, i) => i));
  });

  it('commits again on a later frame only when more came in', () => {
    const clock = frames();
    const commit = vi.fn();
    const batch = createFrameBatch<string>(commit, clock);
    batch.push('a');
    clock.tick();
    clock.tick();
    expect(commit).toHaveBeenCalledTimes(1);
    batch.push('b');
    batch.push('c');
    clock.tick();
    expect(commit).toHaveBeenLastCalledWith(['b', 'c']);
    expect(commit).toHaveBeenCalledTimes(2);
  });

  it('flush commits what is waiting now and drops the frame it had asked for', () => {
    const clock = frames();
    const commit = vi.fn();
    const batch = createFrameBatch<string>(commit, clock);
    batch.push('a');
    batch.flush();
    expect(commit).toHaveBeenCalledWith(['a']);
    expect(clock.waiting).toBe(0);
    batch.flush();
    expect(commit).toHaveBeenCalledTimes(1);
  });

  it('dispose drops what is waiting', () => {
    const clock = frames();
    const commit = vi.fn();
    const batch = createFrameBatch<string>(commit, clock);
    batch.push('a');
    batch.dispose();
    clock.tick();
    expect(commit).not.toHaveBeenCalled();
  });
});
