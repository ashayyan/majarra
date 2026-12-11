import { describe, expect, it } from 'vitest';
import { parseIpcRequest } from '../src/ipc.js';
import {
  THREAD_PAGE_MAX,
  TOOL_INPUT_TEXT_MAX,
  TOOL_TARGET_MAX,
  toolDetailSchema,
  toolInputText,
  toolTarget,
} from '../src/tool.js';

const THREAD_ID = '6f1c2a4e-8b3d-4c5e-9f7a-1b2c3d4e5f60';
const MESSAGE_ID = '7a1c2a4e-8b3d-4c5e-9f7a-1b2c3d4e5f61';

describe('thread.get history pages (P1.5-F2)', () => {
  it('takes an optional page size and an optional cursor', () => {
    expect(parseIpcRequest('thread.get', { threadId: THREAD_ID, limit: 100 })).toEqual({
      ok: true,
      channel: 'thread.get',
      payload: { threadId: THREAD_ID, limit: 100 },
    });
    expect(parseIpcRequest('thread.get', { threadId: THREAD_ID, limit: THREAD_PAGE_MAX, before: MESSAGE_ID }).ok).toBe(
      true,
    );
  });

  it.each([
    { threadId: THREAD_ID, limit: 0 },
    { threadId: THREAD_ID, limit: THREAD_PAGE_MAX + 1 },
    { threadId: THREAD_ID, limit: 2.5 },
    { threadId: THREAD_ID, limit: '10' },
    { threadId: THREAD_ID, limit: 10, before: 'not-a-uuid' },
    // A cursor without a page size would hand back the whole rest of the thread.
    { threadId: THREAD_ID, before: MESSAGE_ID },
    { threadId: THREAD_ID, limit: 10, after: MESSAGE_ID },
  ])('rejects %j', (payload) => {
    expect(parseIpcRequest('thread.get', payload)).toMatchObject({ ok: false, error: { code: 'INVALID_PAYLOAD' } });
  });
});

describe('tool.get request (P1.5-F2)', () => {
  it('takes a tool run id only', () => {
    expect(parseIpcRequest('tool.get', { toolRunId: MESSAGE_ID })).toEqual({
      ok: true,
      channel: 'tool.get',
      payload: { toolRunId: MESSAGE_ID },
    });
  });

  it.each([{}, { toolRunId: 'x' }, { toolRunId: 7 }, { toolRunId: MESSAGE_ID, threadId: THREAD_ID }, null])(
    'rejects %j',
    (payload) => {
      expect(parseIpcRequest('tool.get', payload)).toMatchObject({ ok: false, error: { code: 'INVALID_PAYLOAD' } });
    },
  );
});

describe('toolTarget', () => {
  it('names what the tool acts on, first line only, cut to the cap', () => {
    expect(toolTarget({ command: 'dir\nmore' })).toBe('dir');
    expect(toolTarget({ description: 'x', file_path: 'a.txt' })).toBe('a.txt');
    expect(toolTarget({ other: 1 })).toBeNull();
    expect(toolTarget(null)).toBeNull();
    const long = toolTarget({ command: 'x'.repeat(200) });
    expect(long).toHaveLength(TOOL_TARGET_MAX);
    expect(long?.endsWith('…')).toBe(true);
  });
});

describe('toolInputText', () => {
  it('pretty-prints the input and caps it', () => {
    expect(toolInputText({ a: 1 })).toBe('{\n  "a": 1\n}');
    expect(toolInputText(undefined)).toBe('');
    const big = toolInputText({ text: 'y'.repeat(TOOL_INPUT_TEXT_MAX * 2) });
    expect(big.length).toBe(TOOL_INPUT_TEXT_MAX + 1);
  });
});

describe('toolDetailSchema', () => {
  it('is strict and bounded', () => {
    const ok = { id: MESSAGE_ID, name: 'Bash', status: 'done', input: '{}' };
    expect(toolDetailSchema.safeParse(ok).success).toBe(true);
    expect(toolDetailSchema.safeParse({ ...ok, extra: 1 }).success).toBe(false);
    expect(toolDetailSchema.safeParse({ ...ok, status: 'weird' }).success).toBe(false);
    expect(toolDetailSchema.safeParse({ ...ok, input: 'z'.repeat(TOOL_INPUT_TEXT_MAX + 2) }).success).toBe(false);
  });
});
