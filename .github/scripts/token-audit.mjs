// P1-Q3 / AC5 token audit. Fails if shipped source or built bundles reference subscription
// token files, the CLIs' credential keychain entries, or read ~/.claude or ~/.codex directly.
// Majarra signs in through the official CLIs only and must never read or store their tokens.
//
// Usage:
//   node .github/scripts/token-audit.mjs              scan apps/ and packages/ (source + dist bundles)
//   node .github/scripts/token-audit.mjs <dir>...     scan the given folders instead
//   node .github/scripts/token-audit.mjs --self-test  prove every rule fires on the seeded bad file
//
// A reviewed exception goes on the same line: `token-audit-allow: <reason>`. Reviewer must approve it.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

export const RULES = [
  { id: 'claude-credentials-file', re: /\.credentials\.json/i, why: 'Claude Code token file' },
  { id: 'codex-auth-file', re: /\.codex(?:[\\/]+|['"`]\s*,\s*['"`])auth\.json/i, why: 'Codex token file' },
  { id: 'codex-auth-json', re: /['"`]auth\.json['"`]/i, why: 'auth.json is the Codex token file name' },
  { id: 'claude-keychain', re: /Claude Code-credentials/i, why: 'Claude Code keychain service name' },
  { id: 'codex-keychain', re: /['"`]Codex Auth['"`]|codex-cli-auth/i, why: 'Codex keychain service name' },
  { id: 'home-claude-dir', re: /(?:~|%USERPROFILE%|\$HOME|\$\{?env:USERPROFILE\}?)[\\/]+\.claude\b/i, why: 'reads ~/.claude' },
  { id: 'home-codex-dir', re: /(?:~|%USERPROFILE%|\$HOME|\$\{?env:USERPROFILE\}?)[\\/]+\.codex\b/i, why: 'reads ~/.codex' },
  { id: 'homedir-join-claude', re: /homedir\(\)[^;\n]{0,80}['"`][\\/]?\.claude(?:[\\/'"`])/i, why: 'builds a path to ~/.claude' },
  { id: 'homedir-join-codex', re: /homedir\(\)[^;\n]{0,80}['"`][\\/]?\.codex(?:[\\/'"`])/i, why: 'builds a path to ~/.codex' },
  { id: 'dot-dir-literal', re: /['"`][\\/]?\.(?:claude|codex)(?:[\\/][^'"`]*)?['"`]/i, why: 'string naming the .claude or .codex folder' },
];

const SCAN_EXT = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.mjs', '.cjs', '.jsx', '.json', '.html', '.ps1', '.bat', '.cmd', '.sh', '.map']);
const SKIP_DIRS = new Set(['node_modules', '.git', 'test', 'tests', '__tests__', 'smoke', 'fixtures', 'test-results', 'playwright-report', 'coverage', '.vite']);
const ALLOW = /token-audit-allow:\s*\S/;

function* walk(dir) {
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const p = join(dir, e.name);
    if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) yield* walk(p); }
    else if (e.isFile() && SCAN_EXT.has(extname(e.name).toLowerCase()) && !/\.(test|spec)\.[cm]?[jt]sx?$/.test(e.name)) yield p;
  }
}

export function scanText(text, file) {
  const hits = [];
  const lines = text.split(/\r?\n/);
  lines.forEach((line, i) => {
    if (ALLOW.test(line)) return;
    for (const r of RULES) {
      const m = r.re.exec(line);
      if (m) hits.push({ file, line: i + 1, rule: r.id, why: r.why, match: m[0].slice(0, 80) });
    }
  });
  return hits;
}

export function scan(dirs) {
  const hits = [];
  let files = 0;
  for (const d of dirs) {
    for (const f of walk(d)) {
      if (statSync(f).size > 20 * 1024 * 1024) continue;
      files++;
      hits.push(...scanText(readFileSync(f, 'utf8'), relative(ROOT, f)));
    }
  }
  return { files, hits };
}

const out = (s) => process.stdout.write(s + '\n');

function main(argv) {
  if (argv[0] === '--self-test') {
    const seeded = join(ROOT, '.github', 'scripts', 'token-audit-seeded-bad.txt');
    const hits = scanText(readFileSync(seeded, 'utf8'), relative(ROOT, seeded));
    const fired = new Set(hits.map((h) => h.rule));
    const missed = RULES.filter((r) => !fired.has(r.id)).map((r) => r.id);
    const hitLines = new Set(hits.map((h) => h.line));
    readFileSync(seeded, 'utf8').split(/\r?\n/).forEach((l, i) => {
      if (l.trim() && !l.trim().startsWith('//') && !hitLines.has(i + 1)) missed.push(`line ${i + 1} not caught`);
    });
    const clean = scanText(readFileSync(join(ROOT, '.github', 'scripts', 'token-audit-seeded-good.txt'), 'utf8'), 'seeded-good');
    out(`self-test: ${fired.size}/${RULES.length} rules fired on the seeded bad file, ${clean.length} false hits on the good file`);
    if (missed.length) out(`missed rules: ${missed.join(', ')}`);
    for (const h of clean) out(`false hit: line ${h.line} ${h.rule} "${h.match}"`);
    return missed.length || clean.length ? 1 : 0;
  }
  const dirs = argv.length ? argv.map((a) => resolve(a)) : ['apps', 'packages'].map((d) => join(ROOT, d));
  const { files, hits } = scan(dirs);
  out(`token audit: scanned ${files} files in ${dirs.map((d) => relative(ROOT, d) || '.').join(', ')}`);
  if (files === 0) { out('FAIL: nothing scanned (wrong folder?)'); return 1; }
  for (const h of hits) out(`FAIL ${h.file}:${h.line} [${h.rule}] ${h.why}: ${h.match}`);
  if (hits.length) { out(`${hits.length} token reference(s) found. Majarra must never read CLI sign-in tokens (PLAN AC5).`); return 1; }
  out('PASS: no token paths, keychain names or ~/.claude / ~/.codex reads');
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
