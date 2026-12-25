/**
 * Memory over the bridge (P2-F3, backend P2-B3). Every call is checked and never throws: the
 * panel gets a value or a code. Codes are main's (NOT_FOUND, INVALID_PAYLOAD, ...) or the
 * renderer's UNAVAILABLE (the call itself failed) and BAD_RESPONSE (an answer of the wrong shape).
 */
import { MEMORY_IMPORT_MAX, MEMORY_TEXT_MAX, type BridgeChannel, type BridgeRequests, type MajarraBridge, type MemoryFact, type MemoryPinnedUsage } from '../bridge';

export type MemoryScope = { scope: 'user' } | { scope: 'bot'; botId: string };
export type MemoryResult<T> = { ok: true; value: T } | { ok: false; code: string };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const isId = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 128;
const nullable = <T>(v: unknown, is: (x: unknown) => x is T): v is T | null => v === null || is(v);

/** One fact from main, field by field; anything off-shape is null. */
export function readFact(raw: unknown): MemoryFact | null {
  if (!isRecord(raw)) return null;
  const { id, scope, botId, text, source, runId, createdAt, supersededBy, pinned, outside } = raw;
  if (!isId(id) || (scope !== 'user' && scope !== 'bot')) return null;
  if (!nullable(botId, isId) || (scope === 'bot') !== (botId !== null)) return null;
  if (typeof text !== 'string' || text === '' || text.length > MEMORY_TEXT_MAX) return null;
  if ((source !== 'user' && source !== 'extracted') || !nullable(runId, isId)) return null;
  if (typeof createdAt !== 'string' || createdAt.length > 64 || !nullable(supersededBy, isId)) return null;
  if (typeof pinned !== 'boolean' || typeof outside !== 'boolean') return null;
  return { id, scope, botId, text, source, runId, createdAt, supersededBy, pinned, outside };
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

const count = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;

/**
 * One scope's facts, newest first; with includeSuperseded, the edited-away versions too. P8-B1:
 * with how full the scope's always-read memory is.
 */
export function listMemory(
  bridge: MajarraBridge,
  scope: MemoryScope,
  includeSuperseded = false,
): Promise<MemoryResult<{ facts: MemoryFact[]; pinned: MemoryPinnedUsage }>> {
  const payload = includeSuperseded ? { ...scope, includeSuperseded } : scope;
  return call(bridge, 'memory.list', payload, (data) => {
    if (!isRecord(data) || !Array.isArray(data.facts) || !isRecord(data.pinned)) return null;
    const { used, max } = data.pinned;
    if (!count(used) || !count(max) || max === 0) return null;
    const facts = data.facts.map(readFact);
    return facts.every((f) => f !== null) ? { facts: facts as MemoryFact[], pinned: { used, max } } : null;
  });
}

/** P8-B1: always read, or archived. fact is null and full true when pinning would pass the cap. */
export function pinMemory(bridge: MajarraBridge, id: string, pinned: boolean): Promise<MemoryResult<{ fact: MemoryFact | null; full: boolean }>> {
  return call(bridge, 'memory.pin', { id, pinned }, (data) => {
    if (!isRecord(data) || typeof data.full !== 'boolean') return null;
    if (data.fact === null) return data.full ? { fact: null, full: true } : null;
    const fact = readFact(data.fact);
    return fact ? { fact, full: data.full } : null;
  });
}

export function addMemory(bridge: MajarraBridge, scope: MemoryScope, text: string, secretOk?: true): Promise<MemoryResult<MemoryFact>> {
  return call(bridge, 'memory.add', { ...scope, text, ...(secretOk && { secretOk }) }, factIn);
}

/** An edit supersedes: resolves the new fact; the old one is kept as an earlier version. */
export function updateMemory(bridge: MajarraBridge, id: string, text: string, secretOk?: true): Promise<MemoryResult<MemoryFact>> {
  return call(bridge, 'memory.update', { id, text, ...(secretOk && { secretOk }) }, factIn);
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
  /** Lines left out because they hold a key, token, card or bank number. */
  secrets: number;
  more: number;
  tooLarge: boolean;
}

/** A preview from main, field by field; anything off-shape is null. */
export function readImportPreview(raw: unknown): MemoryImportPreview | null {
  if (!isRecord(raw)) return null;
  const { id, origin, items, instructions, tooLong, secrets, more, tooLarge } = raw;
  if (!isId(id) || (origin !== 'chatgpt' && origin !== 'gemini' && origin !== 'file')) return null;
  if (!Array.isArray(items) || items.length > MEMORY_IMPORT_MAX) return null;
  if (!items.every((i): i is string => typeof i === 'string' && i !== '' && i.length <= MEMORY_TEXT_MAX)) return null;
  if (!count(instructions) || !count(tooLong) || !count(secrets) || !count(more) || (tooLarge !== undefined && tooLarge !== true)) return null;
  return { id, origin, items, instructions, tooLong, secrets, more, tooLarge: tooLarge === true };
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
