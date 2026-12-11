import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { IPC_CHANNEL_NAMES } from '../src/channels.js';
import { parseIpcRequest } from '../src/ipc.js';
import {
  MAX_SECRET_VALUE_BYTES,
  SECRET_CHANNELS,
  SECRET_LABEL_PATTERN,
  isSecretLabel,
  secretResponseSchemas,
} from '../src/secret.js';

const SECRET = 'sk-live-THIS-MUST-NEVER-ECHO';

describe('secret labels (P0-B5)', () => {
  it.each(['openai', 'openai.key', 'my-key_2', 'a', '0', 'a'.repeat(64)])('accepts %j', (label) => {
    expect(isSecretLabel(label)).toBe(true);
    expect(SECRET_LABEL_PATTERN.test(label)).toBe(true);
  });

  it.each(['', 'A', 'Key', '-a', '.a', '_a', 'a b', 'a/b', '../x', 'a'.repeat(65), 'مفتاح', 'a\n', 1, null])(
    'rejects %j',
    (label) => {
      expect(isSecretLabel(label)).toBe(false);
    },
  );
});

describe('secret.* channels (P0-B5)', () => {
  it('are allowlisted', () => {
    for (const c of SECRET_CHANNELS) expect(IPC_CHANNEL_NAMES).toContain(c);
    expect([...SECRET_CHANNELS].sort()).toEqual(['secret.delete', 'secret.has', 'secret.list', 'secret.put']);
  });

  it('secret.put takes a label and a value only', () => {
    expect(parseIpcRequest('secret.put', { label: 'openai', value: SECRET })).toEqual({
      ok: true,
      channel: 'secret.put',
      payload: { label: 'openai', value: SECRET },
    });
  });

  it.each([
    { label: 'openai' },
    { value: SECRET },
    { label: 'openai', value: '' },
    { label: 'openai', value: 42 },
    { label: 'Bad Label', value: SECRET },
    { label: 'openai', value: SECRET, kind: 'login' },
    null,
    undefined,
  ])('secret.put rejects %j', (payload) => {
    expect(parseIpcRequest('secret.put', payload)).toMatchObject({ ok: false, error: { code: 'INVALID_PAYLOAD' } });
  });

  it('secret.put caps the value at MAX_SECRET_VALUE_BYTES of UTF-8', () => {
    expect(MAX_SECRET_VALUE_BYTES).toBe(8192);
    expect(parseIpcRequest('secret.put', { label: 'k', value: 'x'.repeat(8192) }).ok).toBe(true);
    expect(parseIpcRequest('secret.put', { label: 'k', value: 'x'.repeat(8193) }).ok).toBe(false);
    // 4097 two-byte letters fit in characters but not in bytes.
    expect(parseIpcRequest('secret.put', { label: 'k', value: 'ب'.repeat(4097) }).ok).toBe(false);
  });

  it('a rejected secret.put never echoes the value', () => {
    const r = parseIpcRequest('secret.put', { label: 'Bad Label', value: SECRET, extra: SECRET });
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).not.toContain(SECRET);
    const tooBig = `${SECRET}${'x'.repeat(9000)}`;
    expect(JSON.stringify(parseIpcRequest('secret.put', { label: 'k', value: tooBig }))).not.toContain(SECRET);
  });

  it.each(['secret.delete', 'secret.has'] as const)('%s takes a valid label only', (channel) => {
    expect(parseIpcRequest(channel, { label: 'openai' })).toEqual({ ok: true, channel, payload: { label: 'openai' } });
    for (const payload of [{}, { label: 'BAD' }, { label: 'openai', value: SECRET }, null]) {
      expect(parseIpcRequest(channel, payload)).toMatchObject({ ok: false, error: { code: 'INVALID_PAYLOAD' } });
    }
  });

  it('secret.list takes no arguments', () => {
    expect(parseIpcRequest('secret.list', {})).toEqual({ ok: true, channel: 'secret.list', payload: {} });
    expect(parseIpcRequest('secret.list', { label: 'x' }).ok).toBe(false);
  });
});

/** Every string leaf in a schema, with its path; fails on any shape this walker does not know. */
function stringLeaves(schema: z.ZodType, path: string[] = []): string[][] {
  const def = (schema as unknown as { _zod: { def: Record<string, unknown> & { type: string } } })._zod.def;
  switch (def.type) {
    case 'string':
      return [path];
    case 'boolean':
    case 'number':
    case 'literal':
      return [];
    case 'object':
      return Object.entries(def.shape as Record<string, z.ZodType>).flatMap(([k, v]) => stringLeaves(v, [...path, k]));
    case 'array':
      return stringLeaves(def.element as z.ZodType, [...path, '[]']);
    default:
      throw new Error(`unexpected schema type ${def.type} at ${path.join('.')}`);
  }
}

describe('secret.* responses (P0-B5)', () => {
  it('has a response schema per channel', () => {
    expect(Object.keys(secretResponseSchemas).sort()).toEqual([...SECRET_CHANNELS].sort());
  });

  it('no response field can carry a value: the only strings are labels', () => {
    for (const schema of Object.values(secretResponseSchemas)) {
      for (const path of stringLeaves(schema)) {
        expect(['label', 'labels.[]']).toContain(path.join('.'));
      }
    }
  });

  it('response label strings must match the label pattern, so a value cannot pose as a label', () => {
    expect(secretResponseSchemas['secret.list'].safeParse({ labels: ['openai'] }).success).toBe(true);
    expect(secretResponseSchemas['secret.list'].safeParse({ labels: [SECRET] }).success).toBe(false);
  });

  it('responses are strict', () => {
    expect(secretResponseSchemas['secret.put'].safeParse({ ok: true }).success).toBe(true);
    expect(secretResponseSchemas['secret.put'].safeParse({ ok: true, value: SECRET }).success).toBe(false);
    expect(secretResponseSchemas['secret.has'].safeParse({ exists: true, value: SECRET }).success).toBe(false);
    expect(secretResponseSchemas['secret.delete'].safeParse({ deleted: true }).success).toBe(true);
    expect(secretResponseSchemas['secret.delete'].safeParse({ deleted: true, value: SECRET }).success).toBe(false);
  });
});
