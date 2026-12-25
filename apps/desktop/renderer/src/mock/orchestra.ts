/** Teams in the mock bridge (package 2): the person's teams, what they may run on, and how they stand at work. */
import { API_ENGINE_IDS } from '../bridge';
import { ROLE_PROBLEM_CODES, type RoleProblemCode, type RoleRefusal } from '../teams/api';
import type { LiveRole, TeamLiveView } from '../teams/live';
import { readRole, readTeam, type ModelTeamView, type TeamRoleView } from '../teams/model';
import { answer, fields, refuse, stamp, type MockPackage } from './packages';

const THREAD = '3f1c2a8e-6b1d-4c1e-9f3a-1a2b3c4d5e01';
const claude = { engine: 'claude', model: null };
const codex = { engine: 'codex', model: null };
const roleThread = (n: number) => `0c4e0000-0000-4000-8000-00000000000${String(n)}`;

export const SAMPLE_TEAM_LIVE: TeamLiveView = {
  teamRunId: '0c4e0000-0000-4000-8000-000000000100',
  threadId: THREAD,
  teamId: '0c4e0000-0000-4000-8000-000000000200',
  teamName: 'Build and check',
  style: 'work',
  status: 'done',
  roles: [
    { roleId: 'plan', label: 'Planner', kind: 'planner', stage: 0, threadId: roleThread(1), used: claude, planned: claude, state: 'done', startedAt: '2026-12-24T09:00:00.000Z', seconds: 42 },
    { roleId: 'page', label: 'Page builder', kind: 'builder', stage: 1, threadId: roleThread(2), used: codex, planned: claude, state: 'done', startedAt: '2026-12-24T09:00:42.000Z', seconds: 130 },
    { roleId: 'words', label: 'Writer', kind: 'custom', stage: 1, threadId: roleThread(3), used: claude, planned: claude, state: 'done', startedAt: '2026-12-24T09:00:42.000Z', seconds: 96 },
    { roleId: 'check', label: 'Reviewer', kind: 'reviewer', stage: 2, threadId: roleThread(5), used: claude, planned: claude, state: 'done', startedAt: '2026-12-24T09:03:00.000Z', seconds: 51 },
  ],
  helpers: [{ threadId: roleThread(4), roleId: 'page', title: 'Look up the old colours', state: 'done', used: claude }],
  sentBack: 1,
  asks: { used: 3, max: 10 },
};

/** The team of the first sample chat. */
export const SAMPLE_TEAM: ModelTeamView = {
  id: SAMPLE_TEAM_LIVE.teamId ?? '',
  name: SAMPLE_TEAM_LIVE.teamName,
  botId: '7b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a01',
  style: 'work',
  quick: false,
  asks: SAMPLE_TEAM_LIVE.asks.max,
  updatedAt: '2026-12-24T08:00:00.000Z',
  roles: SAMPLE_TEAM_LIVE.roles.map((r) => ({
    id: r.roleId,
    kind: r.kind,
    label: r.label,
    part: null,
    botId: null,
    engine: 'claude',
    model: null,
    effort: null,
    stage: r.stage,
    reviews: r.kind === 'reviewer' ? { sendBacks: 2 } : null,
    backups: r.roleId === 'page' ? [{ engine: 'codex', model: null }] : [],
    capUsd: null,
    minutes: null,
  })),
};

/** What main's terms rows say, in small: who may work alone, and who may not pick just any model. */
function problemOf(pick: { engine: string; model: string | null }, unattended: boolean): RoleProblemCode | null {
  if (unattended && pick.engine !== 'claude' && !(API_ENGINE_IDS as readonly string[]).includes(pick.engine)) return ROLE_PROBLEM_CODES[1];
  if (pick.model === null) return null;
  if (pick.engine === 'antigravity' && !pick.model.startsWith('gemini-')) return ROLE_PROBLEM_CODES[0];
  return pick.engine === 'devin' ? ROLE_PROBLEM_CODES[3] : null;
}
const problemsOf = (roles: readonly TeamRoleView[], unattended: boolean): RoleRefusal[] =>
  roles.flatMap((r) => {
    const code = problemOf(r, unattended);
    const backup = r.backups.findIndex((b) => problemOf(b, unattended) === null);
    return code === null ? [] : [{ roleId: r.id, code, backup: backup < 0 ? null : backup }];
  });

