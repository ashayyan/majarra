import type { RunEvent } from '../chat/chatState';
import { toolAct, toolTarget, type ToolAct } from '../chat/tools';
import { toolWants, toolWords } from '../chat/toolWords';
import { fillTemplate } from '../galaxy/model';
import { translate } from '../i18n';

/**
 * Every run in progress, whatever chat it belongs to, from the same run.event stream the galaxy
 * reads: what each bot does now, what waits for the person, and whether anything runs at all.
 * (galaxy/live.ts keeps the bots' states and hand-offs and leaves plain chats out.)
 */
export interface LiveRun {
  runId: string;
  threadId: string;
  botId: string | null;
  doing: 'thinking' | 'writing' | 'tool' | 'waiting';
  /** With `tool`: the verb in front of the line. Without one the line is already the whole step in words. */
  act?: ToolAct;
  /** With `tool`: the call itself, for a chat that is opened while it runs. */
  tool?: { toolCallId: string; name: string; input: unknown };
  /** What a tool works on, or what is asked of the person. Bot text: shown as is. */
  line: string | null;
  /** When it was first seen, as Date.now(). */
  since: number;
  /** While it waits: when it asked. */
  asked?: number;
  /** While it waits: the step it was on, which an allow lets go ahead. */
  held?: Pick<LiveRun, 'act' | 'line' | 'tool'>;
}

export interface LiveRuns {
  runs: ReadonlyMap<string, LiveRun>;
  /** Runs that ended, so a late event does not wake one. */
  ended: readonly string[];
}

export const NO_RUNS: LiveRuns = { runs: new Map(), ended: [] };
const ENDED_KEEP = 200;

export type RunsAction =
  /** A run began; its engine has said nothing yet. */
  | { type: 'started'; runId: string; threadId: string; botId: string | null; at: number }
  | { type: 'event'; threadId: string; botId: string | null; at: number; event: RunEvent }
  /** One of a run's questions was answered, here or elsewhere. `left`: what it still asks, oldest first. */
  | { type: 'answered'; runId: string; approved: boolean; left: readonly string[]; at: number }
  /** Approvals that waited since before the app opened. */
  | { type: 'pending'; items: readonly { runId: string; threadId: string; botId: string | null; line: string; at: number }[] };

/** What a question asks for, in one line: "Wants to run dir". */
export function askLine(tool: string, summary: string): string {
  if (toolAct(tool) === 'running') return fillTemplate(translate('toolWantsRun'), { command: summary });
  // What some tools were called with comes as data, which says nothing to a person.
  return summary === '' || /^[{[]/.test(summary) ? toolWants(tool) : `${toolWants(tool)}: ${summary}`;
}

/** What an event says the run does now; null when it says nothing about that. */
function doingOf(event: RunEvent): Pick<LiveRun, 'doing' | 'act' | 'line' | 'tool'> | null {
  switch (event.type) {
    case 'text_delta':
      return { doing: 'writing', line: null };
    case 'tool_call': {
      const target = toolTarget(event.input)?.replace(/^https?:\/\/(www\.)?/, '');
      const act = target === undefined ? null : toolAct(event.name);
      const tool = { toolCallId: event.toolCallId, name: event.name, input: event.input };
      return act ? { doing: 'tool', act, line: target ?? '', tool } : { doing: 'tool', line: toolWords(event.name, 'doing'), tool };
    }
    case 'approval_request':
      return { doing: 'waiting', line: askLine(event.tool, event.summary) };
    default:
      return null;
  }
}

export function runsReducer(state: LiveRuns, action: RunsAction): LiveRuns {
  if (action.type === 'pending') {
    const fresh = action.items.filter((i) => !state.runs.has(i.runId) && !state.ended.includes(i.runId));
    if (fresh.length === 0) return state;
    const runs = new Map(state.runs);
    for (const { at, ...item } of fresh) runs.set(item.runId, { ...item, doing: 'waiting', since: at, asked: at });
    return { ...state, runs };
  }
  if (action.type === 'started') {
    const { runId, threadId, botId, at } = action;
    if (state.runs.has(runId) || state.ended.includes(runId)) return state;
    return { ...state, runs: new Map(state.runs).set(runId, { runId, threadId, botId, doing: 'thinking', line: null, since: at }) };
  }
  if (action.type === 'answered') return onAnswered(state, action);
  const { event, threadId, botId, at } = action;
  if (state.ended.includes(event.runId)) return state;
  if (event.type === 'result' || event.type === 'error') {
    const runs = new Map(state.runs);
    runs.delete(event.runId);
    return { runs, ended: [...state.ended, event.runId].slice(-ENDED_KEEP) };
  }
  const known = state.runs.get(event.runId);
  const next = doingOf(event);
  // A usage line and the like say nothing new about a run already here.
  if (known && (next === null || (known.doing === next.doing && known.act === next.act && known.line === next.line && known.tool?.toolCallId === next.tool?.toolCallId))) return state;
  const run: LiveRun = {
    runId: event.runId,
    threadId,
    botId: known?.botId ?? botId,
    since: known?.since ?? at,
    ...(next ?? { doing: 'thinking', line: null }),
    ...(next?.doing === 'waiting' && { asked: at }),
    ...(next?.doing === 'waiting' && known && heldStep(known)),
  };
  return { ...state, runs: new Map(state.runs).set(event.runId, run) };
}

const heldStep = (run: LiveRun): Pick<LiveRun, 'held'> => {
  if (run.doing === 'tool') return { held: { line: run.line, ...(run.act && { act: run.act }), ...(run.tool && { tool: run.tool }) } };
  return run.held ? { held: run.held } : {};
};

/** The run goes on the moment its last question is answered: its next event may be minutes away. */
function onAnswered(state: LiveRuns, { runId, approved, left, at }: Extract<RunsAction, { type: 'answered' }>): LiveRuns {
  const run = state.runs.get(runId);
  // A question asked since is still open.
  if (run?.doing !== 'waiting' || (run.asked ?? 0) > at) return state;
  const { held, ...rest } = run;
  delete rest.asked;
  const next: LiveRun =
    left[0] !== undefined ? { ...run, line: left[0] }
    : approved && held ? { ...rest, ...held, doing: 'tool' }
    : { ...rest, doing: 'thinking', line: null };
  return { ...state, runs: new Map(state.runs).set(runId, next) };
}
