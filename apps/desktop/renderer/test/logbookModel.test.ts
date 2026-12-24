import { describe, expect, it } from 'vitest';
import type { AuditEntry } from '../src/bridge';
import {
  dayLabel,
  describeEntry,
  filterPayload,
  groupByDay,
  kindsOf,
  lineText,
  liveStepReducer,
  seedPendingSteps,
  matchesFilter,
  mergeEntries,
  type LiveStep,
} from '../src/logbook/model';
import { sampleAudit } from '../src/logbook/sampleLog';
import type { RunEvent } from '../src/chat/chatState';

// P4-F1: the logbook's pure parts. A fixed "now" keeps days stable.
const NOW = new Date(2026, 11, 11, 18, 30);
const at = (daysAgo: number, h: number, m = 0) => new Date(2026, 11, 11 - daysAgo, h, m).toISOString();

let nextId = 1;
function entry(kind: AuditEntry['kind'], summary: string, extra: Partial<AuditEntry> = {}): AuditEntry {
  return { id: nextId++, at: at(0, 9), kind, threadId: null, runId: null, botId: null, roomId: null, summary, ...extra };
}
const say = (e: AuditEntry) => lineText(describeEntry(e));

describe('logbook filters', () => {
  it('maps each kind filter to the kinds main is asked for', () => {
    expect(kindsOf('all')).toBeUndefined();
    expect(kindsOf('tools')).toEqual(['tool_call']);
    expect(kindsOf('team')).toEqual(['bot_change', 'room_change']);
    expect(kindsOf('keys')).toEqual(['secret_put', 'secret_delete']);
    expect(kindsOf('routines')).toEqual(['routine_change', 'routine_run']);
    expect(kindsOf('jobs')).toEqual(['job_change']);
    expect(filterPayload({ kind: 'all', botId: null })).toEqual({});
    expect(filterPayload({ kind: 'approvals', botId: 'b1' })).toEqual({ kinds: ['approval_decision'], botId: 'b1' });
  });

  it('tells whether a live entry belongs under the filter', () => {
    const tool = entry('tool_call', 'Bash: ls', { botId: 'b1' });
    expect(matchesFilter(tool, { kind: 'all', botId: null })).toBe(true);
    expect(matchesFilter(tool, { kind: 'tools', botId: 'b1' })).toBe(true);
    expect(matchesFilter(tool, { kind: 'tools', botId: 'b2' })).toBe(false);
    expect(matchesFilter(tool, { kind: 'keys', botId: null })).toBe(false);
    expect(matchesFilter(entry('secret_put', 'openai'), { kind: 'all', botId: 'b1' })).toBe(false);
  });
});

describe('logbook list', () => {
  it('merges pages and live entries newest first, each id once', () => {
    const a = entry('secret_put', 'a');
    const b = entry('secret_put', 'b');
    const c = entry('secret_put', 'c');
    expect(mergeEntries([b, a], [c, b]).map((e) => e.id)).toEqual([c.id, b.id, a.id]);
    // A live entry lands on top of what is shown.
    const live = entry('tool_call', 'Bash: pwd');
    expect(mergeEntries([c, b, a], [live])[0]).toBe(live);
  });

  it('groups by local day in the order given, and names today and yesterday', () => {
    const list = [
      entry('tool_call', 'x', { at: at(0, 17) }),
      entry('tool_call', 'x', { at: at(0, 8) }),
      entry('tool_call', 'x', { at: at(1, 23, 59) }),
      entry('tool_call', 'x', { at: at(4, 10) }),
      entry('tool_call', 'x', { at: 'not a time' }),
    ];
    const days = groupByDay(list);
    expect(days.map((d) => [d.day, d.entries.length])).toEqual([
      ['2026-12-11', 2],
      ['2026-12-10', 1],
      ['2026-12-07', 1],
      ['', 1],
    ]);
    expect(days.map((d) => dayLabel(d.day, NOW))).toEqual(['Today', 'Yesterday', 'Mon 7 Dec', 'Date not recorded']);
  });
});

