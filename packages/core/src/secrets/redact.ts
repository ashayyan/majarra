/**
 * Secret redaction (P4-B3). Masks secrets in text before it is stored, logged or handed to the
 * renderer: tool inputs (tool_run.input_json, tool.get, run events), the audit log, the summary
 * job's input and index (P2-B4), background job prompts and main's log lines.
 *
 * Two passes:
 * 1. Known values: every value held in the SecretStore, matched exactly, and in its URL-encoded,
 *    base64, base64url and JSON-escaped forms. Values shorter than KNOWN_VALUE_MIN_CHARS are
 *    skipped: masking them would shred ordinary text.
 * 2. Token shapes: provider keys (Anthropic, OpenAI, GitHub, AWS, Slack, Google and more), JWTs, PEM
 *    private key blocks, Authorization / Bearer headers, passwords in connection strings, and
 *    `password=` / `token:` / `--api-key …` style assignments (env, YAML, JSON and CLI forms).
 *
 * A masked value becomes a fixed marker such as `‹secret:github-token›` that never carries any
 * part of the value. Shapes are chosen to leave hex ids, UUIDs, git SHAs and paths alone.
 * Redaction is idempotent: markers are never matched again.
 */

/** Known values shorter than this are not masked (they would match ordinary words). */
export const KNOWN_VALUE_MIN_CHARS = 6;

/** Deepest nesting redactValue walks; anything deeper is replaced by a marker. */
const MAX_DEPTH = 64;

export interface RedactOptions {
  /** Exact values to mask (the SecretStore's current values). */
  readonly known?: Iterable<string>;
}

/** Redaction bound to a source of known values (main: the SecretStore). */
export interface Redactor {
  text(text: string): string;
  /** A deep copy of `value` with every string redacted and values under secret keys masked. */
  value(value: unknown): unknown;
}

/** The marker that replaces a secret of `kind`. */
export function secretMarker(kind: string): string {
  return `‹secret:${kind}›`;
}

const MARKER_START = '‹';

/** Values that name a secret rather than hold one: env references, templates, types, literals. */
const NOT_A_VALUE = new Set([
  'null',
  'undefined',
  'none',
  'nil',
  'true',
  'false',
  'string',
  'number',
  'boolean',
  'any',
  'unknown',
  'str',
  'int',
  'await',
  'new',
  'this',
  'self',
  'required',
  'optional',
  '""',
  "''",
  '***',
  '<redacted>',
  '[redacted]',
]);

