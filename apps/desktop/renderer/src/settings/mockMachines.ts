/**
 * The browser mock's machines (2026-12-19), kept apart from mockBridge.ts so the mock stays one
 * line longer. Same answers as main's machine.* handlers, in memory; a check finds Claude Code.
 */
import { DOCKER_NAME, MACHINES_MAX, SSH_HOST, SSH_USER, WSL_DISTRO, type MachineView } from './machines';

type Answer = { ok: true; data: unknown } | { ok: false; error: { code: string; message: string } };

const bad = (channel: string): Answer => ({ ok: false, error: { code: 'INVALID_PAYLOAD', message: `Invalid payload for ${channel}` } });
const notFound: Answer = { ok: false, error: { code: 'NOT_FOUND', message: 'Not found' } };
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

function draftOk(d: unknown): d is Omit<MachineView, 'id' | 'createdAt'> {
  if (!isRecord(d) || typeof d.name !== 'string' || d.name.trim().length === 0 || d.name.length > 40) return false;
  if (d.kind === 'wsl') return typeof d.distro === 'string' && WSL_DISTRO.test(d.distro);
  if (d.kind === 'docker') {
    return typeof d.container === 'string' && DOCKER_NAME.test(d.container) && typeof d.workdir === 'string' && d.workdir.startsWith('/');
  }
  return (
    d.kind === 'ssh' &&
    typeof d.host === 'string' &&
    SSH_HOST.test(d.host) &&
    typeof d.user === 'string' &&
    SSH_USER.test(d.user) &&
    typeof d.port === 'number' &&
    typeof d.workdir === 'string'
  );
}

export function createMachineMock(): (channel: string, payload: unknown) => Answer {
  let machines: MachineView[] = [];
  const botPick = new Map<string, string>();
  const threadPick = new Map<string, string>();
  let next = 1;
  const p = (payload: unknown): Record<string, unknown> => (isRecord(payload) ? payload : {});
  const pickOf = (id: unknown): string | null | undefined => (id === null ? null : typeof id === 'string' && machines.some((m) => m.id === id) ? id : undefined);

  return (channel, payload) => {
    const q = p(payload);
    switch (channel) {
      case 'machine.list':
        return { ok: true, data: { machines: structuredClone(machines) } };
      case 'machine.add': {
        if (!draftOk(q.draft)) return bad(channel);
        if (machines.length >= MACHINES_MAX) return { ok: false, error: { code: 'MACHINE_LIMIT', message: 'Full' } };
        const id = `00000000-0000-4000-8000-${String(next++).padStart(12, '0')}`;
        const made = { ...q.draft, id, createdAt: new Date().toISOString() } as MachineView;
        machines = [...machines, made];
        return { ok: true, data: structuredClone(made) };
      }
      case 'machine.remove': {
        if (!machines.some((m) => m.id === q.id)) return notFound;
        machines = machines.filter((m) => m.id !== q.id);
        for (const map of [botPick, threadPick]) for (const [k, v] of map) if (v === q.id) map.delete(k);
        return { ok: true, data: { machines: structuredClone(machines) } };
      }
      case 'machine.check': {
        if (q.id !== 'local' && !machines.some((m) => m.id === q.id)) return notFound;
        return { ok: true, data: { machineId: q.id, reachable: true, os: q.id === 'local' ? 'windows' : 'linux', clis: ['claude'], problem: null } };
      }
      case 'machine.wslDistros':
        return { ok: true, data: { available: true, distros: ['Ubuntu-24.04'] } };
      case 'machine.ofBot':
        return typeof q.botId === 'string' ? { ok: true, data: { botId: q.botId, machineId: botPick.get(q.botId) ?? null } } : bad(channel);
      case 'machine.setForBot':
      case 'machine.setForThread': {
        const key = channel === 'machine.setForBot' ? 'botId' : 'threadId';
        const id = q[key];
        const pick = pickOf(q.machineId);
        if (typeof id !== 'string') return bad(channel);
        if (pick === undefined) return notFound;
        const map = key === 'botId' ? botPick : threadPick;
        if (pick === null) map.delete(id);
        else map.set(id, pick);
        return { ok: true, data: { [key]: id, machineId: pick } };
      }
      case 'machine.ofThread':
        return typeof q.threadId === 'string' ? { ok: true, data: { threadId: q.threadId, machineId: threadPick.get(q.threadId) ?? null } } : bad(channel);
      default:
        return bad(channel);
    }
  };
}
