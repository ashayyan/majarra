import { FAKE_SCRIPTS, FakeEngine } from '@majarra/core';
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
 * P1.5-Q1: test-only seeded slow paint path. In E2E builds, MAJARRA_E2E_SLOW_PAINT_MS=<ms> makes
 * main sleep that long before it records a run's first paint, so the measured overhead
 * (t_first_paint - t_first_token) grows by that much and e2e/tests/speed.spec.ts must fail.
 * Dropped from the shipped build with the rest of this module.
 */
export const SLOW_PAINT_ENV = 'MAJARRA_E2E_SLOW_PAINT_MS';
/** Longest seeded delay honoured; anything above is clamped. */
export const MAX_SLOW_PAINT_MS = 10_000;

/** Whole milliseconds from the env value; 0 when unset, empty or not a plain non-negative integer. */
export function parseSlowPaintMs(env: Readonly<Record<string, string | undefined>>): number {
  const raw = env[SLOW_PAINT_ENV]?.trim();
  if (raw === undefined || !/^\d{1,6}$/.test(raw)) return 0;
  return Math.min(Number(raw), MAX_SLOW_PAINT_MS);
}

/** The delay to run before each paint report, or undefined when none is seeded. */
export function createE2ePaintDelay(
  env: Readonly<Record<string, string | undefined>>,
  log?: Logger,
): (() => Promise<void>) | undefined {
  const ms = parseSlowPaintMs(env);
  if (ms === 0) return undefined;
  log?.({ event: 'e2e-slow-paint', ms });
  return () => new Promise((resolve) => setTimeout(resolve, ms));
}
