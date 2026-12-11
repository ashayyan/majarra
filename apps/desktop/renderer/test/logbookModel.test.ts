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
const say = (e: AuditEntry, locale: 'ar' | 'en') => lineText(describeEntry(e, locale), locale);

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

  it('groups by local day in the order given, and names today and yesterday in both languages', () => {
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
    expect(days.map((d) => dayLabel(d.day, 'en', NOW))).toEqual(['Today', 'Yesterday', 'Mon 7 Dec', 'Date not recorded']);
    expect(days.map((d) => dayLabel(d.day, 'ar', NOW)).slice(0, 2)).toEqual(['اليوم', 'أمس']);
    expect(dayLabel('2026-12-07', 'ar', NOW)).toMatch(/ديسمبر/);
  });
});

describe('logbook words', () => {
  it('reads the shapes main writes into plain English and Arabic', () => {
    const cases: [AuditEntry, string, string][] = [
      [entry('tool_call', 'Bash: git status'), 'Used Bash', 'استخدم Bash'],
      [entry('approval_decision', 'Bash: approved by user'), 'You allowed Bash', 'سمحت بـ Bash'],
      [entry('approval_decision', 'Write: denied by user'), 'You said no to Write', 'رفضت Write'],
      [entry('approval_decision', 'Bash: denied by timeout'), 'Bash was declined: no answer in time', 'رُفضت Bash: لم يصل رد في الوقت'],
      [entry('approval_decision', 'Edit: approved by policy'), "Edit went ahead under the bot's approval level", 'مضت Edit وفق مستوى موافقة البوت'],
      [entry('run_stop', 'kill switch: 3 running'), 'You stopped everything (3 running)', 'أوقفت كل شيء (التشغيلات الجارية: 3)'],
      [entry('run_stop', 'stopped: cap'), 'Stopped at the daily cap', 'توقّف عند الحد اليومي'],
      [entry('run_stop', 'cancelled'), 'You stopped this run', 'أوقفت هذا التشغيل'],
      [entry('secret_put', 'openai'), 'Saved the key openai', 'حفظت المفتاح openai'],
      [entry('secret_delete', 'openai'), 'Removed the key openai', 'حذفت المفتاح openai'],
      [entry('bot_change', 'created: الباحث'), 'Added the planet الباحث', 'أضفت الكوكب الباحث'],
      [entry('bot_change', 'updated: Rawi (name, rolePrompt, mystery)'), 'Changed Rawi: name, role, mystery', 'عدّلت Rawi: الاسم، الدور، mystery'],
      [entry('bot_change', 'archived'), 'Archived a planet; its chats are kept', 'أرشفت كوكبًا، ومحادثاته باقية'],
      [entry('room_change', 'created: Launch'), 'Drew the constellation Launch', 'رسمت الكوكبة Launch'],
      [entry('room_change', 'deleted'), 'Removed a constellation', 'حذفت كوكبة'],
      [entry('routine_change', 'deleted: Morning brief'), 'Removed the scheduled task Morning brief', 'حذفت المهمة المجدولة Morning brief'],
      [entry('routine_run', 'ملخص: done (catch_up)'), 'ملخص: finished, catching up a missed time', 'ملخص: اكتملت، تعوّض موعدًا فاتها'],
    ];
    for (const [e, en, ar] of cases) {
      expect(say(e, 'en'), e.summary).toBe(en);
      expect(say(e, 'ar'), e.summary).toBe(ar);
    }
  });

  it('says each step of a goal-mode job in words, in both languages', () => {
    const cases: [string, string, string][] = [
      ['Build the site: started', 'Started working on Build the site', 'بدأ العمل على Build the site'],
      ['Build the site: planned 4 steps', 'Build the site: planned 4 steps', 'Build the site: وضع خطة عدد خطواتها 4'],
      ['Build the site: planned 1 step', 'Build the site: planned 1 step', 'Build the site: وضع خطة من خطوة واحدة'],
      ['Build the site: step 2 passed', 'Build the site: step 2 passed its check', 'Build the site: اجتازت الخطوة 2 فحصها'],
      ['Build the site: step 3 failed', "Build the site: step 3 didn't pass its check", 'Build the site: لم تجتز الخطوة 3 فحصها'],
      ['Build the site: blocked (payment)', 'Build the site: waiting on you for a payment', 'Build the site: ينتظرك من أجل دفعة'],
      ['Build the site: blocked (stuck)', 'Build the site: waiting on you for a step that keeps failing', 'Build the site: ينتظرك من أجل خطوة تتعثّر'],
      ['Build the site: blocked (run_check)', 'Build the site: waiting on you for permission to run a workspace script', 'Build the site: ينتظرك من أجل إذن بتشغيل سكربت من مساحة العمل'],
      ['Build the site: answered', 'Build the site: your answer came in, so it went on', 'Build the site: وصل ردّك فتابع العمل'],
      ['Build the site: done', 'Build the site: done, every step proven', 'Build the site: اكتمل، وكل خطوة مثبتة'],
      ['Build the site: failed', 'Build the site: ended without finishing', 'Build the site: انتهى دون أن يكتمل'],
      ['Fix: it: cancelled', 'Fix: it: stopped', 'Fix: it: توقّف'],
    ];
    for (const [summary, en, ar] of cases) {
      const e = entry('job_change', summary);
      expect(say(e, 'en'), summary).toBe(en);
      expect(say(e, 'ar'), summary).toBe(ar);
      expect(describeEntry(e, 'en').tag).toBe('logTagJob');
    }
    for (const odd of ['Build: blocked (mystery)', 'Build: step two passed', 'no event here']) {
      expect(describeEntry(entry('job_change', odd), 'en').template, odd).toBe('logRaw');
    }
  });

  it('keeps a tool target as engine text under the line, and a refusal code as detail', () => {
    const tool = describeEntry(entry('tool_call', 'Bash: git push https://‹secret:github-token›@github.com/o/r'), 'en');
    expect(tool.icon).toBe('shell');
    expect(tool.parts.tool).toEqual({ text: 'Bash', ltr: true });
    expect(tool.detail).toBe('git push https://‹secret:github-token›@github.com/o/r');
    expect(describeEntry(entry('tool_call', 'Read: a.md'), 'en').icon).toBe('file');
    const refused = describeEntry(entry('routine_run', 'Brief: refused (schedule, ROOM_CAP_REACHED)'), 'ar');
    expect(refused.detail).toBe('ROOM_CAP_REACHED');
    expect(lineText(refused, 'ar')).toBe('Brief: لم تبدأ، في موعدها');
  });

  it('shows anything else exactly as main wrote it, never a guess', () => {
    for (const s of ['stopped: something new', 'Bash: maybe by user', 'odd: shape (x']) {
      const kind = s.startsWith('stopped') ? 'run_stop' : s.startsWith('Bash') ? 'approval_decision' : 'routine_run';
      const words = describeEntry(entry(kind, s), 'ar');
      expect(words.template).toBe('logRaw');
      expect(lineText(words, 'ar')).toBe(s);
    }
  });

  it('describes every kind of the sample log in both languages without raw fallbacks', () => {
    for (const e of sampleAudit(NOW).map((x, i) => ({ ...x, id: i + 1 }))) {
      for (const locale of ['ar', 'en'] as const) {
        const words = describeEntry(e, locale);
        expect(words.template, e.summary).not.toBe('logRaw');
        expect(lineText(words, locale)).not.toMatch(/\{\w+\}/);
      }
    }
  });
});

describe('on the road now', () => {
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
