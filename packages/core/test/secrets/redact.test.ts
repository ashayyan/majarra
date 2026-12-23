import { describe, expect, it } from 'vitest';
import { createRedactor, isSecretKey, redactSecrets, redactValue, secretMarker } from '../../src/secrets/redact.js';
import { SEEDED_TOKENS, VAULT_VALUE } from './seeded-secrets.js';

describe('redactSecrets: token shapes', () => {
  for (const [kind, token, context] of SEEDED_TOKENS) {
    it(`masks a ${kind} inside ${JSON.stringify(context.replace(token, '<token>'))}`, () => {
      const out = redactSecrets(context);
      expect(out).not.toContain(token);
      expect(out).toContain('‹secret:');
      // The marker never carries any part of the value.
      for (const piece of token.match(/[A-Za-z0-9]{8,}/g) ?? []) expect(out).not.toContain(piece);
    });
  }

  it('uses stable, named markers', () => {
    const gh = SEEDED_TOKENS.find(([k]) => k === 'github-token')?.[1] ?? '';
    expect(redactSecrets(`git push https://x.com ${gh}`)).toBe(`git push https://x.com ${secretMarker('github-token')}`);
    expect(secretMarker('github-token')).toBe('‹secret:github-token›');
  });

  it('keeps the key, quotes and scheme around a masked value', () => {
    expect(redactSecrets('export DB_PASSWORD="hunter2hunter2"')).toBe('export DB_PASSWORD="‹secret:password›"');
    expect(redactSecrets('{"api_key": "abc123def456"}')).toBe('{"api_key": "‹secret:api-key›"}');
    expect(redactSecrets('mytool --token s3cr3tvalue --verbose')).toBe('mytool --token ‹secret:token› --verbose');
    expect(redactSecrets('mytool --password=pa55word!')).toBe('mytool --password=‹secret:password›');
    expect(redactSecrets('curl -H "Authorization: Bearer abcdefghijklmnop1234"')).toBe(
      'curl -H "Authorization: Bearer ‹secret:authorization›"',
    );
    expect(redactSecrets('psql postgres://admin:s3cretpw@db.local:5432/app')).toBe(
      'psql postgres://admin:‹secret:password›@db.local:5432/app',
    );
  });

  it('is idempotent', () => {
    for (const [, , context] of SEEDED_TOKENS) {
      const once = redactSecrets(context);
      expect(redactSecrets(once)).toBe(once);
    }
  });

  it('leaves references to secrets alone, not just values', () => {
    for (const text of [
      'curl -H "Authorization: Bearer $GITHUB_TOKEN" https://api.github.com',
      'export TOKEN=${OPENAI_API_KEY}',
      'const apiKey = process.env.OPENAI_API_KEY;',
      'password: string;',
      'token=null',
    ]) {
      expect(redactSecrets(text)).toBe(text);
    }
  });
});

describe('redactSecrets: no false positives', () => {
  const ordinary = [
    // git SHAs, short and long
    'git checkout 3f9a1c2 && git show 3f9a1c2b7e4d5f60718293a4b5c6d7e8f9012345',
    // UUIDs and hex ids
    'thread 6f1c2a4e-8b3d-4c5e-9f7a-1b2c3d4e5f60 run 0123456789abcdef0123456789abcdef',
    'sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    // paths, including ones that name secrets
    '/home/user/.ssh/id_rsa',
    'C:\\Users\\Ali\\AppData\\Roaming\\Majarra\\majarra.db',
    'packages/core/src/secrets/secret-store.ts',
    'cat ~/.config/token-cache/README.md',
    // counters and words that only contain a secret word
    'max_tokens=4096 input_tokens: 512 token_count=3',
    'The password field is required.',
    'tokens: 1200, cost_usd: 0.03',
    'npm run build -- --task-id 1234567890abcdefghij',
    'https://example.com/path?page=2&sort=desc',
    'PWD=/home/user/project',
    'ssh git@github.com:owner/repo.git',
    'base64 of hello is aGVsbG8=',
    'Le mot de passe est nécessaire dans ce champ',
  ];
  for (const text of ordinary) {
    it(`keeps ${JSON.stringify(text)}`, () => {
      expect(redactSecrets(text)).toBe(text);
    });
  }
});

