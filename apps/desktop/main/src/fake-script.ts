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
