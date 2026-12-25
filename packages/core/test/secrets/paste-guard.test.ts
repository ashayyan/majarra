/** God mode Task 7: a key the person pastes by mistake is found before their words go to a model. */
import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { findPastedSecrets } from '../../src/index.js';

const abc = 'aB3dE5fG7hJ9kL1mN3pQ5rS7tU9vW1xY3zA5bC7d';
const kinds = (text: string) => findPastedSecrets(text).map((s) => s.kind);

describe('findPastedSecrets', () => {
  it.each([
    ['api_key', `sk-${abc}`],
    ['api_key', `sk-ant-api03-${abc}`],
    ['api_key', `sk_live_${abc.slice(0, 24)}`],
    ['api_key', `AIza${abc.slice(0, 35)}`],
    ['api_key', `gsk_${abc}`],
    ['api_key', `AKIA${'1234567890ABCDEF'}`],
    ['access_token', `ghp_${abc.slice(0, 36)}`],
    ['access_token', `glpat-${abc.slice(0, 20)}`],
    ['access_token', `hf_${abc.slice(0, 34)}`],
    ['access_token', `xoxb-1234567890-${abc.slice(0, 12)}`],
    ['access_token', `123456789:AA${abc.slice(0, 33)}`],
    ['access_token', `eyJ${'hbGciOiJIUzI1NiJ9'}.eyJ${'zdWIiOiIxMjM0NTYifQ'}.${abc}`],
    ['access_token', `curl -H "Authorization: Bearer ${abc}"`],
    ['private_key', `-----BEGIN OPENSSH PRIVATE KEY-----\n${`${abc}${abc}`.slice(0, 64)}\n-----END OPENSSH PRIVATE KEY-----`],
    ['connection_string', 'postgres://app:Xk29fQ7z@db.example.com:5432/shop'],
    ['api_key', `WEATHER_API_KEY=${randomBytes(16).toString('hex')}`],
    ['api_key', `"apiKey": "${abc}"`],
    ['access_token', `access_token: ${abc}`],
  ])('finds one %s in %s', (kind, secret) => {
    for (const text of [secret, `Use this: ${secret}\nand then deploy.`]) {
      const [found, ...more] = findPastedSecrets(text);
      expect(found?.kind).toBe(kind);
      expect(more).toEqual([]);
      expect(secret).toContain(text.slice(found?.start, found?.end));
      expect(text.slice(found?.start, found?.end).length).toBeGreaterThan(7);
    }
  });

  it('a normal hash or uuid is not held', () => {
    for (const text of [
      'Look at commit 3f2504e04f8941d39a0c0305e82c33013f2504e0 please',
      '3f2504e0-4f89-41d3-9a0c-0305e82c3301',
      `sha256:${'ab12'.repeat(16)}`,
      'token: 3f2504e0-4f89-41d3-9a0c-0305e82c3301',
      'commit token = 3f2504e04f8941d39a0c0305e82c33013f2504e0',
      'integrity sha512-9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08==',
    ])
      expect(kinds(text), text).toEqual([]);
  });

  it('leaves ordinary words, code and examples alone', () => {
    for (const text of [
      'My password: hunter2 was on a poster',
      'const token = await getAccessToken(user2);',
      'accessToken = response.data.accessToken2',
      'OPENAI_API_KEY=$OPENAI_API_KEY',
      'OPENAI_API_KEY=<your-api-key-goes-here-1>',
      'apiKey: process.env.OPENAI_API_KEY_2',
      'What does -----BEGIN PRIVATE KEY----- mean?',
      'postgres://user:password@localhost:5432/db',
      'https://example.com:8080/a@b',
      'sk-this-is-a-class-name-in-the-css',
      'Bearer tokens are explained in section 4',
      '',
    ])
      expect(kinds(text), text).toEqual([]);
  });

  it('gives every place once, in order', () => {
    const text = `A=ghp_${abc.slice(0, 36)}\nOPENAI_API_KEY=sk-${abc}\npostgres://app:Xk29fQ7z@db/shop`;
    const found = findPastedSecrets(text);
    expect(found.map((s) => s.kind)).toEqual(['access_token', 'api_key', 'connection_string']);
    expect(found.every((s, i) => i === 0 || s.start >= (found[i - 1]?.end ?? 0))).toBe(true);
  });

  it('is quick with a long text', () => {
    const from = performance.now();
    for (const text of ['sk-'.repeat(60_000), 'a:'.repeat(100_000), 'token='.repeat(30_000), 'a://b:'.repeat(30_000), '-----BEGIN PRIVATE KEY-----'.repeat(5_000)]) findPastedSecrets(text);
    expect(performance.now() - from).toBeLessThan(4_000);
  });
});