/** Estimates from a small made-up history, so the screen has figures: Claude Code at high, and OpenAI. */
function estimateOf(roles: readonly TeamRoleView[]) {
  const each = roles.map((r) => {
    if (r.engine === 'claude' && r.effort === 'high') return { runs: 12, plan: true, lowUsd: null, highUsd: null, listLowUsd: 0.42, listHighUsd: 1.1, seconds: 380 };
    if (r.engine === 'openai') return { runs: 7, plan: false, lowUsd: 0.05, highUsd: 0.18, listLowUsd: null, listHighUsd: null, seconds: 95 };
    return { runs: 0, plan: !(API_ENGINE_IDS as readonly string[]).includes(r.engine), lowUsd: null, highUsd: null, listLowUsd: null, listHighUsd: null, seconds: null };
  });
  const sum = (k: 'lowUsd' | 'highUsd' | 'listLowUsd' | 'listHighUsd' | 'seconds') => each.reduce((n, e) => n + (e[k] ?? 0), 0);
  return { roles: each, lowUsd: sum('lowUsd'), highUsd: sum('highUsd'), listLowUsd: sum('listLowUsd'), listHighUsd: sum('listHighUsd'), seconds: sum('seconds'), unknownRoles: each.filter((e) => e.runs === 0).length };
}

