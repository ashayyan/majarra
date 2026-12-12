/**
 * Memory over the bridge (P2-F3, backend P2-B3). Every call is checked and never throws: the
 * panel gets a value or a code. Codes are main's (NOT_FOUND, INVALID_PAYLOAD, ...) or the
 * renderer's UNAVAILABLE (the call itself failed) and BAD_RESPONSE (an answer of the wrong shape).
 */
import { CLAUDE_CODE_SKILLS_MAX, MEMORY_IMPORT_MAX, MEMORY_TEXT_MAX, type BridgeChannel, type BridgeRequests, type MajarraBridge, type MemoryFact } from '../bridge';
import { SKILL_PROBLEMS, type SkillProblem } from '../skills/api';

export type MemoryScope = { scope: 'user' } | { scope: 'bot'; botId: string };
export type MemoryResult<T> = { ok: true; value: T } | { ok: false; code: string };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const isId = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 128;
const nullable = <T>(v: unknown, is: (x: unknown) => x is T): v is T | null => v === null || is(v);

/** One fact from main, field by field; anything off-shape is null. */
export function readFact(raw: unknown): MemoryFact | null {
  if (!isRecord(raw)) return null;
  const { id, scope, botId, text, source, runId, createdAt, supersededBy } = raw;
  if (!isId(id) || (scope !== 'user' && scope !== 'bot')) return null;
  if (!nullable(botId, isId) || (scope === 'bot') !== (botId !== null)) return null;
  if (typeof text !== 'string' || text === '' || text.length > MEMORY_TEXT_MAX) return null;
  if ((source !== 'user' && source !== 'extracted') || !nullable(runId, isId)) return null;
  if (typeof createdAt !== 'string' || createdAt.length > 64 || !nullable(supersededBy, isId)) return null;
  return { id, scope, botId, text, source, runId, createdAt, supersededBy };
}

async function call<C extends BridgeChannel, T>(
  bridge: MajarraBridge,
  channel: C,
  payload: BridgeRequests[C],
  read: (data: unknown) => T | null,
): Promise<MemoryResult<T>> {
  let answer: unknown;
  try {
    answer = await bridge.invoke(channel, payload);
  } catch {
    return { ok: false, code: 'UNAVAILABLE' };
  }
  if (!isRecord(answer) || typeof answer.ok !== 'boolean') return { ok: false, code: 'BAD_RESPONSE' };
  if (!answer.ok) {
    const code = isRecord(answer.error) && typeof answer.error.code === 'string' ? answer.error.code : 'BAD_RESPONSE';
    return { ok: false, code };
  }
  const value = read(answer.data);
  return value === null ? { ok: false, code: 'BAD_RESPONSE' } : { ok: true, value };
}

const factIn = (data: unknown) => (isRecord(data) ? readFact(data.fact) : null);

/** One scope's facts, newest first; with includeSuperseded, the edited-away versions too. */
export function listMemory(
  bridge: MajarraBridge,
  scope: MemoryScope,
  includeSuperseded = false,
): Promise<MemoryResult<MemoryFact[]>> {
  const payload = includeSuperseded ? { ...scope, includeSuperseded } : scope;
  return call(bridge, 'memory.list', payload, (data) => {
    if (!isRecord(data) || !Array.isArray(data.facts)) return null;
    const facts = data.facts.map(readFact);
    return facts.every((f) => f !== null) ? (facts as MemoryFact[]) : null;
  });
}

export function addMemory(bridge: MajarraBridge, scope: MemoryScope, text: string): Promise<MemoryResult<MemoryFact>> {
  return call(bridge, 'memory.add', { ...scope, text }, factIn);
}

/** An edit supersedes: resolves the new fact; the old one is kept as an earlier version. */
export function updateMemory(bridge: MajarraBridge, id: string, text: string): Promise<MemoryResult<MemoryFact>> {
  return call(bridge, 'memory.update', { id, text }, factIn);
}

