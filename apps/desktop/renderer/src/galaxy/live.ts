/**
 * The galaxy's live state (P2-F1): which bot is working, which is waiting for you, and the
 * hand-offs between room members, read from the run.event stream main already sends. Pure, so
 * the reducer is tested without a bridge; useSkyLive feeds it.
 *
 * A run belongs to a bot when its payload names one (a room member, P2-B2) or when its thread is
 * a bot's thread (thread.botId, P2-B1). Runs of a plain chat belong to nobody and are ignored.
 */
import type { BotState } from './model';

/** A member's run that starts this soon after another member's run ended in the same thread is a hand-off. */
export const HANDOFF_MS = 20_000;
/** How long a comet stays on screen: BRAND.md §6, 3 s in 12 steps. */
export const COMET_MS = 3_000;
/** Ended run ids kept so a late usage event never wakes a finished run. */
const ENDED_KEEP = 200;

export interface LiveRun {
  botId: string;
  threadId: string;
  state: 'thinking' | 'waiting';
}

export interface Handoff {
  id: string;
  from: string;
  to: string;
  threadId: string;
  /** performance.now() / Date.now() style stamp the caller passes in. */
  at: number;
}

export interface SkyLive {
  runs: ReadonlyMap<string, LiveRun>;
  ended: readonly string[];
  /** Bots whose last run stopped on an engine error or at a limit, until they run again. */
  stopped: ReadonlyMap<string, 'error' | 'limit'>;
  /** Per thread: who finished last, and when. */
  lastEnded: ReadonlyMap<string, { botId: string; at: number }>;
  handoffs: readonly Handoff[];
}

export const EMPTY_SKY: SkyLive = {
  runs: new Map(),
  ended: [],
  stopped: new Map(),
  lastEnded: new Map(),
  handoffs: [],
};

export type SkyAction =
  /** `limit`: the run ended at a plan's limit or the bot's daily cap. */
  | { type: 'event'; threadId: string; botId: string | null; runId: string; kind: string; at: number; limit?: boolean }
  /** Main refused the bot's message at its daily cap: nothing ran. */
  | { type: 'limit'; botId: string }
  /** Approvals still waiting on the person when the app opened (approval.listPending per bot thread). */
  | { type: 'pending'; items: readonly { runId: string; threadId: string; botId: string }[] }
  /** The person answered what this run waited for. */
  | { type: 'answered'; runId: string }
  | { type: 'handoffDone'; id: string };

export function skyReducer(state: SkyLive, action: SkyAction): SkyLive {
  switch (action.type) {
    case 'pending': {
      const runs = new Map(state.runs);
      for (const item of action.items) {
        if (runs.has(item.runId) || state.ended.includes(item.runId)) continue;
        runs.set(item.runId, { botId: item.botId, threadId: item.threadId, state: 'waiting' });
      }
      return runs.size === state.runs.size ? state : { ...state, runs };
    }
    case 'handoffDone': {
      const handoffs = state.handoffs.filter((h) => h.id !== action.id);
      return handoffs.length === state.handoffs.length ? state : { ...state, handoffs };
    }
    case 'answered': {
      const run = state.runs.get(action.runId);
      return run?.state === 'waiting' ? { ...state, runs: new Map(state.runs).set(action.runId, { ...run, state: 'thinking' }) } : state;
    }
    case 'limit':
      return { ...state, stopped: new Map(state.stopped).set(action.botId, 'limit') };
    case 'event':
      return onEvent(state, action);
  }
}

function onEvent(state: SkyLive, a: Extract<SkyAction, { type: 'event' }>): SkyLive {
  if (state.ended.includes(a.runId)) return state;
  const known = state.runs.get(a.runId);
  const botId = known?.botId ?? a.botId;
  if (!botId) return state;

  const runs = new Map(state.runs);
  if (a.kind === 'result' || a.kind === 'error') {
    runs.delete(a.runId);
    const stopped = new Map(state.stopped);
    if (a.limit) stopped.set(botId, 'limit');
    else if (a.kind === 'error') stopped.set(botId, 'error');
    else stopped.delete(botId);
    const lastEnded = new Map(state.lastEnded);
    lastEnded.set(a.threadId, { botId, at: a.at });
    return { ...state, runs, stopped, lastEnded, ended: [...state.ended, a.runId].slice(-ENDED_KEEP) };
  }

  const next: LiveRun['state'] = a.kind === 'approval_request' ? 'waiting' : 'thinking';
  // A usage line while the card waits does not mean the person answered.
  const runState = known?.state === 'waiting' && a.kind === 'usage' ? 'waiting' : next;
  if (known && known.state === runState) return state;
  runs.set(a.runId, { botId, threadId: a.threadId, state: runState });

  let { stopped, handoffs } = state;
  if (!known) {
    if (stopped.has(botId)) {
      const left = new Map(stopped);
      left.delete(botId);
      stopped = left;
    }
    // A new run right after another member's in the same thread: the turn was handed over.
    const prev = state.lastEnded.get(a.threadId);
    if (prev && prev.botId !== botId && a.at - prev.at <= HANDOFF_MS) {
      handoffs = [...handoffs, { id: a.runId, from: prev.botId, to: botId, threadId: a.threadId, at: a.at }];
    }
  }
  return { ...state, runs, stopped, handoffs };
}

/** Each bot's state: waiting for you beats working, which beats a stop. */
export function botStates(live: SkyLive): Map<string, BotState> {
  const out = new Map<string, BotState>(live.stopped);
  for (const run of live.runs.values()) {
    if (run.state === 'waiting') out.set(run.botId, 'waiting');
    else if (out.get(run.botId) !== 'waiting') out.set(run.botId, 'thinking');
  }
  return out;
}
