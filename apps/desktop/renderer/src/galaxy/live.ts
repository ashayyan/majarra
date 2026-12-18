/**
 * The galaxy's live state (P2-F1): which bot is working, which is waiting for you, and the
 * hand-offs between room members, read from the run.event stream main already sends. Pure, so
 * the reducer is tested without a bridge; useSkyLive feeds it.
 *
 * A run belongs to a bot when its payload names one (a room member, P2-B2) or when its thread is
 * a bot's thread (thread.botId, P2-B1). Runs of a plain chat belong to nobody and are ignored.
 */
import type { BotState } from './model';
import type { RunEvent } from '../chat/chatState';

/** A member's run that starts this soon after another member's run ended in the same thread is a hand-off. */
export const HANDOFF_MS = 20_000;
/** How long a comet stays on screen: BRAND.md §6, 3 s in 12 steps. */
export const COMET_MS = 3_000;
/** Ended run ids kept so a late usage event never wakes a finished run. */
const ENDED_KEEP = 200;

export interface LiveRun {
  botId: string;
  threadId: string;
  state: Exclude<BotState, 'idle' | 'error'>;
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
  /** Bots whose last run in some thread stopped on an engine error, until they run again. */
  errored: ReadonlySet<string>;
  /** Per thread: who finished last, and when. */
  lastEnded: ReadonlyMap<string, { botId: string; at: number }>;
  handoffs: readonly Handoff[];
}

export const EMPTY_SKY: SkyLive = {
  runs: new Map(),
  ended: [],
  errored: new Set(),
  lastEnded: new Map(),
  handoffs: [],
};

export type SkyAction =
  | { type: 'event'; threadId: string; botId: string | null; runId: string; kind: RunEvent['type']; at: number }
  /** Approvals still waiting on the person when the app opened (approval.listPending per bot thread). */
  | { type: 'pending'; items: readonly { runId: string; threadId: string; botId: string }[] }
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
    const errored = new Set(state.errored);
    if (a.kind === 'error') errored.add(botId);
    else errored.delete(botId);
    const lastEnded = new Map(state.lastEnded);
    lastEnded.set(a.threadId, { botId, at: a.at });
    return { ...state, runs, errored, lastEnded, ended: [...state.ended, a.runId].slice(-ENDED_KEEP) };
  }

  const runState: LiveRun['state'] =
    a.kind === 'approval_request' ? 'waiting' :
    a.kind === 'text_delta' ? 'writing' :
    a.kind === 'tool_call' ? 'tool' :
    known?.state ?? 'thinking';
  if (known && known.state === runState) return state;
  runs.set(a.runId, { botId, threadId: a.threadId, state: runState });

  let { errored, handoffs } = state;
  if (!known) {
    if (errored.has(botId)) {
      const left = new Set(errored);
      left.delete(botId);
      errored = left;
    }
    // A new run right after another member's in the same thread: the turn was handed over.
    const prev = state.lastEnded.get(a.threadId);
    if (prev && prev.botId !== botId && a.at - prev.at <= HANDOFF_MS) {
      handoffs = [...handoffs, { id: a.runId, from: prev.botId, to: botId, threadId: a.threadId, at: a.at }];
    }
  }
  return { ...state, runs, errored, handoffs };
}

const PRIORITY: Record<BotState, number> = { idle: 0, error: 1, thinking: 2, writing: 3, tool: 4, waiting: 5 };

/** A pending approval beats any concurrent activity, which beats a stopped run. */
export function botStates(live: SkyLive): Map<string, BotState> {
  const out = new Map<string, BotState>();
  for (const id of live.errored) out.set(id, 'error');
  for (const run of live.runs.values()) {
    if (PRIORITY[run.state] > PRIORITY[out.get(run.botId) ?? 'idle']) out.set(run.botId, run.state);
  }
  return out;
}