/** Deletes the fact and every earlier version. Nothing to forget reads as NOT_FOUND. */
export async function forgetMemory(bridge: MajarraBridge, id: string): Promise<MemoryResult<true>> {
  const result = await call(bridge, 'memory.forget', { id }, (data) =>
    isRecord(data) && typeof data.forgotten === 'boolean' ? data.forgotten : null,
  );
  if (!result.ok) return result;
  return result.value ? { ok: true, value: true } : { ok: false, code: 'NOT_FOUND' };
}

export interface FactEntry {
  fact: MemoryFact;
  /** Versions this fact replaced, newest first. Filled only when the list asked for them. */
  earlier: MemoryFact[];
}

/**
 * Current facts in list order, each with the chain of versions it replaced. An earlier version
 * whose current fact is not in the list is dropped; a broken chain (a cycle) stops where it repeats.
 */
export function groupFacts(facts: readonly MemoryFact[]): FactEntry[] {
  const replacedBy = new Map<string, MemoryFact>();
  for (const f of facts) if (f.supersededBy !== null) replacedBy.set(f.supersededBy, f);
  return facts
    .filter((f) => f.supersededBy === null)
    .map((fact) => {
      const earlier: MemoryFact[] = [];
      const seen = new Set([fact.id]);
      for (let prev = replacedBy.get(fact.id); prev && !seen.has(prev.id); prev = replacedBy.get(prev.id)) {
        seen.add(prev.id);
        earlier.push(prev);
      }
      return { fact, earlier };
    });
}

/** P12-M2: what an export held, as main read it. Nothing is kept until importMemoryApply. */
export interface MemoryImportPreview {
  id: string;
  origin: 'chatgpt' | 'gemini' | 'file';
  items: string[];
  /** Lines left out because they read like instructions to an assistant. */
  instructions: number;
  tooLong: number;
  more: number;
  tooLarge: boolean;
}

const count = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;

/** A preview from main, field by field; anything off-shape is null. */
export function readImportPreview(raw: unknown): MemoryImportPreview | null {
  if (!isRecord(raw)) return null;
  const { id, origin, items, instructions, tooLong, more, tooLarge } = raw;
  if (!isId(id) || (origin !== 'chatgpt' && origin !== 'gemini' && origin !== 'file')) return null;
  if (!Array.isArray(items) || items.length > MEMORY_IMPORT_MAX) return null;
  if (!items.every((i): i is string => typeof i === 'string' && i !== '' && i.length <= MEMORY_TEXT_MAX)) return null;
  if (!count(instructions) || !count(tooLong) || !count(more) || (tooLarge !== undefined && tooLarge !== true)) return null;
  return { id, origin, items, instructions, tooLong, more, tooLarge: tooLarge === true };
}

/** Main opens its own file dialog and reads the export; null when the person closed it. */
export function pickMemoryImport(bridge: MajarraBridge): Promise<MemoryResult<MemoryImportPreview | null>> {
  return call(bridge, 'memory.importPick', {}, (data) => {
    if (!isRecord(data) || !('preview' in data)) return null;
    if (data.preview === null) return { none: true as const };
    const preview = readImportPreview(data.preview);
    return preview ? { preview } : null;
  }).then((r) => (r.ok ? { ok: true, value: 'none' in r.value ? null : r.value.preview } : r));
}

/** The person's yes: keep these candidates (by place) in one scope. Resolves how many were added. */
export function applyMemoryImport(bridge: MajarraBridge, scope: MemoryScope, previewId: string, picks: number[]): Promise<MemoryResult<number>> {
  return call(bridge, 'memory.importApply', { ...scope, previewId, picks }, (data) =>
    isRecord(data) && count(data.added) ? data.added : null,
  );
}

/** P8-B7: one skill found in a Claude Code folder. */
export interface ClaudeCodeSkillPreview {
  name: string;
  description: string;
  body: string;
  /** Frontmatter keys dropped when read: permissions, model, hooks and the like. */
  dropped: string[];
  /** Files beside its SKILL.md that were not brought over. */
  otherFiles: number;
  /** Why it may not be kept, or null. */
  problem: SkillProblem | null;
}

