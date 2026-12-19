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
  /** What the run is doing: reading a tool's target or writing its reply. */
  activity?: 'reading' | 'writing' | undefined;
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
  /** Bots whose last run in some thread stopped on an engine error, until they run again;
      the map keeps the failing thread so "See why" opens that exact conversation. */
  errored: ReadonlyMap<string, string>;
  /** Per thread: who finished last, and when; completed marks a successful result only. */
  lastEnded: ReadonlyMap<string, { botId: string; at: number; completed?: boolean }>;
  handoffs: readonly Handoff[];
}

export const EMPTY_SKY: SkyLive = {
  runs: new Map(),
  ended: [],
  errored: new Map(),
  lastEnded: new Map(),
  handoffs: [],
};

export type SkyAction =
  | {
      type: 'event';
      threadId: string;
      botId: string | null;
      runId: string;
      kind: string;
      toolName?: string;
      completed?: boolean;
      at: number;
    }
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
    const errored = new Map(state.errored);
    if (a.kind === 'error') errored.set(botId, a.threadId);
    else errored.delete(botId);
    const lastEnded = new Map(state.lastEnded);
    lastEnded.set(a.threadId, {
      botId,
      at: a.at,
      // A cancelled or errored run never celebrates; only a completed result does.
      ...(a.kind === 'result' && a.completed ? { completed: true } : {}),
    });
    return { ...state, runs, errored, lastEnded, ended: [...state.ended, a.runId].slice(-ENDED_KEEP) };
  }

  const next: LiveRun['state'] = a.kind === 'approval_request' ? 'waiting' : 'thinking';
  // A usage line while the card waits does not mean the person answered.
  const runState = known?.state === 'waiting' && a.kind === 'usage' ? 'waiting' : next;
  const activity =
    a.kind === 'usage'
      ? known?.activity
      : a.kind === 'text_delta'
        ? 'writing'
        : a.kind === 'tool_call' &&
            /^(read|read_file|readfile|read_text_file|grep|glob|search|webfetch|websearch)$/i.test(a.toolName ?? '')
          ? 'reading'
          : undefined;
  if (known && known.state === runState && known.activity === activity) return state;
  runs.set(a.runId, { botId, threadId: a.threadId, state: runState, activity });

  let { errored, handoffs } = state;
  if (!known) {
    if (errored.has(botId)) {
      const left = new Map(errored);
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

/** Each bot's state: waiting for you beats working, which beats a stop on an error. */
export function botStates(live: SkyLive): Map<string, BotState> {
  const out = new Map<string, BotState>();
  for (const id of live.errored.keys()) out.set(id, 'error');
  for (const run of live.runs.values()) {
    if (run.state === 'waiting') out.set(run.botId, 'waiting');
    else if (out.get(run.botId) !== 'waiting') out.set(run.botId, 'thinking');
  }
  return out;
}
