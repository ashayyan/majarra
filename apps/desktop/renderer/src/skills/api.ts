/**
 * Skills over the bridge (P8-B3, P12-S3). Checked and never throws, like the other api files:
 * every answer is read for its shape before the screen uses it.
 */
import type { MajarraBridge } from '../bridge';

export const SKILL_NAME = /^[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?$/;
export const SKILL_DESCRIPTION_LIMIT = 1024;
export const SKILL_BODY_LIMIT = 20_000;
export const SKILL_PROBLEMS = ['name', 'description', 'steps', 'too_long', 'secret', 'too_many', 'bot'] as const;
export type SkillProblem = (typeof SKILL_PROBLEMS)[number];

/** P8-B4: unused 14 days is stale, 30 days is due for the archive. */
export type SkillIdle = 'active' | 'stale' | 'due';

export interface SkillView {
  name: string;
  description: string;
  origin: 'user' | 'learned' | 'imported';
  version: number;
  uses: number;
  lastUsed: string | null;
  botId: string | null;
  idle: SkillIdle;
}
export interface SkillDraftView {
  name: string;
  description: string;
  body: string;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const count = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

export function readSkill(raw: unknown): SkillView | null {
  if (!isRecord(raw)) return null;
  const { name, description, origin, version, uses, lastUsed, botId, idle = 'active' } = raw;
  if (typeof name !== 'string' || !SKILL_NAME.test(name)) return null;
  if (typeof description !== 'string' || description.length > SKILL_DESCRIPTION_LIMIT) return null;
  if (origin !== 'user' && origin !== 'learned' && origin !== 'imported') return null;
  if (!count(version) || version < 1 || !count(uses)) return null;
  if (lastUsed !== null && typeof lastUsed !== 'string') return null;
  if (botId !== null && (typeof botId !== 'string' || botId === '')) return null;
  // An older main sends no idle state: read as active.
  if (idle !== 'active' && idle !== 'stale' && idle !== 'due') return null;
  return { name, description, origin, version, uses, lastUsed, botId, idle };
}

function readDraft(raw: unknown): SkillDraftView | null {
  if (!isRecord(raw)) return null;
  const { name, description, body } = raw;
  if (typeof name !== 'string' || typeof description !== 'string' || typeof body !== 'string') return null;
  return { name, description, body };
}

type Answer<T> = { ok: true; value: T } | { ok: false; code: string };

async function call<T>(run: () => Promise<unknown>, read: (data: unknown) => T | null): Promise<Answer<T>> {
  let reply: unknown;
  try {
    reply = await run();
  } catch {
    return { ok: false, code: 'UNAVAILABLE' };
  }
  if (!isRecord(reply) || typeof reply.ok !== 'boolean') return { ok: false, code: 'BAD_RESPONSE' };
  if (!reply.ok) {
    const code = isRecord(reply.error) && typeof reply.error.code === 'string' ? reply.error.code : 'BAD_RESPONSE';
    return { ok: false, code };
  }
  const value = read(reply.data);
  return value === null ? { ok: false, code: 'BAD_RESPONSE' } : { ok: true, value };
}

const missing = <T>(): Promise<Answer<T>> => Promise.resolve({ ok: false, code: 'NOT_IMPLEMENTED' });

export function listSkills(bridge: MajarraBridge, botId: string | null): Promise<Answer<SkillView[]>> {
  if (!bridge.channels.includes('skills.list')) return missing();
  return call(
    () => bridge.invoke('skills.list', { botId }),
    (data) => {
      if (!isRecord(data) || !Array.isArray(data.skills)) return null;
      const out = data.skills.map(readSkill);
      return out.every((s): s is SkillView => s !== null) ? out : null;
    },
  );
}

export function getSkillBody(bridge: MajarraBridge, name: string, botId: string | null): Promise<Answer<string | null>> {
  if (!bridge.channels.includes('skills.get')) return missing();
  return call(
    () => bridge.invoke('skills.get', { name, botId }),
    (data) => {
      if (!isRecord(data)) return null;
      if (data.skill === null) return { value: null };
      return isRecord(data.skill) && typeof data.skill.body === 'string' ? { value: data.skill.body } : null;
    },
  ).then((a) => (a.ok ? { ok: true, value: a.value.value } : a));
}

export function draftSkill(bridge: MajarraBridge, instructions: string): Promise<Answer<SkillDraftView | null>> {
  if (!bridge.channels.includes('skills.draft')) return missing();
  return call(
    () => bridge.invoke('skills.draft', { instructions }),
    (data) => {
      if (!isRecord(data)) return null;
      if (data.draft === null) return { value: null };
      const draft = readDraft(data.draft);
      return draft === null ? null : { value: draft };
    },
  ).then((a) => (a.ok ? { ok: true, value: a.value.value } : a));
}

export type SaveAnswer = { saved: SkillView } | { problem: SkillProblem };

export function saveSkill(
  bridge: MajarraBridge,
  skill: { name: string; description: string; body: string; botId: string | null },
): Promise<Answer<SaveAnswer>> {
  if (!bridge.channels.includes('skills.save')) return missing();
  return call(
    () => bridge.invoke('skills.save', skill),
    (data) => {
      if (!isRecord(data)) return null;
      if (data.skill === null) {
        return (SKILL_PROBLEMS as readonly unknown[]).includes(data.problem) ? { problem: data.problem as SkillProblem } : null;
      }
      const saved = readSkill(data.skill);
      return saved === null ? null : { saved };
    },
  );
}

export function removeSkill(bridge: MajarraBridge, name: string, botId: string | null): Promise<Answer<boolean>> {
  if (!bridge.channels.includes('skills.remove')) return missing();
  return call(
    () => bridge.invoke('skills.remove', { name, botId }),
    (data) => (isRecord(data) && typeof data.removed === 'boolean' ? data.removed : null),
  );
}

const readList = (data: unknown): SkillView[] | null => {
  if (!isRecord(data) || !Array.isArray(data.skills)) return null;
  const out = data.skills.map(readSkill);
  return out.every((s): s is SkillView => s !== null) ? out : null;
};

/** P8-B4: a bot's own archived skills, or shared ones with null. */
export function listArchivedSkills(bridge: MajarraBridge, botId: string | null): Promise<Answer<SkillView[]>> {
  if (!bridge.channels.includes('skills.list') || !bridge.channels.includes('skills.unarchive')) return missing();
  return call(() => bridge.invoke('skills.list', { botId, archived: true }), readList);
}

/** P8-B4: skills unused for 30 days that the curator suggests archiving. */
export function curatorSuggestions(bridge: MajarraBridge): Promise<Answer<SkillView[]>> {
  if (!bridge.channels.includes('skills.curator')) return missing();
  return call(
    () => bridge.invoke('skills.curator', {}),
    (data) => (isRecord(data) && Array.isArray(data.suggestions) ? readList({ skills: data.suggestions }) : null),
  );
}

type SkillRef = { name: string; botId: string | null };

function flag(bridge: MajarraBridge, channel: 'skills.archive' | 'skills.unarchive' | 'skills.keepActive', key: string, ref: SkillRef): Promise<Answer<boolean>> {
  if (!bridge.channels.includes(channel)) return missing();
  return call(
    () => bridge.invoke(channel, { name: ref.name, botId: ref.botId }),
    (data) => (isRecord(data) && typeof data[key] === 'boolean' ? (data[key] as boolean) : null),
  );
}

/** The person's press on a curator suggestion: move the skill to the archive. */
export const archiveSkill = (bridge: MajarraBridge, ref: SkillRef) => flag(bridge, 'skills.archive', 'archived', ref);
/** Bring an archived skill back; false when a live skill has its name. */
export const unarchiveSkill = (bridge: MajarraBridge, ref: SkillRef) => flag(bridge, 'skills.unarchive', 'restored', ref);
/** "Not now" on a curator suggestion. */
export const keepSkillActive = (bridge: MajarraBridge, ref: SkillRef) => flag(bridge, 'skills.keepActive', 'kept', ref);

/** S4: back one version. The skill as it is now, or null when there was nothing to go back to. */
export function undoSkill(bridge: MajarraBridge, ref: SkillRef): Promise<Answer<SkillView | null>> {
  if (!bridge.channels.includes('skills.undo')) return missing();
  return call(
    () => bridge.invoke('skills.undo', { name: ref.name, botId: ref.botId }),
    (data) => {
      if (!isRecord(data)) return null;
      if (data.skill === null) return { value: null };
      const skill = readSkill(data.skill);
      return skill === null ? null : { value: skill };
    },
  ).then((a) => (a.ok ? { ok: true, value: a.value.value } : a));
}

/** P12-S1: start recording the person's steps in Majarra's browser. */
export function startRecording(bridge: MajarraBridge): Promise<Answer<true>> {
  if (!bridge.channels.includes('recording.start')) return missing();
  return call(
    () => bridge.invoke('recording.start', {}),
    (data) => (isRecord(data) && data.recording === true ? true : null),
  );
}

export interface RecordedDraft {
  draft: SkillDraftView | null;
  steps: number;
  secret: number;
}

/** P12-S2: stop and get a draft skill; nothing is kept. */
export function stopRecording(bridge: MajarraBridge): Promise<Answer<RecordedDraft>> {
  if (!bridge.channels.includes('recording.stop')) return missing();
  return call(
    () => bridge.invoke('recording.stop', {}),
    (data) => {
      if (!isRecord(data) || !count(data.steps) || !count(data.secret)) return null;
      if (data.draft === null) return { draft: null, steps: data.steps, secret: data.secret };
      const draft = readDraft(data.draft);
      return draft === null ? null : { draft, steps: data.steps, secret: data.secret };
    },
  );
}

/** P8-B7: one skill found in a Claude Code folder. */
export interface ClaudeSkillCandidate {
  name: string;
  description: string;
  problem: SkillProblem | null;
  taken: boolean;
  dropped: number;
  files: number;
}
export interface ClaudeImportPreview {
  id: string;
  skills: ClaudeSkillCandidate[];
  moreSkills: number;
  facts: string[];
  instructions: number;
  tooLong: number;
  more: number;
}

function readCandidate(raw: unknown): ClaudeSkillCandidate | null {
  if (!isRecord(raw)) return null;
  const { name, description, problem, taken, dropped, files } = raw;
  if (typeof name !== 'string' || typeof description !== 'string' || typeof taken !== 'boolean' || !count(dropped) || !count(files)) return null;
  if (problem !== null && !(SKILL_PROBLEMS as readonly unknown[]).includes(problem)) return null;
  return { name, description, problem: problem as SkillProblem | null, taken, dropped, files };
}

/** P8-B7: main's folder dialog reads a Claude Code folder. null when the person closed it. */
export function pickClaudeImport(bridge: MajarraBridge, botId: string | null): Promise<Answer<ClaudeImportPreview | null>> {
  if (!bridge.channels.includes('skills.importPick')) return missing();
  return call(
    () => bridge.invoke('skills.importPick', { botId }),
    (data) => {
      if (!isRecord(data)) return null;
      if (data.preview === null) return { value: null };
      const p = data.preview;
      if (!isRecord(p) || typeof p.id !== 'string' || !Array.isArray(p.skills) || !Array.isArray(p.facts)) return null;
      const skills = p.skills.map(readCandidate);
      if (!skills.every((s): s is ClaudeSkillCandidate => s !== null)) return null;
      if (!p.facts.every((f): f is string => typeof f === 'string')) return null;
      if (!count(p.moreSkills) || !count(p.instructions) || !count(p.tooLong) || !count(p.more)) return null;
      return { value: { id: p.id, skills, moreSkills: p.moreSkills, facts: p.facts, instructions: p.instructions, tooLong: p.tooLong, more: p.more } };
    },
  ).then((a) => (a.ok ? { ok: true, value: a.value.value } : a));
}

/** The person's Keep: these skills and facts from that preview. */
export function applyClaudeImport(
  bridge: MajarraBridge,
  pick: { previewId: string; skills: string[]; facts: number[]; botId: string | null },
): Promise<Answer<{ skills: number; facts: number; refused: number }>> {
  if (!bridge.channels.includes('skills.importApply')) return missing();
  return call(
    () => bridge.invoke('skills.importApply', pick),
    (data) =>
      isRecord(data) && count(data.skills) && count(data.facts) && count(data.refused)
        ? { skills: data.skills, facts: data.facts, refused: data.refused }
        : null,
  );
}

/** Skills pop-up: one skill read from a picked SKILL.md or folder, in full. */
export interface InstallCandidate extends ClaudeSkillCandidate {
  body: string;
}
export interface InstallPreview {
  id: string;
  skills: InstallCandidate[];
  moreSkills: number;
}

/** Skills pop-up: main's dialog for a SKILL.md file or a folder. null when the person closed it. */
export function pickSkillInstall(bridge: MajarraBridge, from: 'file' | 'folder'): Promise<Answer<InstallPreview | null>> {
  if (!bridge.channels.includes('skills.installPick') || !bridge.channels.includes('skills.importApply')) return missing();
  return call(
    () => bridge.invoke('skills.installPick', { botId: null, from }),
    (data) => {
      if (!isRecord(data)) return null;
      if (data.preview === null) return { value: null };
      const p = data.preview;
      if (!isRecord(p) || typeof p.id !== 'string' || !Array.isArray(p.skills) || !count(p.moreSkills)) return null;
      const skills: InstallCandidate[] = [];
      for (const raw of p.skills) {
        const c = readCandidate(raw);
        if (c === null || !isRecord(raw) || typeof raw.body !== 'string' || raw.body.length > SKILL_BODY_LIMIT) return null;
        skills.push({ ...c, body: raw.body });
      }
      return { value: { id: p.id, skills, moreSkills: p.moreSkills } };
    },
  ).then((a) => (a.ok ? { ok: true, value: a.value.value } : a));
}

/** The person's yes on an install preview: these skills, shared by every bot. */
export const applySkillInstall = (bridge: MajarraBridge, previewId: string, skills: string[]) =>
  applyClaudeImport(bridge, { previewId, skills, facts: [], botId: null });
