/** God mode's report and history, and Never rules, in the mock bridge (package 1). */
import type { GodModeSession } from '../bridge';
import { answer, fields, refuse, type MockPackage } from './packages';

const SESSION = '6d0de000-0000-4000-8000-000000000001';
const THREAD = '3f1c2a8e-6b1d-4c1e-9f3a-1a2b3c4d5e01';
const BOT = '7b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a01';
const GOAL = 'Put the new site online';
const PC = { kind: 'pc' };
const entry = (n: number, over: Record<string, unknown>) => ({
  id: `6d0de000-0000-4000-8000-0000000001${String(n).padStart(2, '0')}`,
  at: `2026-12-24T08:${String(10 + n)}:00.000Z`,
  kind: 'done',
  threadId: THREAD,
  itemPosition: null,
  text: '',
  why: null,
  parked: null,
  about: null,
  hasPage: false,
  answer: null,
  snapshotId: null,
  ...over,
});
const step = (position: number, title: string, path: string, over: Record<string, unknown> = {}) => ({
  position,
  title,
  evidence: { kind: 'file', path },
  status: 'done',
  attempts: 1,
  lastFailure: null,
  proof: `${path} is there`,
  needs: [],
  pays: false,
  ...over,
});

export const SAMPLE_GOD_REPORT = {
  session: {
    target: PC,
    status: 'on',
    waiting: 2,
    id: SESSION,
    scope: { kind: 'chat', threadId: THREAD },
    startedAt: '2026-12-24T08:10:00.000Z',
    endsAt: '2026-12-24T20:10:00.000Z',
    untilJobEnd: true,
    cap: 100,
    currency: 'USD',
    spent: 12,
  },
  goal: GOAL,
  ended: null,
  items: [
    step(0, 'Write the home page', 'site/index.html'),
    step(1, 'Write the prices page', 'site/prices.html'),
    step(2, 'Put it on the server', 'site/online.txt', { status: 'open', attempts: 0, proof: null, after: [0, 1], parked: { kind: 'login', text: 'Sign in to the hosting account' } }),
  ],
  entries: [
    entry(1, { kind: 'snapshot', text: 'Kept a copy of the site folder', snapshotId: '6d0de000-0000-4000-8000-000000000201' }),
    entry(2, { itemPosition: 0, text: 'Wrote the home page' }),
    entry(3, { kind: 'chose', itemPosition: 1, text: 'Three plans on the prices page', why: 'Your notes name three' }),
    entry(4, { kind: 'parked', itemPosition: 2, text: 'Sign in to the hosting account', parked: 'login', about: 'hosting.example.com', hasPage: true }),
    entry(5, { kind: 'parked', text: 'Which name should the site have?', parked: 'decision' }),
    entry(6, { kind: 'refused', text: 'Did not delete the old site', why: 'A Never rule covers it' }),
  ],
  more: false,
};
/** A session that ran out of time, with a step left undone and more changed on the computer. */
export const SAMPLE_GOD_PAST = {
  session: { ...SAMPLE_GOD_REPORT.session, scope: { kind: 'bot', botId: BOT }, waiting: 1, id: '6d0de000-0000-4000-8000-000000000002', startedAt: '2026-12-21T19:00:00.000Z', endsAt: '2026-12-21T23:00:00.000Z', cap: 50, spent: 9.5 },
  goal: 'Sort the invoices and send the summary',
  ended: 'window',
  items: [
    step(0, 'Rename the invoices by date', 'invoices/index.csv'),
    step(1, 'Send the summary to the accountant', 'invoices/summary.pdf', { status: 'open', attempts: 2, proof: null, lastFailure: 'The mail app was not connected' }),
  ],
  entries: [
    entry(21, { threadId: null, kind: 'snapshot', text: 'Renaming 42 files in invoices', snapshotId: '6d0de000-0000-4000-8000-000000000202' }),
    entry(22, { threadId: null, kind: 'changed', text: 'Installed qpdf 11.9', why: 'To join the PDF files' }),
    entry(23, { threadId: null, kind: 'keeps_running', text: 'A nightly backup of the invoices folder' }),
    entry(24, { threadId: null, kind: 'sent', text: 'A question to billing@example.com' }),
    entry(25, { threadId: null, kind: 'bought', text: 'One month of the PDF service, 9.50 USD' }),
    entry(26, { threadId: null, kind: 'refused', text: 'Turning off the firewall', why: 'security_off' }),
    entry(27, { threadId: null, kind: 'sent_back', text: 'Deleting the old folder for good', why: 'It moved the folder aside instead' }),
    entry(28, { threadId: null, kind: 'parked', itemPosition: 1, text: 'Connect the mail app', parked: 'connect', about: 'gmail' }),
  ],
  more: true,
};