export const createOrchestraMock: MockPackage = ({ threads, bots, push }) => {
  let teams: ModelTeamView[] = [structuredClone(SAMPLE_TEAM)];
  let runs: { id: string; teamId: string; [key: string]: unknown }[] = [];
  const lives = new Map<string, TeamLiveView>();
  const chat = (id: unknown) => threads.find((t) => t.id === id);
  /** The sample run is there once the first sample chat has the sample team. */
  const liveIn = (id: string) => {
    if (id === THREAD && !lives.has(id) && chat(id)?.teamId === SAMPLE_TEAM.id) lives.set(id, structuredClone(SAMPLE_TEAM_LIVE));
    return lives.get(id) ?? null;
  };
  const teamOf = (id: unknown) => teams.find((t) => t.id === id);
  const liveOf = (runId: unknown) => [...lives.values()].find((l) => l.teamRunId === runId);

  const run = (team: ModelTeamView) => {
    const at = stamp();
    const newChat = (title: string) => {
      const thread = { id: crypto.randomUUID(), title, createdAt: at, updatedAt: at, botId: team.botId };
      threads.push(thread);
      return thread;
    };
    const home = Object.assign(newChat(team.name), { teamId: team.id });
    const estimate = estimateOf(team.roles);
    const roles = team.roles.map((r) => ({ ...r, threadId: newChat(`${team.name}: ${r.label}`).id }));
    const id = crypto.randomUUID();
    lives.set(home.id, {
      teamRunId: id,
      threadId: home.id,
      teamId: team.id,
      teamName: team.name,
      style: team.style,
      status: 'done',
      roles: roles.map((r): LiveRole => {
        const pick = { engine: r.engine, model: r.model };
        return { roleId: r.id, label: r.label, kind: r.kind, stage: r.stage, threadId: r.threadId, used: pick, planned: pick, state: 'done', startedAt: at, seconds: 60 };
      }),
      helpers: [],
      sentBack: 0,
      asks: { used: 0, max: team.asks },
    });
    runs = [
      {
        id,
        teamId: team.id,
        status: 'done',
        startedAt: at,
        endedAt: at,
        sentBack: 0,
        roles: roles.map(({ id: roleId, kind, label, engine, model, effort, stage, capUsd, threadId }, i) => {
          const e = estimate.roles[i];
          return { roleId, kind, label, engine, model, effort, stage, capUsd, threadId, status: 'done', estimate: e, costUsd: e?.plan ? null : (e?.highUsd ?? 0.02), listUsd: e?.plan ? (e.listHighUsd ?? 0.3) : null, seconds: e?.seconds ?? 60, turns: 1 };
        }),
      },
      ...runs,
    ];
    return { runId: id, threadIds: [home.id, ...roles.map((r) => r.threadId)] };
  };

  return (channel, payload) => {
    const p = fields(payload);
    switch (channel) {
      case 'team.list':
        return answer({ teams });
      case 'team.save': {
        const id = typeof p.id === 'string' ? p.id : crypto.randomUUID();
        const team = readTeam({ ...p, id, updatedAt: stamp() });
        if (team === null || team.name.trim() === '' || team.roles.length < 1 || team.roles.length > 12) return refuse('INVALID_PAYLOAD');
        if (!bots.some((b) => b.id === team.botId) || (p.id !== undefined && !teamOf(id))) return refuse('NOT_FOUND');
        if (team.roles.some((r) => [r, ...r.backups].some((pick) => problemOf(pick, false) !== null))) return refuse('ENGINE_NOT_ALLOWED');
        teams = [team, ...teams.filter((t) => t.id !== id)];
        return answer(team);
      }
      case 'team.delete': {
        const deleted = teamOf(p.id) !== undefined;
        teams = teams.filter((t) => t.id !== p.id);
        return answer({ deleted });
      }
      case 'team.estimate': {
        const roles = Array.isArray(p.roles) ? p.roles.map(readRole) : [];
        if (roles.length < 1 || roles.some((r) => r === null)) return refuse('INVALID_PAYLOAD');
        return answer(estimateOf(roles as TeamRoleView[]));
      }
      case 'team.run': {
        const team = teamOf(p.teamId);
        if (!team) return refuse('NOT_FOUND');
        return typeof p.goal !== 'string' || p.goal.trim() === '' ? refuse('INVALID_PAYLOAD') : answer(run(team));
      }
      case 'team.runs':
        return answer({ runs: runs.filter((r) => r.teamId === p.teamId).slice(0, 10) });
      case 'team.exportPack': {
        const team = teamOf(p.teamId);
        if (!team) return refuse('NOT_FOUND');
        const { name, style, quick, asks } = team;
        return answer({ text: JSON.stringify({ format: 'majarra.team-pack', version: 2, name, style, quick, asks, roles: team.roles.map((r) => ({ ...r, botId: null })) }, null, 2) });
      }
      case 'team.importPack': {
        let pack: unknown;
        try {
          pack = JSON.parse(typeof p.text === 'string' ? p.text : '');
        } catch {
          return refuse('PACK_INVALID');
        }
        const team = readTeam({ ...fields(pack), id: crypto.randomUUID(), botId: p.botId, updatedAt: stamp() });
        if (fields(pack).format !== 'majarra.team-pack' || fields(pack).version !== 2 || team === null) return refuse('PACK_INVALID');
        if (/sk-[A-Za-z0-9_-]{16,}/.test(p.text as string)) return refuse('PACK_SECRET');
        if (!bots.some((b) => b.id === p.botId)) return refuse('NOT_FOUND');
        teams = [team, ...teams];
        return answer(team);
      }
      case 'team.live':
        return answer({ live: liveIn(String(p.threadId)) });
      case 'team.check': {
        if (typeof p.words === 'string') return answer({ ok: true, problems: [] });
        const draft = p.draft === undefined ? undefined : readTeam({ ...fields(p.draft), id: 'draft', updatedAt: '' });
        const roles = (draft === undefined ? teamOf(p.teamId) : draft)?.roles;
        if (!roles) return refuse(draft === undefined ? 'NOT_FOUND' : 'INVALID_PAYLOAD');
        const problems = problemsOf(roles, p.unattended === true);
        return answer({ ok: problems.every((x) => x.backup !== null), problems });
      }
      case 'thread.setTeam': {
        const thread = chat(p.threadId);
        if (!thread || thread.roomId !== undefined || (p.teamId !== null && !teamOf(p.teamId))) return refuse('NOT_FOUND');
        if (lives.get(thread.id)?.status === 'running') return refuse('BUSY');
        if (p.teamId === null) delete thread.teamId;
        else thread.teamId = String(p.teamId);
        push('thread.changed', { threadId: thread.id, what: 'list' });
        return answer(thread);
      }
      case 'team.continue': {
        const live = liveOf(p.teamRunId);
        if (!live) return refuse('NOT_FOUND');
        live.status = 'running';
        push('team.updated', structuredClone(live));
        return answer({ runId: crypto.randomUUID() });
      }
      case 'team.keep': {
        const live = liveOf(p.teamRunId);
        const kept = live?.roles.find((r) => r.roleId === p.roleId);
        const thread = chat(live?.threadId);
        if (!live || !kept || !thread) return refuse('NOT_FOUND');
        delete thread.teamId;
        if (kept.used.model === null) delete thread.model;
        else thread.model = kept.used.model;
        push('thread.changed', { threadId: thread.id, what: 'list' });
        return answer(thread);
      }
      default:
        return undefined;
    }
  };
};
