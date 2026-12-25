/**
 * A sample logbook for the plain Vite dev page and tests (P4-F1): every kind main writes, in the
 * shapes main writes them (English machine summaries, already redacted), over today, yesterday
 * and an older day, on the sample bots and room. Oldest first, as the mock's `audit` option takes.
 */
import type { AuditEntry } from '../bridge';

const GENERAL = '7b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a01';
const RESEARCHER = '7b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a02';
const OPERATOR = '7b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a03';
const ROOM = '7b0c1d2e-3f40-4a51-8b62-7c8d9e0f1b01';
const GONE_BOT = '7b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a09';
const THREAD = '3f1c2a8e-6b1d-4c1e-9f3a-1a2b3c4d5e02';

type Row = [daysAgo: number, hhmm: string, kind: AuditEntry['kind'], summary: string, ids?: { botId?: string; roomId?: string; run?: boolean }];

const ROWS: readonly Row[] = [
  [6, '09:12', 'bot_change', 'created: Computer operator', { botId: OPERATOR }],
  [6, '09:14', 'secret_put', 'openai'],
  [6, '21:40', 'bot_change', 'created: Scout', { botId: GONE_BOT }],
  [5, '08:03', 'bot_change', 'deleted', { botId: GONE_BOT }],
  [2, '10:20', 'room_change', 'updated: Starter room (leadBotId, memberIds)', { roomId: ROOM }],
  [2, '10:31', 'routine_change', 'created: Morning summary', { botId: RESEARCHER }],
  [1, '09:00', 'routine_run', 'Morning summary: running (schedule)', { botId: RESEARCHER, run: true }],
  [1, '09:01', 'tool_call', 'WebSearch: Gulf shipping rates', { botId: RESEARCHER, run: true }],
  [1, '09:03', 'routine_run', 'Morning summary: done (schedule)', { botId: RESEARCHER, run: true }],
  [1, '16:45', 'tool_call', 'Bash: git push https://‹secret:github-token›@github.com/majarra/app', { botId: OPERATOR, run: true }],
  [1, '16:45', 'approval_decision', 'Bash: denied by timeout', { botId: OPERATOR, run: true }],
  [1, '16:46', 'run_stop', 'stopped: budget', { botId: OPERATOR, run: true }],
  [0, '08:30', 'bot_change', 'updated: Researcher (rolePrompt, tone)', { botId: RESEARCHER }],
  [0, '08:41', 'tool_call', 'Read: docs/ROADMAP.md', { botId: GENERAL, run: true }],
  [0, '08:42', 'tool_call', 'Bash: dir C:\\Users\\me\\Documents\\Majarra', { botId: OPERATOR, run: true }],
  [0, '08:42', 'approval_decision', 'Bash: approved by user', { botId: OPERATOR, run: true }],
  [0, '08:43', 'run_stop', 'kill switch: 2 running'],
  [0, '08:50', 'secret_delete', 'openai'],
];

/** The sample log relative to `now`, oldest first. */
export function sampleAudit(now: Date = new Date()): Omit<AuditEntry, 'id'>[] {
  return ROWS.map(([daysAgo, hhmm, kind, summary, ids = {}], i) => {
    const [h = 0, m = 0] = hhmm.split(':').map(Number);
    const at = new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo, h, m, i % 60);
    // Keep today's lines in the past even early in the morning.
    const when = at.getTime() > now.getTime() ? new Date(now.getTime() - (ROWS.length - i) * 60_000) : at;
    return {
      at: when.toISOString(),
      kind,
      threadId: ids.run ? THREAD : null,
      runId: ids.run ? `sample-run-${i}` : null,
      botId: ids.botId ?? null,
      roomId: ids.roomId ?? null,
      summary,
    };
  });
}
