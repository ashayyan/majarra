/**
 * Fake secrets in real token shapes, for redaction tests (P4-B3). Built from pieces at runtime so
 * no literal in the repo looks like a live credential to a secret scanner. None of them is real.
 */
const b64url = (s: string): string => Buffer.from(s).toString('base64url');

const ANTHROPIC = `sk-ant-api03-${'Ab3dEf6hIj9kLm2nOp5q'.repeat(2)}`;
const OPENAI_PROJECT = `sk-proj-${'Zx9Yw8Vu7Ts6Rq5Po4Nm3Lk2'}`;
const OPENAI_LEGACY = `sk-${'a1b2c3d4e5f6g7h8i9j0'.repeat(2)}`;
const GITHUB_CLASSIC = `ghp_${'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8'}`;
const GITHUB_OAUTH = `gho_${'Q7r8A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6'}`;
const GITHUB_APP = `ghs_${'M3n4O5p6Q7r8A1b2C3d4E5f6G7h8I9j0K1l2'}`;
const GITHUB_FINE = `github_pat_${'11ABCDEFG0'}${'x1Y2z3'.repeat(4)}_${'Wq8Er7Ty6U'.repeat(5)}`;
const AWS_KEY_ID = `AKIA${'Q7RT2XY5ZW3K9P1M'}`;
const AWS_SECRET = `wJalrXUtnFEMI/K7MDENG/${'bPxRfiCY'}${'TESTONLYKEY'}`;
const SLACK = `xoxb-${'1234567890'}-${'0987654321'}-${'AbCdEfGhIjKlMnOpQrStUvWx'}`;
const GOOGLE = `AIza${'Sy'}${'A1b2C3d4E5'.repeat(3)}${'f6G'}`;
const JWT = `${b64url('{"alg":"HS256","typ":"JWT"}')}.${b64url('{"sub":"1234567890","name":"Test"}')}.${'SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c'}`;
const PEM = [
  '-----BEGIN RSA PRIVATE KEY-----',
  `MIIEpAIBAAKCAQEA${'q1w2e3r4t5y6u7i8'.repeat(3)}`,
  'Zm9vYmFyYmF6cXV4'.repeat(4),
  '-----END RSA PRIVATE KEY-----',
].join('\n');
const OPENSSH = ['-----BEGIN OPENSSH PRIVATE KEY-----', `b3BlbnNzaC1rZXktdjEAAAAA${'Qk9HVVNLRVk'.repeat(3)}`, '-----END OPENSSH PRIVATE KEY-----'].join('\n');
const BEARER = `opaqueTokenValue${'12345678'}`;
const BARE_BEARER = `abcdEFGHijklMNOP${'1234'}`;
const ENV_PASSWORD = `Tr0ub4dor${'HorseStaple'}`;
const JSON_TOKEN = `opaque${'9876543210'}value`;
const CLI_KEY = `cli0123456789${'secretvalue'}`;
const CONN_PASSWORD = `MongoPassw0rd${'123'}`;
const YAML_SECRET = `yamlSecretValue${'4242'}`;

/** [marker kind, the secret, text it appears in]. */
export const SEEDED_TOKENS: readonly (readonly [string, string, string])[] = [
  ['anthropic-key', ANTHROPIC, `export ANTHROPIC_KEY_FILE=x; claude --key ${ANTHROPIC}`],
  ['openai-key', OPENAI_PROJECT, `curl https://api.openai.com/v1/models -u :${OPENAI_PROJECT}`],
  ['openai-key', OPENAI_LEGACY, `const client = new OpenAI("${OPENAI_LEGACY}")`],
  ['github-token', GITHUB_CLASSIC, `git clone https://${GITHUB_CLASSIC}@github.com/o/r.git`],
  ['github-token', GITHUB_OAUTH, `echo ${GITHUB_OAUTH} | gh auth login --with-token`],
  ['github-token', GITHUB_APP, `header ${GITHUB_APP}`],
  ['github-token', GITHUB_FINE, `gh api user # ${GITHUB_FINE}`],
  ['aws-access-key', AWS_KEY_ID, `aws configure set aws_access_key_id ${AWS_KEY_ID}`],
  ['api-key', AWS_SECRET, `aws_secret_access_key = ${AWS_SECRET}`],
  ['slack-token', SLACK, `curl -d token=x https://slack.com/api/chat.postMessage ${SLACK}`],
  ['google-api-key', GOOGLE, `https://maps.googleapis.com/maps/api/geocode/json?address=x&key=${GOOGLE}`],
  ['jwt', JWT, `cookie: session=${JWT}; path=/`],
  ['private-key', PEM, `cat > id_rsa <<'EOF'\n${PEM}\nEOF`],
  ['private-key', OPENSSH, OPENSSH],
  ['authorization', BEARER, `curl -H "Authorization: Bearer ${BEARER}" https://api.example.com`],
  ['bearer-token', BARE_BEARER, `x-forwarded-auth: Bearer ${BARE_BEARER}`],
  ['password', ENV_PASSWORD, `DB_PASSWORD=${ENV_PASSWORD} npm start`],
  ['token', JSON_TOKEN, `{"auth_token":"${JSON_TOKEN}","user":"ali"}`],
  ['api-key', CLI_KEY, `mytool deploy --api-key ${CLI_KEY} --region eu`],
  ['password', CONN_PASSWORD, `mongosh "mongodb+srv://app:${CONN_PASSWORD}@cluster0.example.net/db"`],
  ['secret', YAML_SECRET, `client:\n  webhook_secret: ${YAML_SECRET}\n  name: x`],
];

/** A vault value with no known token shape: only the known-value pass can catch it. */
export const VAULT_VALUE = `vault-only/${'Qm9vbXNoYWth'}+value=`;
