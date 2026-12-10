// P1-Q2: fail when a shipped (non-E2E) main bundle still carries the test-only FakeEngine
// script selector or approval timeout switch. scripts/build.mjs drops it unless MAJARRA_E2E_BUILD=1.
// Usage: node .github/scripts/check-shipped-bundle.mjs apps/desktop/main/dist/main.cjs
import { readFileSync } from 'node:fs';

const file = process.argv[2];
if (!file) {
  console.error('usage: check-shipped-bundle.mjs <bundle>');
  process.exit(2);
}
const code = readFileSync(file, 'utf8');
const banned = [
  'MAJARRA_FAKE_SCRIPT',
  'fake-script-unknown',
  'createE2eEngine',
  '__MAJARRA_E2E__',
  // P1-Q1: test-only approval timeout switch.
  'MAJARRA_APPROVAL_TIMEOUT_MS',
  'approval-timeout-invalid',
  'e2eOrchestratorOptions',
];
const found = banned.filter((s) => code.includes(s));
if (found.length > 0) {
  console.error(`::error file=${file}::shipped bundle still contains test-only code: ${found.join(', ')}`);
  process.exit(1);
}
console.log(`${file}: no test-only FakeEngine selector (${banned.length} markers checked)`);
