import { APPROVAL_TIMEOUT_MS, FAKE_SCRIPTS, FakeEngine } from '@majarra/core';
import type { Logger } from './log.js';

/**
 * P1-Q2: test-only FakeEngine script selector. main.ts calls this only in E2E builds
 * (scripts/build.mjs with MAJARRA_E2E_BUILD=1); the shipped build defines the gate as false,
 * so esbuild drops this module and the variable name from dist/main.cjs.
 */
export const FAKE_SCRIPT_ENV = 'MAJARRA_FAKE_SCRIPT';

export type FakeScriptName = keyof typeof FAKE_SCRIPTS;

export function isFakeScriptName(name: string): name is FakeScriptName {
  return Object.hasOwn(FAKE_SCRIPTS, name);
}

/**
 * With MAJARRA_FAKE_SCRIPT naming a script, every run plays that script whatever the prompt,
 * so E2E tests can type real Arabic prompts. Unset or unknown: the prompt picks the script as usual.
 */
export function createE2eEngine(env: Readonly<Record<string, string | undefined>>, log?: Logger): FakeEngine {
  const name = env[FAKE_SCRIPT_ENV];
  if (name === undefined || name === '') return new FakeEngine();
  if (!isFakeScriptName(name)) {
    log?.({ event: 'fake-script-unknown', known: Object.keys(FAKE_SCRIPTS) });
    return new FakeEngine();
  }
  // FakeEngine plays `plain` for any prompt it has no script for; make that the chosen one.
  return new FakeEngine({ scripts: { plain: FAKE_SCRIPTS[name] } });
}

/**
 * P1-Q1: test-only approval timeout, so E2E can watch "no answer counts as Deny" in seconds
 * instead of 5 minutes. Same E2E-only gate as the script selector: stripped from the shipped build.
 */
export const APPROVAL_TIMEOUT_ENV = 'MAJARRA_APPROVAL_TIMEOUT_MS';
export const MIN_E2E_APPROVAL_TIMEOUT_MS = 100;

/**
 * Orchestrator options from MAJARRA_APPROVAL_TIMEOUT_MS: a whole number of ms from 100 up to the
 * default. Unset or empty keeps the default; anything else is logged and keeps the default.
 */
export function e2eOrchestratorOptions(
  env: Readonly<Record<string, string | undefined>>,
  log?: Logger,
): { approvalTimeoutMs?: number } {
  const raw = env[APPROVAL_TIMEOUT_ENV];
  if (raw === undefined || raw === '') return {};
  const ms = /^\d{1,9}$/.test(raw) ? Number(raw) : Number.NaN;
  if (!(ms >= MIN_E2E_APPROVAL_TIMEOUT_MS && ms <= APPROVAL_TIMEOUT_MS)) {
    log?.({ event: 'approval-timeout-invalid' });
    return {};
  }
  return { approvalTimeoutMs: ms };
}