type Report = { session: GodModeSession; goal: string | null; ended: string | null; items: Record<string, unknown>[]; entries: Record<string, unknown>[]; more: boolean };

const ANSWERS = ['allow', 'done', 'skip', 'text'];

export const createGodMock: MockPackage = (world) => {
  const reports = new Map<string, Report>();
  for (const sample of [SAMPLE_GOD_REPORT, SAMPLE_GOD_PAST]) reports.set(sample.session.id, structuredClone(sample) as unknown as Report);
  /** The sessions that were on here: each has a report, empty at first, that stays when it is stopped. */
  const wasOn = new Set<string>();
  const upToDate = () => {
    const on = world.godSessions();
    for (const session of on) {
      wasOn.add(session.id);
      const report = reports.get(session.id);
      if (!report) reports.set(session.id, { session, goal: null, ended: null, items: [], entries: [], more: false });
      else if (session.id !== SESSION) report.session = session;
    }
    for (const report of reports.values()) if (report.ended === null && wasOn.has(report.session.id) && !on.some((s) => s.id === report.session.id)) report.ended = 'person';
    // The live sample is in the list only where God mode is on with it.
    return [...reports.values()].filter((r) => r.ended !== null || wasOn.has(r.session.id)).sort((a, b) => Date.parse(b.session.startedAt) - Date.parse(a.session.startedAt));
  };
  const parked = (id: unknown) => {
    for (const report of reports.values()) for (const entry of report.entries) if (entry.id === id && entry.kind === 'parked') return { report, entry };
    return null;
  };
  return (channel, payload) => {
    const p = fields(payload);
    switch (channel) {
      case 'godMode.report':
        upToDate();
        return answer(reports.get(String(p.id)) ?? null);
      case 'godMode.history':
        return answer({
          sessions: upToDate()
            .slice(0, Number(p.limit))
            .map(({ session, goal, ended }) => ({ id: session.id, goal, target: session.target, startedAt: session.startedAt, ended, waiting: session.waiting })),
        });
      case 'godMode.answer': {
        const found = parked(p.entryId);
        if (!found || !ANSWERS.includes(String(p.answer))) return refuse('NOT_FOUND');
        const { report, entry: waits } = found;
        if (waits.answer !== null) return answer({ answered: false });
        waits.answer = p.answer;
        report.session = { ...report.session, waiting: (report.session.waiting ?? 0) - 1 };
        // A step that was skipped stays undone; the others go on.
        const step = report.items.find((i) => i.position === waits.itemPosition);
        if (step) delete step.parked;
        return answer({ answered: true });
      }
      case 'godMode.openPage':
        return answer({ opened: parked(p.entryId)?.entry.hasPage === true });
      case 'godMode.restore':
        return reports.get(String(p.sessionId))?.entries.some((e) => e.snapshotId === p.snapshotId) ? answer({ putBack: 3, keptNewer: ['site/notes.md'], notPutBack: [] }) : refuse('NOT_FOUND');
      default:
        return undefined;
    }
  };
};
