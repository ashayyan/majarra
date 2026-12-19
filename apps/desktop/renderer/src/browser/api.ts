/**
 * A bot's own browser over the bridge (P11-B9). Checked and never throws, like jobs/api.ts.
 * The renderer watches the page and passes control; only while the person holds control does it
 * ask main to go back, forward, reload, paste, open an address or switch tabs, and main judges it.
 */
import {
  BROWSER_ACT_PROBLEMS,
  BROWSER_CONTROLS,
  BROWSER_PLACE_MAX,
  BROWSER_STEP_MAX,
  BROWSER_TAB_ID_MAX,
  BROWSER_TABS_MAX,
  BROWSER_TITLE_MAX,
  BROWSER_URL_MAX,
  type BridgeChannel,
  type BridgeRequests,
  type BrowserAction,
  type BrowserActView,
  type BrowserTabView,
  type MajarraBridge,
  type BrowserView,
} from '../bridge';

export type BrowserResult<T> = { ok: true; value: T } | { ok: false; code: string };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

const exactKeys = (raw: Record<string, unknown>, keys: readonly string[]) =>
  Object.keys(raw).length === keys.length && keys.every((k) => Object.hasOwn(raw, k));

const BOT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function readTab(raw: unknown): BrowserTabView | null {
  if (!isRecord(raw) || !exactKeys(raw, ['id', 'url', 'title', 'active'])) return null;
  const { id, url, title, active } = raw;
  if (typeof id !== 'number' || !Number.isInteger(id) || id < 1 || id > BROWSER_TAB_ID_MAX) return null;
  if (typeof url !== 'string' || url.length > BROWSER_URL_MAX) return null;
  if (typeof title !== 'string' || title.length > BROWSER_TITLE_MAX || typeof active !== 'boolean') return null;
  return { id, url, title, active };
}

export function readBrowserView(raw: unknown): BrowserView | null {
  if (!isRecord(raw)) return null;
  if (!exactKeys(raw, ['open', 'url', 'control', 'step', 'botId', 'title', 'tabs', 'canGoBack', 'canGoForward'])) return null;
  const { open, url, control, step, botId, title, tabs, canGoBack, canGoForward } = raw;
  if (typeof open !== 'boolean' || typeof url !== 'string' || url.length > BROWSER_URL_MAX) return null;
  if (typeof control !== 'string' || !(BROWSER_CONTROLS as readonly string[]).includes(control)) return null;
  if (step !== null && (typeof step !== 'string' || step.length > BROWSER_STEP_MAX)) return null;
  if (botId !== null && (typeof botId !== 'string' || !BOT_ID.test(botId))) return null;
  if (typeof title !== 'string' || title.length > BROWSER_TITLE_MAX) return null;
  if (typeof canGoBack !== 'boolean' || typeof canGoForward !== 'boolean') return null;
  if (!Array.isArray(tabs) || tabs.length > BROWSER_TABS_MAX) return null;
  const read = tabs.map(readTab);
  if (read.some((t) => t === null)) return null;
  return { open, url, control: control as BrowserView['control'], step, botId, title, tabs: read as BrowserTabView[], canGoBack, canGoForward };
}

export function readBrowserAct(raw: unknown): BrowserActView | null {
  if (!isRecord(raw) || !exactKeys(raw, ['done', 'problem', 'view'])) return null;
  const { done, problem, view } = raw;
  if (typeof done !== 'boolean') return null;
  if (problem !== null && (typeof problem !== 'string' || !(BROWSER_ACT_PROBLEMS as readonly string[]).includes(problem))) return null;
  const v = readBrowserView(view);
  return v === null ? null : { done, problem: problem as BrowserActView['problem'], view: v };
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

/** Whose browser: the bot's id, or nothing for the shared one (so the call carries no key). */
const ref = (botId: string | null): { botId?: string } => (botId === null ? {} : { botId });

export const getBrowser = (bridge: MajarraBridge, botId: string | null = null) => call(bridge, 'browser.get', ref(botId), readBrowserView);
export const takeControl = (bridge: MajarraBridge, botId: string | null = null) => call(bridge, 'browser.takeControl', ref(botId), readBrowserView);
export const handBack = (bridge: MajarraBridge, botId: string | null = null) => call(bridge, 'browser.handBack', ref(botId), readBrowserView);
export const closeBrowser = (bridge: MajarraBridge, botId: string | null = null) => call(bridge, 'browser.close', ref(botId), readBrowserView);
export const clearBrowser = (bridge: MajarraBridge, botId: string | null = null) => call(bridge, 'browser.clear', ref(botId), readBrowserView);

/** The person, holding control: back, forward, reload, paste, an address or a tab. */
export const actInBrowser = (
  bridge: MajarraBridge,
  botId: string | null,
  action: BrowserAction,
  extra: { url?: string; tabId?: number } = {},
) => call(bridge, 'browser.act', { ...ref(botId), action, ...extra }, readBrowserAct);

/** A rectangle in CSS pixels, clamped to whole numbers main takes. */
export function toPlace(rect: { left: number; top: number; width: number; height: number }, visible: boolean): BridgeRequests['browser.place'] {
  const clamp = (n: number) => (Number.isFinite(n) ? Math.min(BROWSER_PLACE_MAX, Math.max(0, Math.round(n))) : 0);
  return { visible, x: clamp(rect.left), y: clamp(rect.top), width: clamp(rect.width), height: clamp(rect.height) };
}

export const placeBrowser = (bridge: MajarraBridge, place: BridgeRequests['browser.place'], botId: string | null = null) =>
  call(bridge, 'browser.place', { ...ref(botId), ...place }, (data) => (isRecord(data) && typeof data.placed === 'boolean' ? { placed: data.placed } : null));
