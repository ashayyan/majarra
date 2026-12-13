import { describe, expect, it } from 'vitest';
import type { MajarraBridge, MemoryFact } from '../src/bridge';
import { addMemory, forgetMemory, groupFacts, listMemory, pinMemory, readFact, updateMemory } from '../src/memory/api';
import { createMockBridge, SAMPLE_BOTS } from '../src/mockBridge';

/** The value, or a failed test when it is missing. */
function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('missing test value');
  return value;
}

const fact = (id: string, text: string, supersededBy: string | null = null): MemoryFact => ({
  id,
  scope: 'user',
  botId: null,
  text,
  source: 'user',
  runId: null,
  createdAt: '2026-12-10T08:00:00.000Z',
  supersededBy,
  pinned: false,
  outside: false,
});

describe('P2-F3 groupFacts: current facts with their earlier versions', () => {
  it('keeps current facts in list order and hangs each chain under its current fact, newest first', () => {
    const facts = [fact('c', 'v3'), fact('x', 'other'), fact('b', 'v2', 'c'), fact('a', 'v1', 'b')];
    expect(groupFacts(facts)).toEqual([
      { fact: facts[0], earlier: [facts[2], facts[3]] },
      { fact: facts[1], earlier: [] },
    ]);
  });

  it('drops an earlier version whose current fact is not in the list and survives a cycle', () => {
    const facts = [fact('a', 'one', 'b'), fact('b', 'two', 'a'), fact('z', 'orphan', 'gone'), fact('k', 'kept')];
    expect(groupFacts(facts)).toEqual([{ fact: facts[3], earlier: [] }]);
  });
});

describe('P2-F3 memory api over the bridge', () => {
  it('reads facts and refuses off-shape ones', () => {
    expect(readFact(fact('7a2d4c1e-0b3f-4e5a-8c6d-1e2f3a4b5c09', 'x'))).not.toBeNull();
    expect(readFact({ ...fact('a', 'x'), scope: 'room' })).toBeNull();
    expect(readFact({ ...fact('a', ''), text: '' })).toBeNull();
    expect(readFact(null)).toBeNull();
    expect(readFact({ ...fact('a', 'x'), pinned: 'yes' })).toBeNull();
  });

  it('P8-B1 pins and unpins, and reads full as its own answer', async () => {
    const bridge = createMockBridge({ memory: [{ ...fact('7a2d4c1e-0b3f-4e5a-8c6d-1e2f3a4b5c09', 'x'.repeat(500)), pinned: true }] });
    const id = '7a2d4c1e-0b3f-4e5a-8c6d-1e2f3a4b5c09';
    expect(await pinMemory(bridge, id, false)).toMatchObject({ ok: true, value: { fact: { pinned: false } } });
    expect(await pinMemory(bridge, id, true)).toMatchObject({ ok: true, value: { fact: { pinned: true } } });
    const full = createMockBridge({
      memory: [
        { ...fact('7a2d4c1e-0b3f-4e5a-8c6d-1e2f3a4b5c01', 'a'.repeat(500)), pinned: true },
        { ...fact('7a2d4c1e-0b3f-4e5a-8c6d-1e2f3a4b5c02', 'b'.repeat(500)), pinned: true },
        { ...fact('7a2d4c1e-0b3f-4e5a-8c6d-1e2f3a4b5c03', 'c'.repeat(500)), pinned: true },
        fact('7a2d4c1e-0b3f-4e5a-8c6d-1e2f3a4b5c04', 'small'),
      ],
    });
    expect(await pinMemory(full, '7a2d4c1e-0b3f-4e5a-8c6d-1e2f3a4b5c04', true)).toEqual({ ok: true, value: { fact: null, full: true } });
  });

  it('lists, adds, edits and forgets against the mock bridge', async () => {
    const bridge = createMockBridge();
    const listed = await listMemory(bridge, { scope: 'user' });
    expect(listed.ok && listed.value.facts.every((f) => f.supersededBy === null)).toBe(true);
    expect(listed.ok && listed.value.pinned.max).toBe(1500);

    const added = await addMemory(bridge, { scope: 'bot', botId: must(SAMPLE_BOTS[0]).id }, 'Answers in bullet points');
    expect(added).toMatchObject({ ok: true, value: { scope: 'bot', text: 'Answers in bullet points' } });
    if (!added.ok) throw new Error('add failed');

    const edited = await updateMemory(bridge, added.value.id, 'Answers in short bullet points');
    expect(edited).toMatchObject({ ok: true, value: { text: 'Answers in short bullet points' } });
    if (!edited.ok) throw new Error('edit failed');

    expect(await forgetMemory(bridge, edited.value.id)).toEqual({ ok: true, value: true });
    // Forgotten already: the panel reads this as NOT_FOUND.
    expect(await forgetMemory(bridge, edited.value.id)).toEqual({ ok: false, code: 'NOT_FOUND' });
    expect(await updateMemory(bridge, added.value.id, 'again')).toEqual({ ok: false, code: 'NOT_FOUND' });
  });

  it('turns failures into codes and never throws', async () => {
    const failing = createMockBridge({ fail: { 'memory.list': 'INTERNAL' } });
    expect(await listMemory(failing, { scope: 'user' })).toEqual({ ok: false, code: 'INTERNAL' });
    const throwing = { channels: [], invoke: () => Promise.reject(new Error('gone')) } as MajarraBridge;
    expect(await listMemory(throwing, { scope: 'user' })).toEqual({ ok: false, code: 'UNAVAILABLE' });
    const odd = { channels: [], invoke: () => Promise.resolve({ ok: true, data: { facts: [{ id: 1 }] } }) } as MajarraBridge;
    expect(await listMemory(odd, { scope: 'user' })).toEqual({ ok: false, code: 'BAD_RESPONSE' });
    expect(await addMemory(createMockBridge(), { scope: 'bot', botId: 'no-such-bot' }, 'x')).toEqual({
      ok: false,
      code: 'NOT_FOUND',
    });
  });
});
