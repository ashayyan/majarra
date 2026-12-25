import path from 'node:path';
import type { BotStore, ThreadStore } from '@majarra/core';
import type { GodModeScope, ModelTeam } from '@majarra/shared';
import { SETTINGS_FILE_NAME, readSettingsFile, writeSettingsKey } from './settings-file.js';

const START_KEY = 'computerStart';
const CLOSED_KEY = 'appClosed';
/** The clock is set right now and then: a start this near the one noted is the same one. */
const SAME_START_MS = 2 * 60_000;
/** An app that asked to put in a new version closes right after. */
const UPDATE_CLOSES_MS = 60_000;

/** Tells one start of the computer from another. A clock that was moved reads as a new start. */
export function computerStart(dataDir: string, clock: { readonly now: number; readonly uptimeMs: number }): string {
  const file = path.join(dataDir, SETTINGS_FILE_NAME);
  const noted = readSettingsFile(file)?.[START_KEY];
  const at = Math.round(clock.now - clock.uptimeMs);
  if (typeof noted === 'number' && Math.abs(noted - at) <= SAME_START_MS) return String(noted);
  writeSettingsKey(dataDir, file, START_KEY, at);
  return String(at);
}

export interface AppClosing {
  /** How the app went away the last time. */
  readonly last: { readonly crashed: boolean; readonly updated: boolean };
  /** The app closes itself to put in a new version. */
  updating(): void;
  /** Written last on quit. Says whether the app closed for a new version. */
  closed(): { readonly updated: boolean };
}

/** A mark in settings.json that is there only when the app was closed: without it the app went away by itself. */
export function openAppClosing(dataDir: string, now: () => number = Date.now): AppClosing {
  const file = path.join(dataDir, SETTINGS_FILE_NAME);
  const settings = readSettingsFile(file);
  const last = settings?.[CLOSED_KEY];
  writeSettingsKey(dataDir, file, CLOSED_KEY, null);
  let updatingAt = Number.NEGATIVE_INFINITY;
  return {
    last: { crashed: last !== 'person' && last !== 'update', updated: last === 'update' },
    updating: () => {
      updatingAt = now();
    },
    closed: () => {
      const updated = now() - updatingAt <= UPDATE_CLOSES_MS;
      writeSettingsKey(dataDir, file, CLOSED_KEY, updated ? 'update' : 'person');
      return { updated };
    },
  };
}

export interface GodEnginesDeps {
  readonly threads: Pick<ThreadStore, 'choice'>;
  readonly bots: Pick<BotStore, 'get' | 'threadConfig'>;
  readonly teamFor: (threadId: string) => ModelTeam | null;
  /** What a chat with no bot and no pick runs on. */
  readonly fallback: string;
}

/** The engines a chat or a bot may work with, backups too: God mode needs one that may work alone. */
export function godEngines(deps: GodEnginesDeps): (scope: GodModeScope) => string[] {
  return (scope) => {
    if (scope.kind === 'bot') {
      const bot = deps.bots.get(scope.botId);
      return bot === null ? [] : [bot.engine, ...bot.fallbacks.map((f) => f.engine)];
    }
    const team = deps.teamFor(scope.threadId);
    if (team !== null) return team.roles.flatMap((role) => [role.engine, ...role.backups.map((b) => b.engine)]);
    const own = deps.threads.choice(scope.threadId);
    const bot = deps.bots.threadConfig(scope.threadId);
    const engine = own?.engine ?? bot?.engine ?? deps.fallback;
    // The bot's backups belong to the bot's own engine; a chat moved to another one has only its own.
    const backups = own?.fallbacks ?? (engine === (bot?.engine ?? engine) ? bot?.fallbacks : undefined) ?? [];
    return [engine, ...backups.map((f) => f.engine)];
  };
}
