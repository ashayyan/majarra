/** God mode's report and history, and Never rules, in the mock bridge (package 1). */
import { answer, fields, notReady, type MockPackage } from './packages';

const SESSION = '6d0de000-0000-4000-8000-000000000001';
const THREAD = '3f1c2a8e-6b1d-4c1e-9f3a-1a2b3c4d5e01';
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
const HISTORY = {
  sessions: [
    { id: SESSION, goal: GOAL, target: PC, startedAt: '2026-12-24T08:10:00.000Z', ended: null, waiting: 2 },
    { id: '6d0de000-0000-4000-8000-000000000002', goal: 'Sort the invoices', target: PC, startedAt: '2026-12-21T19:00:00.000Z', ended: 'done', waiting: 0 },
  ],
};

export const createGodMock: MockPackage = () => (channel, payload) => {
  const p = fields(payload);
  switch (channel) {
    case 'godMode.report':
      return answer(p.id === SESSION ? SAMPLE_GOD_REPORT : null);
    case 'godMode.history':
      return answer(HISTORY);
    case 'godMode.enable':
      return fields(p.target).kind === 'machine' || p.minutes === 720 || p.minutes === 4320 ? notReady : undefined;
    case 'settings.setAutoReview':
      return p.allowLow === true ? notReady : undefined;
    case 'job.answer':
      return p.position !== undefined ? notReady : undefined;
    case 'godMode.confirm':
    case 'godMode.answer':
    case 'godMode.openPage':
    case 'godMode.restore':
    case 'settings.addNeverRule':
      return notReady;
    default:
      return undefined;
  }
};