describe('known (vault) values', () => {
  it('masks the exact value and its URL-encoded, base64 and JSON-escaped forms', () => {
    const value = VAULT_VALUE;
    const forms = [
      value,
      encodeURIComponent(value),
      Buffer.from(value).toString('base64'),
      Buffer.from(value).toString('base64url'),
      JSON.stringify(value).slice(1, -1),
    ];
    for (const form of forms) {
      const out = redactSecrets(`before ${form} after`, { known: [value] });
      expect(out).toBe('before ‹secret:vault› after');
    }
  });

  it('ignores values too short to mask safely', () => {
    expect(redactSecrets('a b c abc', { known: ['abc', ''] })).toBe('a b c abc');
  });

  it('createRedactor reads the current values each time and survives a failing source', () => {
    let values: string[] = [];
    const r = createRedactor(() => values);
    expect(r.text(`x ${VAULT_VALUE}`)).toBe(`x ${VAULT_VALUE}`);
    values = [VAULT_VALUE];
    expect(r.text(`x ${VAULT_VALUE}`)).toBe('x ‹secret:vault›');
    const failing = createRedactor(() => {
      throw new Error('locked');
    });
    expect(failing.text('export GITHUB_TOKEN=abcdef123456')).toBe('export GITHUB_TOKEN=‹secret:token›');
  });
});

describe('redactValue', () => {
  it('walks objects and arrays and masks values under secret keys', () => {
    const gh = SEEDED_TOKENS.find(([k]) => k === 'github-token')?.[1] ?? '';
    const input = {
      command: `gh auth login --with-token ${gh}`,
      env: { OPENAI_API_KEY: 'plain-but-secret', PATH: '/usr/bin' },
      headers: [['Authorization', 'Bearer abcdefghijklmnop1234']],
      password: 'hunter2hunter2',
      max_tokens: 100,
      nested: { deep: [{ clientSecret: 'zzzzzzzz' }] },
    };
    const out = redactValue(input) as typeof input;
    const json = JSON.stringify(out);
    for (const secret of [gh, 'plain-but-secret', 'hunter2hunter2', 'zzzzzzzz']) expect(json).not.toContain(secret);
    expect(out.env.PATH).toBe('/usr/bin');
    expect(out.max_tokens).toBe(100);
    expect(out.password).toBe('‹secret:password›');
    expect(out.env.OPENAI_API_KEY).toBe('‹secret:api-key›');
    // The input object is not changed in place.
    expect(input.password).toBe('hunter2hunter2');
  });

  it('masks multi-line values such as PEM keys inside JSON strings', () => {
    const pem = SEEDED_TOKENS.find(([k]) => k === 'private-key')?.[1] ?? '';
    const out = JSON.stringify(redactValue({ content: `key:\n${pem}\nend` }));
    expect(out).not.toContain('MIIE');
    expect(out).toContain('‹secret:private-key›');
  });
});

describe('isSecretKey', () => {
  it('matches identifiers that end in a secret word, in any case style', () => {
    for (const k of ['password', 'DB_PASSWORD', 'apiKey', 'api-key', 'OPENAI_API_KEY', 'aws_secret_access_key', 'accessToken', 'client_secret', 'GITHUB_TOKEN', 'passphrase'])
      expect(isSecretKey(k)).toBe(true);
    for (const k of ['max_tokens', 'token_count', 'tokenizer', 'PWD', 'key', 'path', 'secret_store', 'password_hint_shown'])
      expect(isSecretKey(k)).toBe(false);
  });
});
