import { BOT_ENGINE_CHOICES, type BotEngineChoice, type MajarraBridge } from '../bridge';
import { ENGINES, ENGINE_DETECT_STATES, type EngineDetectResult, type EngineDetectState } from './detect';
import type { ConnectStatus } from './EngineConnect';

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

const MAX_VERSION = 64;

/** Same rules as engineDetectSchema in shared: a known state, an optional short version, nothing else. */
function readDetectResult(data: unknown): EngineDetectResult | null {
  if (!isRecord(data)) return null;
  const keys = Object.keys(data);
  if (keys.some((k) => k !== 'state' && k !== 'version')) return null;
  if (!(ENGINE_DETECT_STATES as readonly unknown[]).includes(data.state)) return null;
  const state = data.state as EngineDetectState;
  if (data.version === undefined) return { state };
  if (typeof data.version !== 'string' || data.version.length < 1 || data.version.length > MAX_VERSION) return null;
  return { state, version: data.version };
}

/**
 * Ask main which state the engine CLI is in (engine.detect, P1-B3). Never throws, and a
 * broken or refused answer becomes { kind: 'error' } so the card offers a retry.
 */
export async function detectEngine(bridge: MajarraBridge): Promise<ConnectStatus> {
  let answer: unknown;
  try {
    answer = await bridge.invoke('engine.detect', {});
  } catch {
    return { kind: 'error' };
  }
  if (!isRecord(answer) || answer.ok !== true) return { kind: 'error' };
  const result = readDetectResult(answer.data);
  return result ? { kind: 'detected', result } : { kind: 'error' };
}

/**
 * P3-B6: the engines main found installed (engine.installed): known engine ids only. Never throws;
 * a refused or off-shape answer reads as none found, so nothing extra is offered.
 */
export async function installedEngines(bridge: MajarraBridge): Promise<BotEngineChoice[]> {
  let answer: unknown;
  try {
    answer = await bridge.invoke('engine.installed', {});
  } catch {
    return [];
  }
  if (!isRecord(answer) || answer.ok !== true || !isRecord(answer.data)) return [];
  const engines = answer.data.engines;
  if (!Array.isArray(engines)) return [];
  return BOT_ENGINE_CHOICES.filter((e) => engines.includes(e));
}

/** Exact https origins of the vendor pages the connect screen links to. Main checks again. */
const ALLOWED_ORIGINS: ReadonlySet<string> = new Set(
  Object.values(ENGINES).map((engine) => new URL(engine.installUrl).origin),
);

export function isAllowedVendorUrl(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return (
    parsed.protocol === 'https:' && parsed.username === '' && parsed.password === '' && ALLOWED_ORIGINS.has(parsed.origin)
  );
}

/**
 * Open a vendor page in the default browser through a preload openExternal hook.
 * Resolves false when the url is off the allowlist, there is no hook, or main refused or
 * failed; the caller then shows the address to copy.
 */
export async function openVendorPage(bridge: MajarraBridge, url: string): Promise<boolean> {
  if (!isAllowedVendorUrl(url) || typeof bridge.openExternal !== 'function') return false;
  try {
    const answer = await bridge.openExternal(url);
    return isRecord(answer) && answer.ok === true;
  } catch {
    return false;
  }
}
