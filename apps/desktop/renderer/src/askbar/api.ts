/**
 * The ask bar over the bridge (P12-B1). Checked and never throws, like pc/api.ts. The bar hands
 * its text to Majarra's own window as a new chat's draft; nothing is sent to an engine from here.
 */
import {
  ASK_BAR_ACCELERATOR_MAX,
  ASK_BAR_DRAFT_MAX,
  PC_APPS_MAX,
  PC_APP_INPUT_MAX,
  type AskBarItem,
  type AskBarView,
  type MajarraBridge,
} from '../bridge';

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

/** The window rendered for the bar: main loads index.html#ask-bar there. */
export function isAskBarWindow(hash: string): boolean {
  return hash === '#ask-bar';
}

/** One askBar.draft payload, or null when it is not one. */
export function readAskBarDraft(raw: unknown): string | null {
  if (!isRecord(raw) || Object.keys(raw).length !== 1) return null;
  const { text } = raw;
  if (typeof text !== 'string' || text.trim() === '' || text.length > ASK_BAR_DRAFT_MAX) return null;
  return text;
}

/** Listen for drafts from the ask bar; a no-op without the push. Bad payloads are dropped. */
export function onAskBarDraft(bridge: MajarraBridge, listener: (text: string) => void): () => void {
  if (!bridge.onAskBarDraft) return () => undefined;
  return bridge.onAskBarDraft((payload) => {
    const text = readAskBarDraft(payload);
    if (text !== null) listener(text);
  });
}

async function ok(run: () => Promise<unknown>): Promise<boolean> {
  try {
    const answer = await run();
    return isRecord(answer) && answer.ok === true;
  } catch {
    return false;
  }
}

/**
 * Send the text to Majarra's window. False when it did not go (the bar keeps the text then).
 * withItem false leaves out the item the bar read (the person took the chip off).
 */
export function submitAskBar(bridge: MajarraBridge, text: string, withItem = true): Promise<boolean> {
  return ok(() => bridge.invoke('askBar.submit', { text, withItem }));
}

const ITEM_LIMITS: Record<keyof AskBarItem, number> = { exe: 261, title: 201, kind: 65, name: 301, text: 2001 };

/** One askBar.item answer's item, field by field; null when there is none or it is not one. */
export function readAskBarItem(raw: unknown): AskBarItem | null {
  if (!isRecord(raw) || Object.keys(raw).length !== 1) return null;
  const { item } = raw;
  if (!isRecord(item) || Object.keys(item).length !== 5) return null;
  const out: Partial<AskBarItem> = {};
  for (const key of Object.keys(ITEM_LIMITS) as (keyof AskBarItem)[]) {
    const v = item[key];
    if (typeof v !== 'string' || v.length > ITEM_LIMITS[key]) return null;
    out[key] = v;
  }
  return out.exe === '' ? null : (out as AskBarItem);
}

/** What the bar read as it opened; null when nothing was read or the answer is bad. */
export async function getAskBarItem(bridge: MajarraBridge): Promise<AskBarItem | null> {
  try {
    const answer = await bridge.invoke('askBar.item', {});
    return isRecord(answer) && answer.ok === true ? readAskBarItem(answer.data) : null;
  } catch {
    return null;
  }
}

export function closeAskBar(bridge: MajarraBridge): Promise<boolean> {
  return ok(() => bridge.invoke('askBar.close', {}));
}

export type AskBarResult = { ok: true; value: AskBarView } | { ok: false; code: string };

/** One askBar.get / askBar.set answer, field by field. */
export function readAskBarView(raw: unknown): AskBarView | null {
  if (!isRecord(raw) || Object.keys(raw).length !== 7) return null;
  const { enabled, accelerator, registered, problem, offer, point, pointApps } = raw;
  if (typeof enabled !== 'boolean' || typeof registered !== 'boolean' || typeof point !== 'boolean') return null;
  if (!isChord(accelerator)) return null;
  if (problem !== null && problem !== 'taken') return null;
  if (offer !== null && !isChord(offer)) return null;
  if (!Array.isArray(pointApps) || pointApps.length > PC_APPS_MAX) return null;
  if (!pointApps.every((a): a is string => typeof a === 'string' && a.length > 0 && a.length <= PC_APP_INPUT_MAX)) return null;
  return { enabled, accelerator, registered, problem, offer, point, pointApps: [...pointApps] };
}

function isChord(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0 && v.length <= ASK_BAR_ACCELERATOR_MAX;
}

/** How a chord reads on a Windows keyboard: Ctrl and Win, the rest as main writes it. */
export function chordLabel(chord: string): string {
  return chord
    .split('+')
    .map((part) => (part === 'Control' ? 'Ctrl' : part === 'Super' ? 'Win' : part))
    .join('+');
}

async function view(run: () => Promise<unknown>): Promise<AskBarResult> {
  let answer: unknown;
  try {
    answer = await run();
  } catch {
    return { ok: false, code: 'UNAVAILABLE' };
  }
  if (!isRecord(answer) || typeof answer.ok !== 'boolean') return { ok: false, code: 'BAD_RESPONSE' };
  if (!answer.ok) {
    const code = isRecord(answer.error) && typeof answer.error.code === 'string' ? answer.error.code : 'BAD_RESPONSE';
    return { ok: false, code };
  }
  const value = readAskBarView(answer.data);
  return value === null ? { ok: false, code: 'BAD_RESPONSE' } : { ok: true, value };
}

export function getAskBar(bridge: MajarraBridge): Promise<AskBarResult> {
  return view(() => bridge.invoke('askBar.get', {}));
}

export function setAskBar(
  bridge: MajarraBridge,
  choice: { enabled: boolean; accelerator: string; point?: boolean; pointApps?: string[] },
): Promise<AskBarResult> {
  return view(() =>
    bridge.invoke('askBar.set', {
      enabled: choice.enabled,
      accelerator: choice.accelerator.trim(),
      ...(choice.point !== undefined && { point: choice.point }),
      ...(choice.pointApps !== undefined && { pointApps: choice.pointApps.map((a) => a.trim()).filter((a) => a !== '') }),
    }),
  );
}

/** The apps typed one per line (or comma separated), as the person wrote them; main keeps program files. */
export function splitPointApps(typed: string): string[] {
  return typed
    .split(/[\n,،]/)
    .map((a) => a.trim())
    .filter((a) => a !== '');
}