describe('logbook words', () => {
  it('reads the shapes main writes into plain English', () => {
    const cases: [AuditEntry, string][] = [
      [entry('tool_call', 'Bash: git status'), 'Ran a command'],
      [entry('approval_decision', 'Bash: approved by user'), 'You allowed a command'],
      [entry('approval_decision', 'Write: denied by user'), 'You said no to a change to a file'],
      [entry('approval_decision', 'Bash: denied by timeout'), 'No answer in time, so a command was declined'],
      [entry('approval_decision', 'Edit: approved by policy'), "The bot's approval level allowed a change to a file"],
      [entry('run_stop', 'kill switch: 3 running'), 'You stopped everything (3 running)'],
      [entry('run_stop', 'stopped: cap'), 'Stopped at the daily cap for all bots'],
      [entry('run_stop', 'cancelled'), 'You stopped this run'],
      [entry('secret_put', 'openai'), 'Saved the key openai'],
      [entry('secret_delete', 'openai'), 'Removed the key openai'],
      [entry('bot_change', 'created: Researcher'), 'Added the bot Researcher'],
      [entry('bot_change', 'updated: Rawi (name, rolePrompt, mystery)'), 'Changed Rawi: name, role, mystery'],
      [entry('bot_change', 'archived'), 'Archived a bot; its chats are kept'],
      [entry('room_change', 'created: Launch'), 'Added the room Launch'],
      [entry('room_change', 'deleted'), 'Deleted a room'],
      [entry('routine_change', 'deleted: Morning brief'), 'Deleted the routine Morning brief'],
      [entry('routine_run', 'Summary: done (catch_up)'), 'Summary: finished, catching up a missed time'],
    ];
    for (const [e, words] of cases) expect(say(e), e.summary).toBe(words);
  });

  it('says each step of a goal-mode job in words', () => {
    const cases: [string, string][] = [
      ['Build the site: started', 'Started working on Build the site'],
      ['Build the site: planned 4 steps', 'Build the site: planned 4 steps'],
      ['Build the site: planned 1 step', 'Build the site: planned 1 step'],
      ['Build the site: step 2 passed', 'Build the site: step 2 passed its check'],
      ['Build the site: step 3 failed', "Build the site: step 3 didn't pass its check"],
      ['Build the site: blocked (payment)', 'Build the site: needs you for a payment'],
      ['Build the site: blocked (stuck)', 'Build the site: needs you for a step that keeps failing'],
      ['Build the site: blocked (run_check)', 'Build the site: needs you for permission to run a workspace script'],
      ['Build the site: answered', 'Build the site: your answer came in, so it went on'],
      ['Build the site: done', 'Build the site: done, every step proven'],
      ['Build the site: failed', 'Build the site: ended without finishing'],
      ['Fix: it: cancelled', 'Fix: it: stopped'],
    ];
    for (const [summary, words] of cases) {
      const e = entry('job_change', summary);
      expect(say(e), summary).toBe(words);
      expect(describeEntry(e).tag).toBe('logTagJob');
    }
    for (const odd of ['Build: blocked (mystery)', 'Build: step two passed', 'no event here']) {
      expect(describeEntry(entry('job_change', odd)).template, odd).toBe('logRaw');
    }
  });

  it("keeps the tool's own name and its target as engine text under the line, and a refusal code as detail", () => {
    const tool = describeEntry(entry('tool_call', 'Bash: git push https://‹secret:github-token›@github.com/o/r'));
    expect(tool.icon).toBe('shell');
    expect(lineText(tool)).toBe('Ran a command');
    expect(describeEntry(entry('approval_decision', 'Bash: approved by user')).detail).toBe('Bash');
    expect(tool.detail).toBe('Bash: git push https://‹secret:github-token›@github.com/o/r');
    expect(describeEntry(entry('tool_call', 'Read: a.md')).icon).toBe('file');
    const refused = describeEntry(entry('routine_run', 'Brief: refused (schedule, ROOM_CAP_REACHED)'));
    expect(refused.detail).toBe('ROOM_CAP_REACHED');
    expect(lineText(refused)).toBe("Brief: didn't start, on time");
  });

  it('shows anything else exactly as main wrote it, never a guess', () => {
    for (const s of ['stopped: something new', 'Bash: maybe by user', 'odd: shape (x']) {
      const kind = s.startsWith('stopped') ? 'run_stop' : s.startsWith('Bash') ? 'approval_decision' : 'routine_run';
      const words = describeEntry(entry(kind, s));
      expect(words.template).toBe('logRaw');
      expect(lineText(words)).toBe(s);
    }
  });

  it('describes every kind of the sample log without raw fallbacks', () => {
    for (const e of sampleAudit(NOW).map((x, i) => ({ ...x, id: i + 1 }))) {
      const words = describeEntry(e);
      expect(words.template, e.summary).not.toBe('logRaw');
      expect(lineText(words)).not.toMatch(/\{\w+\}/);
    }
  });
});