export function isPlaceholder(value: string): boolean {
  const v = value.trim();
  if (v === '' || v.startsWith(MARKER_START)) return true;
  if (NOT_A_VALUE.has(v.toLowerCase())) return true;
  // $VAR, ${VAR}, %VAR%, {{ var }}, <your-key>, process.env.X, os.environ[...]
  if (/^(\$|%[A-Za-z_]|\{\{|<[^>]*>$)/.test(v)) return true;
  if (/^(process\.env|os\.environ|import\.meta\.env|env\.)/.test(v)) return true;
  return /^\*+$/.test(v);
}

/** Last words of an identifier, lower-cased: `OPENAI_API_KEY` → ['openai','api','key']. */
function keyWords(key: string): string[] {
  return key
    .replace(/^-+/, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[\s_.-]+/)
    .filter((w) => w !== '')
    .map((w) => w.toLowerCase());
}

const SECRET_LAST_WORD: Record<string, string> = {
  password: 'password',
  passwd: 'password',
  passphrase: 'password',
  secret: 'secret',
  token: 'token',
  apikey: 'api-key',
  credential: 'credential',
  credentials: 'credential',
};

const SECRET_LAST_PAIR: Record<string, string> = {
  'api key': 'api-key',
  'access key': 'api-key',
  'secret key': 'api-key',
  'private key': 'api-key',
  'auth key': 'api-key',
  'signing key': 'api-key',
  'encryption key': 'api-key',
  'client secret': 'secret',
};

/** The marker kind for a key that names a secret (`DB_PASSWORD` → 'password'), or null. */
function secretKeyKind(key: string): string | null {
  const words = keyWords(key);
  const last = words.at(-1);
  if (last === undefined) return null;
  const pair = words.length >= 2 ? `${words.at(-2)} ${last}` : '';
  return SECRET_LAST_PAIR[pair] ?? SECRET_LAST_WORD[last] ?? null;
}

/** True for identifiers that end in a secret word: `apiKey`, `DB_PASSWORD`, `aws_secret_access_key`. */
export function isSecretKey(key: string): boolean {
  return secretKeyKind(key) !== null;
}

type Rule = readonly [kind: string, re: RegExp];

/** Whole-match token shapes, most specific first. */
export const TOKEN_RULES: readonly Rule[] = [
  ['private-key', /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)/g],
  ['anthropic-key', /(?<![A-Za-z0-9_-])sk-ant-[A-Za-z0-9_-]{16,}/g],
  ['openai-key', /(?<![A-Za-z0-9_-])sk-(?:proj-|svcacct-|admin-)?(?=[A-Za-z0-9_-]*[0-9])(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{20,}/g],
  ['github-token', /(?<![A-Za-z0-9_])(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})/g],
  ['aws-access-key', /(?<![A-Za-z0-9])(?:AKIA|ASIA|AGPA|AIDA|AROA|ANPA|ANVA|AIPA)[A-Z0-9]{16}(?![A-Za-z0-9])/g],
  ['slack-token', /(?<![A-Za-z0-9])xox[abposr]-[A-Za-z0-9-]{10,}/g],
  ['stripe-key', /(?<![A-Za-z0-9_])[sr]k_(?:live|test)_[A-Za-z0-9]{16,}/g],
  ['groq-key', /(?<![A-Za-z0-9_])gsk_[A-Za-z0-9]{30,}/g],
  ['xai-key', /(?<![A-Za-z0-9_-])xai-[A-Za-z0-9]{30,}/g],
  ['gitlab-token', /(?<![A-Za-z0-9_-])glpat-[A-Za-z0-9_-]{20,}/g],
  ['hugging-face-token', /(?<![A-Za-z0-9_])hf_[A-Za-z0-9]{30,}/g],
  ['npm-token', /(?<![A-Za-z0-9_])npm_[A-Za-z0-9]{36}(?![A-Za-z0-9])/g],
  ['telegram-token', /(?<![A-Za-z0-9_:-])[0-9]{8,10}:AA[A-Za-z0-9_-]{33}(?![A-Za-z0-9_-])/g],
  ['google-api-key', /(?<![A-Za-z0-9_-])AIza[0-9A-Za-z_-]{35}(?![A-Za-z0-9_-])/g],
  ['jwt', /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g],
];

/** A Bearer token, and the password in `scheme://user:password@host`. */
export const BEARER = /\b(bearer\s+)([A-Za-z0-9._~+/-]{16,}=*)/gi;
export const CONNECTION = /\b([a-z][a-z0-9+.-]{1,30}:\/\/[^\s:@/"'<>‹]*:)([^\s@/"'<>‹]+)@/gi;

const AUTH_SCHEMES = /^(bearer|basic|token|bot|digest|negotiate)$/i;

/** What names a value: `KEY=`, `key: `, `"key": `, `--key=`, or a flag before a space. */
const ASSIGNED = /(?<![A-Za-z0-9_.‹-])(?:--?)?(["']?)([A-Za-z_][A-Za-z0-9_.-]*)\1[ \t]*[:=][ \t]*/g;
const FLAG = /(?<![A-Za-z0-9_.‹-])--?()([A-Za-z_][A-Za-z0-9_.-]*)[ \t]+/g;
/** The value after it: "double", 'single' or bare. */
const VALUE = /"((?:[^"\\\n]|\\.)*)"|'([^'\n]*)'|([^\s"',;&|)}\]<>‹]+)/y;

export interface FoundValue {
  readonly kind: string;
  readonly start: number;
  readonly end: number;
}

/** The values that a name says are secret, in order, and none inside another. */
export function* namedSecrets(text: string): Generator<FoundValue> {
  for (const heads of [ASSIGNED, FLAG]) {
    let from = 0;
    for (const head of text.matchAll(heads)) {
      const kind = secretKeyKind(head[2] ?? '');
      VALUE.lastIndex = head.index + head[0].length;
      const found = kind !== null && head.index >= from ? VALUE.exec(text) : null;
      if (kind === null || found === null) continue;
      const value = found[1] ?? found[2] ?? found[3] ?? '';
      const start = found.index + (found[3] === undefined ? 1 : 0);
      from = found.index + found[0].length;
      if (!isPlaceholder(value)) yield { kind, start, end: start + value.length };
    }
  }
}

function maskNamed(text: string): string {
  const found = [...namedSecrets(text)].toSorted((a, b) => a.start - b.start);
  let out = '';
  let at = 0;
  for (const { kind, start, end } of found) {
    if (start < at) continue;
    out += text.slice(at, start) + secretMarker(kind);
    at = end;
  }
  return out + text.slice(at);
}

function redactPatterns(text: string): string {
  let out = text;
  for (const [kind, re] of TOKEN_RULES) out = out.replace(re, secretMarker(kind));

  // Authorization: [scheme] value, in headers, curl -H and JSON.
  out = out.replace(
    /\b((?:proxy-)?authorization["']?\s*[:=]\s*["']?)((?:bearer|basic|token|bot|digest|negotiate)\s+)?([^\s"'\\,;‹]+)/gi,
    (m: string, head: string, scheme: string | undefined, value: string) => {
      if ((scheme === undefined && AUTH_SCHEMES.test(value)) || isPlaceholder(value)) return m;
      return `${head}${scheme ?? ''}${secretMarker('authorization')}`;
    },
  );
  // A Bearer token anywhere else (custom headers, fetch options).
  out = out.replace(BEARER, (m: string, head: string, value: string) =>
    isPlaceholder(value) ? m : `${head}${secretMarker('bearer-token')}`,
  );
  // scheme://user:password@host
  out = out.replace(CONNECTION, (m: string, head: string, password: string) => (isPlaceholder(password) ? m : `${head}${secretMarker('password')}@`));
  return maskNamed(out);
}

/** Every form a known value may take in text, longest first. */
function knownForms(known: Iterable<string>): string[] {
  const forms = new Set<string>();
  for (const value of known) {
    if (typeof value !== 'string' || value.length < KNOWN_VALUE_MIN_CHARS) continue;
    const bytes = Buffer.from(value, 'utf8');
    for (const form of [
      value,
      encodeURIComponent(value),
      bytes.toString('base64'),
      bytes.toString('base64').replace(/=+$/, ''),
      bytes.toString('base64url'),
      JSON.stringify(value).slice(1, -1),
    ]) {
      if (form.length >= KNOWN_VALUE_MIN_CHARS) forms.add(form);
    }
  }
  return [...forms].sort((a, b) => b.length - a.length);
}

function redactKnown(text: string, forms: readonly string[]): string {
  let out = text;
  for (const form of forms) {
    if (out.includes(form)) out = out.split(form).join(secretMarker('vault'));
  }
  return out;
}

function redactTextWith(text: string, forms: readonly string[]): string {
  if (text === '') return text;
  return redactPatterns(redactKnown(text, forms));
}

/** Mask every secret in `text`: known values first, then token shapes. */
export function redactSecrets(text: string, options: RedactOptions = {}): string {
  return redactTextWith(text, options.known === undefined ? [] : knownForms(options.known));
}

function walk(value: unknown, forms: readonly string[], depth: number): unknown {
  if (typeof value === 'string') return redactTextWith(value, forms);
  if (value === null || typeof value !== 'object') return value;
  if (depth >= MAX_DEPTH) return secretMarker('too-deep');
  if (Array.isArray(value)) return value.map((v) => walk(v, forms, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
    const kind = secretKeyKind(key);
    out[key] =
      kind !== null && typeof v === 'string' && !isPlaceholder(v) ? secretMarker(kind) : walk(v, forms, depth + 1);
  }
  return out;
}

/** A deep copy of a JSON-like value with every string redacted and values under secret keys masked. */
export function redactValue(value: unknown, options: RedactOptions = {}): unknown {
  return walk(value, options.known === undefined ? [] : knownForms(options.known), 0);
}

/**
 * A redactor that asks `known` for the current secret values on every call, so a secret saved or
 * deleted takes effect at once. A failing source masks token shapes only: never an exception.
 */
export function createRedactor(known?: () => Iterable<string>): Redactor {
  const forms = (): string[] => {
    if (known === undefined) return [];
    try {
      return knownForms(known());
    } catch {
      return [];
    }
  };
  return {
    text: (text) => redactTextWith(text, forms()),
    value: (value) => walk(value, forms(), 0),
  };
}

/** Token shapes only: for callers with no SecretStore (migrations, tests, the default). */
export const patternRedactor: Redactor = createRedactor();
