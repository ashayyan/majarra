import type { PcPointer, PointMode, PointRead } from '@majarra/core';
import type { GlobalShortcutLike } from './kill-switch.js';
import type { Logger } from './log.js';

/**
 * P12-Q1: test-only stand-ins for the two things an E2E run cannot do through the OS: press a
 * global chord, and point at another app's text. main.ts calls these only in E2E builds
 * (scripts/build.mjs with MAJARRA_E2E_BUILD=1); the shipped build defines the gate as false, so
 * esbuild drops this module, its variable names and the press hook from dist/main.cjs.
 */
export const FAKE_POINT_ENV = 'MAJARRA_FAKE_POINT';
/** The function an E2E spec calls in the main process to press a chord main registered. */
export const E2E_PRESS_HOOK = '__majarraE2ePress';

/**
 * Chords that never reach the OS, so runs on a shared CI desktop cannot clash with whatever else
 * holds them. A spec presses one with `app.evaluate(() => globalThis.__majarraE2ePress(chord))`;
 * the answer is false when nothing holds that chord.
 */
export function createE2eShortcuts(target: Record<string, unknown> = globalThis as Record<string, unknown>): GlobalShortcutLike {
  const held = new Map<string, () => void>();
  target[E2E_PRESS_HOOK] = (chord: unknown): boolean => {
    const callback = typeof chord === 'string' ? held.get(chord) : undefined;
    if (!callback) return false;
    callback();
    return true;
  };
  return {
    register(chord, callback) {
      if (held.has(chord)) return false;
      held.set(chord, callback);
      return true;
    },
    unregister(chord) {
      held.delete(chord);
    },
  };
}

function isRead(value: unknown): value is PointRead {
  if (value === null || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  const app = v['app'] as Record<string, unknown> | null | undefined;
  return (
    typeof app === 'object' &&
    app !== null &&
    typeof app['exe'] === 'string' &&
    typeof app['title'] === 'string' &&
    ['kind', 'name', 'value', 'selection'].every((k) => typeof v[k] === 'string') &&
    typeof v['password'] === 'boolean'
  );
}

/**
 * With MAJARRA_FAKE_POINT holding `{"pointer": read, "focus": read}` (either may be null or left
 * out), the bar reads those as what is under the pointer and in focus, so a spec can point at a
 * fixture window's text on any OS. Unset: null, as in any E2E build without a driver. A value
 * that does not parse is logged and ignored.
 */
export function createE2ePointer(env: Readonly<Record<string, string | undefined>>, log?: Logger): PcPointer | null {
  const raw = env[FAKE_POINT_ENV];
  if (raw === undefined || raw === '') return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = null;
  }
  const reads = parsed !== null && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  const pick = (mode: PointMode): PointRead | null | undefined => {
    const value = reads?.[mode];
    if (value === undefined || value === null) return null;
    return isRead(value) ? value : undefined;
  };
  const pointer = pick('pointer');
  const focus = pick('focus');
  if (reads === null || pointer === undefined || focus === undefined) {
    log?.({ event: 'fake-point-unreadable' });
    return null;
  }
  return { point: (mode) => Promise.resolve(mode === 'pointer' ? pointer : focus) };
}