describe('happening now', () => {
  const ev = (e: Record<string, unknown>) => e as unknown as RunEvent;
  it('keeps each run’s latest step, newest first, until its result or error', () => {
    let steps: readonly LiveStep[] = [];
    steps = liveStepReducer(steps, { threadId: 't1', botId: 'b1', event: ev({ runId: 'r1', seq: 0, type: 'tool_call', toolCallId: 'a', name: 'Read', input: {} }), target: 'a.md' });
    steps = liveStepReducer(steps, { threadId: 't2', botId: null, event: ev({ runId: 'r2', seq: 0, type: 'tool_call', toolCallId: 'b', name: 'Grep', input: {} }) });
    steps = liveStepReducer(steps, {
      threadId: 't1',
      botId: 'b1',
      event: ev({ runId: 'r1', seq: 1, type: 'approval_request', approvalId: 'p', toolCallId: 'c', tool: 'Bash', summary: 'rm -rf build', risk: 'high' }),
    });
    expect(steps.map((s) => [s.runId, s.kind, s.tool, s.target])).toEqual([
      ['r1', 'approval', 'Bash', 'rm -rf build'],
      ['r2', 'tool', 'Grep', null],
    ]);
    const same = liveStepReducer(steps, { threadId: 't1', botId: 'b1', event: ev({ runId: 'r1', seq: 2, type: 'text_delta', text: 'x' }) });
    expect(same).toBe(steps);
    steps = liveStepReducer(steps, { threadId: 't1', botId: 'b1', event: ev({ runId: 'r1', seq: 3, type: 'result', status: 'completed' }) });
    steps = liveStepReducer(steps, { threadId: 't2', botId: null, event: ev({ runId: 'r2', seq: 1, type: 'error', code: 'NETWORK', message: '', retryable: true }) });
    expect(steps).toEqual([]);
  });
});

describe('seedPendingSteps', () => {
  const ev = (e: Record<string, unknown>) => e as unknown as RunEvent;
  const seed = (runId: string) => ({ runId, threadId: 't1', botId: 'b1', tool: 'Bash', summary: 'del build' });

  it('adds approvals already waiting after the live steps', () => {
    const steps = liveStepReducer([], {
      threadId: 't2',
      botId: null,
      event: ev({ runId: 'r1', seq: 0, type: 'tool_call', toolCallId: 'a', name: 'Read', input: {} }),
    });
    expect(seedPendingSteps(steps, [seed('r2')], new Set())).toEqual([
      ...steps,
      { runId: 'r2', threadId: 't1', botId: 'b1', kind: 'approval', tool: 'Bash', target: 'del build' },
    ]);
  });

  it('leaves a run that already has a step, or that ended meanwhile', () => {
    const steps = liveStepReducer([], {
      threadId: 't1',
      botId: 'b1',
      event: ev({ runId: 'r1', seq: 3, type: 'tool_call', toolCallId: 'a', name: 'Read', input: {} }),
    });
    expect(seedPendingSteps(steps, [seed('r1'), seed('r2')], new Set(['r2']))).toBe(steps);
  });
});
