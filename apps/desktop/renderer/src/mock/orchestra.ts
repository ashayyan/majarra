/** Teams at work in the mock bridge (package 2). The first sample chat has a team; the others have none. */
import { answer, fields, refuse, type MockPackage } from './packages';

const THREAD = '3f1c2a8e-6b1d-4c1e-9f3a-1a2b3c4d5e01';
const claude = { engine: 'claude', model: null };
const codex = { engine: 'codex', model: null };
const roleThread = (n: number) => `0c4e0000-0000-4000-8000-00000000000${String(n)}`;

export const SAMPLE_TEAM_LIVE = {
  teamRunId: '0c4e0000-0000-4000-8000-000000000100',
  threadId: THREAD,
  teamId: '0c4e0000-0000-4000-8000-000000000200',
  teamName: 'Build and check',
  style: 'work',
  status: 'running',
  roles: [
    { roleId: 'plan', label: 'Planner', kind: 'planner', stage: 0, threadId: roleThread(1), used: claude, planned: claude, state: 'done', startedAt: '2026-12-24T09:00:00.000Z', seconds: 42 },
    { roleId: 'page', label: 'Page builder', kind: 'builder', stage: 1, threadId: roleThread(2), used: codex, planned: claude, state: 'working', startedAt: '2026-12-24T09:00:42.000Z', seconds: 130 },
    { roleId: 'words', label: 'Writer', kind: 'custom', stage: 1, threadId: roleThread(3), used: claude, planned: claude, state: 'needs_you', startedAt: '2026-12-24T09:00:42.000Z', seconds: 96 },
    { roleId: 'check', label: 'Reviewer', kind: 'reviewer', stage: 2, threadId: null, used: claude, planned: claude, state: 'waiting', startedAt: null, seconds: 0 },
  ],
  helpers: [{ threadId: roleThread(4), roleId: 'page', title: 'Look up the old colours', state: 'done', used: claude }],
  sentBack: 1,
  asks: { used: 3, max: 10 },
};

export const createOrchestraMock: MockPackage = ({ threads, push }) => {
  const live = structuredClone(SAMPLE_TEAM_LIVE) as { status: string };
  const chat = (id: unknown) => threads.find((t) => t.id === id);
  return (channel, payload) => {
    const p = fields(payload);
    switch (channel) {
      case 'team.live':
        return answer({ live: p.threadId === THREAD ? live : null });
      case 'team.check':
        return answer({ ok: true, problems: [] });
      case 'thread.setTeam': {
        const thread = chat(p.threadId);
        if (!thread || thread.roomId !== undefined) return refuse('NOT_FOUND');
        if (p.teamId === null) delete thread.teamId;
        else thread.teamId = String(p.teamId);
        return answer(thread);
      }
      case 'team.continue':
        if (p.teamRunId !== SAMPLE_TEAM_LIVE.teamRunId) return refuse('NOT_FOUND');
        live.status = 'running';
        push('team.updated', structuredClone(live));
        return answer({ runId: crypto.randomUUID() });
      case 'team.keep': {
        const thread = chat(THREAD);
        if (!thread || p.teamRunId !== SAMPLE_TEAM_LIVE.teamRunId || !SAMPLE_TEAM_LIVE.roles.some((r) => r.roleId === p.roleId)) return refuse('NOT_FOUND');
        live.status = 'done';
        push('team.updated', structuredClone(live));
        return answer(thread);
      }
      default:
        return undefined;
    }
  };
};
