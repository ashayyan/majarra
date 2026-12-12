import type { MajarraBridge } from '../bridge';

/**
 * P12-O3: files attached to a message. Main opens its own dialog and keeps the files' text; the
 * renderer only holds an id and a name, never a path. The text reaches the bot as outside text,
 * quoted and marked as data.
 */

export const ATTACH_FILES_MAX = 5;
const NAME_MAX = 255;
const REASONS = ['too_large', 'not_text', 'unreadable'] as const;

export interface AttachedFileView {
  id: string;
  name: string;
  /** Only the start of the file is read. */
  cut?: true;
}

export interface AttachRefusalView {
  name: string;
  reason: (typeof REASONS)[number];
}

export type AttachPicked = { ok: true; files: AttachedFileView[]; refused: AttachRefusalView[] } | { ok: false };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const isName = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= NAME_MAX;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function readFile(v: unknown): AttachedFileView[] {
  if (!isRecord(v) || typeof v.id !== 'string' || !UUID.test(v.id) || !isName(v.name)) return [];
  return [{ id: v.id, name: v.name, ...(v.cut === true && { cut: true as const }) }];
}

function readRefusal(v: unknown): AttachRefusalView[] {
  if (!isRecord(v) || !isName(v.name)) return [];
  const reason = REASONS.find((r) => r === v.reason);
  return reason ? [{ name: v.name, reason }] : [];
}

/**
 * attach.pick: the files the person picked, or { ok: false } when main could not ask. From the ask
 * bar (P12-O3b), askBar.attach: the same dialog, shown over the bar so the bar stays open.
 */
export async function pickAttachments(bridge: MajarraBridge, from: 'composer' | 'askBar' = 'composer'): Promise<AttachPicked> {
  let answer: unknown;
  try {
    answer = await (from === 'askBar' ? bridge.invoke('askBar.attach', {}) : bridge.invoke('attach.pick', {}));
  } catch {
    return { ok: false };
  }
  if (!isRecord(answer) || answer.ok !== true || !isRecord(answer.data)) return { ok: false };
  const { files, refused } = answer.data;
  if (!Array.isArray(files) || !Array.isArray(refused)) return { ok: false };
  return {
    ok: true,
    files: files.flatMap(readFile).slice(0, ATTACH_FILES_MAX),
    refused: refused.flatMap(readRefusal).slice(0, ATTACH_FILES_MAX),
  };
}

/** Add newly picked files to those already attached, without repeats, up to the limit. */
export function addAttached(kept: readonly AttachedFileView[], picked: readonly AttachedFileView[]): AttachedFileView[] {
  const ids = new Set(kept.map((f) => f.id));
  return [...kept, ...picked.filter((f) => !ids.has(f.id))].slice(0, ATTACH_FILES_MAX);
}
