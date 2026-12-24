import { describe, expect, it, vi } from 'vitest';
import type { MajarraBridge } from '../src/bridge';
import { attachText, askSide, compactChat, deleteChat, deleteInfo, onChatChange, onSideEvent, onStepOutput, readContext, searchChats, setPlanMode } from '../src/chat/essentialsApi';

const says = (data: unknown) => ({ invoke: vi.fn(() => Promise.resolve({ ok: true, data })) }) as unknown as MajarraBridge;

describe('chat essentials: what main answers is read before it is used', () => {
  it('counts a git copy whose state is not known as unsaved', async () => {
    const info = { running: false, helpers: 1, facts: 2, copy: {}, routine: null };
    expect(await deleteInfo(says(info), 't')).toEqual({ ok: true, data: { ...info, copy: { unsaved: true } } });
    expect(await deleteInfo(says({ running: 'no' }), 't')).toEqual({ ok: false, code: 'BAD_RESPONSE' });
  });

  it('takes a delete only with the chats that went', async () => {
    expect(await deleteChat(says({ threadIds: ['a', 'b'], undoMs: 30_000 }), 'a', false)).toEqual({ ok: true, data: { threadIds: ['a', 'b'], undoMs: 30_000 } });
    expect(await deleteChat(says({ undoMs: 30_000 }), 'a', false)).toEqual({ ok: false, code: 'BAD_RESPONSE' });
  });

  it('never guesses how much of a chat fits', async () => {
    const r = await readContext(says({ engine: 'claude', usedTokens: 84_000, windowTokens: 0 }), 't');
    expect(r).toEqual({ ok: true, data: { engine: 'claude', usedTokens: 84_000, windowTokens: null, compactedAt: null, summed: 0, compacting: false } });
  });

  it('drops a search answer with a hit it cannot read', async () => {
    const hit = { threadId: 't', title: 'Prices', messageId: null, role: null, snippet: 'Prices', at: '2026-12-24T09:00:00.000Z', archived: false };
    expect(await searchChats(says({ hits: [hit] }), 'pr', { archived: true, limit: 8 })).toEqual({ ok: true, data: [hit] });
    expect(await searchChats(says({ hits: [hit, {}] }), 'pr', { archived: true, limit: 8 })).toEqual({ ok: false, code: 'BAD_RESPONSE' });
  });

  it('knows each refusal, and fails on one it does not know', async () => {
    expect(await setPlanMode(says({ on: false, refused: 'GOAL' }), 't', true)).toEqual({ ok: true, data: { on: false, refused: 'GOAL' } });
    expect(await askSide(says({ refused: 'CAP' }), 't', null, 'Why?', false)).toEqual({ ok: true, data: { refused: 'CAP' } });
    expect(await askSide(says({ refused: 'NEW' }), 't', null, 'Why?', false)).toEqual({ ok: false, code: 'BAD_RESPONSE' });
    expect(await compactChat(says({ status: 'later' }), 't')).toEqual({ ok: false, code: 'BAD_RESPONSE' });
  });

  it('sends the words of a secret only with the yes', async () => {
    const bridge = says({ sideId: 's' });
    await askSide(bridge, 't', null, 'Why?', false);
    expect(bridge.invoke).toHaveBeenLastCalledWith('side.ask', { threadId: 't', sideId: null, text: 'Why?' });
    await askSide(bridge, 't', null, 'Why?', true);
    expect(bridge.invoke).toHaveBeenLastCalledWith('side.ask', { threadId: 't', sideId: null, text: 'Why?', secretOk: true });
  });

  it('never throws, and gives a code when main is not there', async () => {
    const bridge = { invoke: () => Promise.reject(new Error('gone')) } as unknown as MajarraBridge;
    expect(await compactChat(bridge, 't')).toEqual({ ok: false, code: 'UNAVAILABLE' });
    expect(await attachText(bridge, 'Pasted', 'words')).toEqual({ ok: false });
  });

  it('hears only pushes it can read', () => {
    let push: (v: unknown) => void = () => undefined;
    const on = (listener: (v: unknown) => void) => {
      push = listener;
      return () => undefined;
    };
    const heard: unknown[] = [];
    const bridge = { onThreadChanged: on, onSideEvent: on, onToolOutput: on } as unknown as MajarraBridge;
    onChatChange(bridge, (c) => heard.push(c));
    push({ threadId: 't', what: 'all' });
    push({ threadId: 't', what: 'plan', extra: 1 });
    onSideEvent(bridge, (e) => heard.push(e));
    push({ sideId: 's', seq: 0, type: 'delta' });
    push({ sideId: 's', threadId: 't', seq: 1, type: 'delta', text: 'Yes' });
    onStepOutput(bridge, (o) => heard.push(o));
    push({ threadId: 't', runId: 'r', toolCallId: 'c' });
    push({ threadId: 't', runId: 'r', toolCallId: 'c', chunk: 'ok' });
    expect(heard).toEqual([{ threadId: 't', what: 'plan' }, { sideId: 's', seq: 1, type: 'delta', text: 'Yes' }, { threadId: 't', runId: 'r', toolCallId: 'c', chunk: 'ok' }]);
  });
});