/** P8-B7: what a Claude Code folder held, as main read it. Nothing is kept until applyClaudeCodeImport. */
export interface ClaudeCodePreview {
  id: string;
  folder: string;
  files: string[];
  facts: string[];
  instructions: number;
  tooLong: number;
  more: number;
  links: number;
  skills: ClaudeCodeSkillPreview[];
  skipped: number;
  moreSkills: number;
}

const SKILL_NAME = /^[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?$/;
const shortText = (max: number) => (v: unknown): v is string => typeof v === 'string' && v.length <= max;
const problemOf = (v: unknown): v is SkillProblem => (SKILL_PROBLEMS as readonly unknown[]).includes(v);

function readCodeSkill(raw: unknown): ClaudeCodeSkillPreview | null {
  if (!isRecord(raw)) return null;
  const { name, description, body, dropped, otherFiles, problem } = raw;
  if (typeof name !== 'string' || !SKILL_NAME.test(name) || !shortText(1024)(description) || !shortText(20_000)(body)) return null;
  if (!Array.isArray(dropped) || dropped.length > 50 || !dropped.every(shortText(64)) || !count(otherFiles)) return null;
  if (problem !== null && !problemOf(problem)) return null;
  return { name, description, body, dropped, otherFiles, problem };
}

/** A Claude Code preview from main, field by field; anything off-shape is null. */
export function readClaudeCodePreview(raw: unknown): ClaudeCodePreview | null {
  if (!isRecord(raw)) return null;
  const { id, folder, files, facts, instructions, tooLong, more, links, skills, skipped, moreSkills } = raw;
  if (!isId(id) || !shortText(255)(folder)) return null;
  if (!Array.isArray(files) || files.length > 60 || !files.every(shortText(300))) return null;
  if (!Array.isArray(facts) || facts.length > MEMORY_IMPORT_MAX) return null;
  if (!facts.every((f): f is string => typeof f === 'string' && f !== '' && f.length <= MEMORY_TEXT_MAX)) return null;
  if (![instructions, tooLong, more, links, skipped, moreSkills].every(count)) return null;
  if (!Array.isArray(skills) || skills.length > CLAUDE_CODE_SKILLS_MAX) return null;
  const read = skills.map(readCodeSkill);
  if (read.some((s) => s === null)) return null;
  return {
    id,
    folder,
    files,
    facts,
    instructions: instructions as number,
    tooLong: tooLong as number,
    more: more as number,
    links: links as number,
    skills: read as ClaudeCodeSkillPreview[],
    skipped: skipped as number,
    moreSkills: moreSkills as number,
  };
}

/** Main opens its own folder dialog and reads Claude Code's places in it; null when closed. */
export function pickClaudeCodeImport(bridge: MajarraBridge): Promise<MemoryResult<ClaudeCodePreview | null>> {
  return call(bridge, 'memory.claudeCodePick', {}, (data) => {
    if (!isRecord(data) || !('preview' in data)) return null;
    if (data.preview === null) return { none: true as const };
    const preview = readClaudeCodePreview(data.preview);
    return preview ? { preview } : null;
  }).then((r) => (r.ok ? { ok: true, value: 'none' in r.value ? null : r.value.preview } : r));
}

export interface ClaudeCodeApplied {
  facts: number;
  skills: number;
  refused: { name: string; problem: SkillProblem }[];
}

/** The person's yes: keep these facts and skills (by place) in one scope. */
export function applyClaudeCodeImport(
  bridge: MajarraBridge,
  scope: MemoryScope,
  previewId: string,
  facts: number[],
  skills: number[],
): Promise<MemoryResult<ClaudeCodeApplied>> {
  return call(bridge, 'memory.claudeCodeApply', { ...scope, previewId, facts, skills }, (data) => {
    if (!isRecord(data) || !count(data.facts) || !count(data.skills) || !Array.isArray(data.refused)) return null;
    const refused = data.refused.flatMap((r) =>
      isRecord(r) && typeof r.name === 'string' && SKILL_NAME.test(r.name) && problemOf(r.problem) ? [{ name: r.name, problem: r.problem }] : [],
    );
    return { facts: data.facts, skills: data.skills, refused };
  });
}
