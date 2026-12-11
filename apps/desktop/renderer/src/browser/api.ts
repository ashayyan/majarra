/**
 * Majarra's own browser over the bridge (P11-B9). Checked and never throws, like jobs/api.ts.
 * The renderer only watches the page and passes control; it never sends an address or input.
 */
import {
  BROWSER_CONTROLS,
  BROWSER_PLACE_MAX,
  BROWSER_STEP_MAX,
  BROWSER_URL_MAX,
  type BridgeChannel,
  type BridgeRequests,
  type BrowserView,
  type MajarraBridge,
} from '../bridge';

export type BrowserResult<T> = { ok: true; value: T } | { ok: false; code: string };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

export function readBrowserView(raw: unknown): BrowserView | null {
  if (!isRecord(raw)) return null;
  const keys = Object.keys(raw);
  if (keys.length !== 4 || !['open', 'url', 'control', 'step'].every((k) => keys.includes(k))) return null;
  const { open, url, control, step } = raw;
  if (typeof open !== 'boolean' || typeof url !== 'string' || url.length > BROWSER_URL_MAX) return null;
  if (typeof control !== 'string' || !(BROWSER_CONTROLS as readonly string[]).includes(control)) return null;
  if (step !== null && (typeof step !== 'string' || step.length > BROWSER_STEP_MAX)) return null;
  return { open, url, control: control as BrowserView['control'], step };
}

async function call<C extends BridgeChannel, T>(
  bridge: MajarraBridge,
  channel: C,
  payload: BridgeRequests[C],
  read: (data: unknown) => T | null,
): Promise<BrowserResult<T>> {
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

export const getBrowser = (bridge: MajarraBridge) => call(bridge, 'browser.get', {}, readBrowserView);
export const takeControl = (bridge: MajarraBridge) => call(bridge, 'browser.takeControl', {}, readBrowserView);
export const handBack = (bridge: MajarraBridge) => call(bridge, 'browser.handBack', {}, readBrowserView);
export const closeBrowser = (bridge: MajarraBridge) => call(bridge, 'browser.close', {}, readBrowserView);

/** A rectangle in CSS pixels, clamped to whole numbers main takes. */
export function toPlace(rect: { left: number; top: number; width: number; height: number }, visible: boolean): BridgeRequests['browser.place'] {
  const clamp = (n: number) => (Number.isFinite(n) ? Math.min(BROWSER_PLACE_MAX, Math.max(0, Math.round(n))) : 0);
  return { visible, x: clamp(rect.left), y: clamp(rect.top), width: clamp(rect.width), height: clamp(rect.height) };
}

export const placeBrowser = (bridge: MajarraBridge, place: BridgeRequests['browser.place']) =>
  call(bridge, 'browser.place', place, (data) => (isRecord(data) && typeof data.placed === 'boolean' ? { placed: data.placed } : null));
