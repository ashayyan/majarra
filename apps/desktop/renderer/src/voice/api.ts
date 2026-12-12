/**
 * P12-B3: voice input over the bridge. Every answer is checked and nothing throws, like
 * settings/notifications.ts.
 */
import {
  VOICE_DOWNLOAD_ERRORS,
  VOICE_LANGUAGES,
  VOICE_MODEL_IDS,
  VOICE_TEXT_MAX,
  type MajarraBridge,
  type VoiceDownloadView,
  type VoiceModelIdView,
  type VoiceModelView,
  type VoiceSettingView,
  type VoiceStatusView,
} from '../bridge';

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const keys = (v: Record<string, unknown>, expected: string) => Object.keys(v).sort().join(',') === expected;
const isBytes = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === 'string' && (list as readonly string[]).includes(v);

export type VoiceResult = { ok: true; status: VoiceStatusView } | { ok: false; code: string };
export type TranscribeResult = { ok: true; text: string } | { ok: false; code: string };

function readSetting(v: unknown): VoiceSettingView | null {
  if (!isRecord(v) || !keys(v, 'language,model,on') || typeof v.on !== 'boolean') return null;
  if (!oneOf(VOICE_MODEL_IDS, v.model) || !oneOf(VOICE_LANGUAGES, v.language)) return null;
  return { on: v.on, model: v.model, language: v.language };
}

function readModel(v: unknown): VoiceModelView | null {
  if (!isRecord(v) || !keys(v, 'available,bytes,id,installed,needsLanguage') || !oneOf(VOICE_MODEL_IDS, v.id) || !isBytes(v.bytes)) return null;
  if (typeof v.available !== 'boolean' || typeof v.installed !== 'boolean' || typeof v.needsLanguage !== 'boolean') return null;
  return { id: v.id, bytes: v.bytes, available: v.available, installed: v.installed, needsLanguage: v.needsLanguage };
}

function readDownload(v: unknown): VoiceDownloadView | null | undefined {
  if (v === null) return null;
  if (!isRecord(v) || !keys(v, 'error,model,receivedBytes,state,totalBytes') || !oneOf(VOICE_MODEL_IDS, v.model)) return undefined;
  if (v.state !== 'running' && v.state !== 'failed') return undefined;
  if (!isBytes(v.receivedBytes) || !isBytes(v.totalBytes)) return undefined;
  if (v.error !== null && !oneOf(VOICE_DOWNLOAD_ERRORS, v.error)) return undefined;
  return { model: v.model, state: v.state, receivedBytes: v.receivedBytes, totalBytes: v.totalBytes, error: v.error };
}

/** One voice.* answer: exactly the setting, the engine, the models, the download and ready. */
export function readVoiceStatus(raw: unknown): VoiceStatusView | null {
  if (!isRecord(raw) || !keys(raw, 'download,engine,models,ready,setting')) return null;
  const setting = readSetting(raw.setting);
  const download = readDownload(raw.download);
  if (setting === null || download === undefined || typeof raw.engine !== 'boolean' || typeof raw.ready !== 'boolean') return null;
  if (!Array.isArray(raw.models) || raw.models.length > VOICE_MODEL_IDS.length) return null;
  const models: VoiceModelView[] = [];
  for (const m of raw.models) {
    const model = readModel(m);
    if (model === null || models.some((x) => x.id === model.id)) return null;
    models.push(model);
  }
  return { setting, engine: raw.engine, models, download, ready: raw.ready };
}

async function reply(run: () => Promise<unknown>): Promise<{ ok: true; data: unknown } | { ok: false; code: string }> {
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
  return { ok: true, data: answer.data };
}

async function status(run: () => Promise<unknown>): Promise<VoiceResult> {
  const r = await reply(run);
  if (!r.ok) return r;
  const view = readVoiceStatus(r.data);
  return view ? { ok: true, status: view } : { ok: false, code: 'BAD_RESPONSE' };
}

export function getVoice(bridge: MajarraBridge): Promise<VoiceResult> {
  if (!bridge.channels.includes('voice.status')) return Promise.resolve({ ok: false, code: 'NOT_IMPLEMENTED' });
  return status(() => bridge.invoke('voice.status', {}));
}

export function setVoice(bridge: MajarraBridge, setting: VoiceSettingView): Promise<VoiceResult> {
  return status(() => bridge.invoke('voice.set', { on: setting.on, model: setting.model, language: setting.language }));
}

export function downloadVoice(bridge: MajarraBridge, model: VoiceModelIdView): Promise<VoiceResult> {
  return status(() => bridge.invoke('voice.download', { model }));
}

export function cancelVoiceDownload(bridge: MajarraBridge): Promise<VoiceResult> {
  return status(() => bridge.invoke('voice.cancelDownload', {}));
}

export function removeVoiceModel(bridge: MajarraBridge, model: VoiceModelIdView): Promise<VoiceResult> {
  return status(() => bridge.invoke('voice.remove', { model }));
}

export async function transcribe(bridge: MajarraBridge, pcm: Float32Array): Promise<TranscribeResult> {
  const r = await reply(() => bridge.invoke('voice.transcribe', { pcm }));
  if (!r.ok) return r;
  const data = r.data;
  if (!isRecord(data) || !keys(data, 'text') || typeof data.text !== 'string' || data.text.length > VOICE_TEXT_MAX) {
    return { ok: false, code: 'BAD_RESPONSE' };
  }
  return { ok: true, text: data.text };
}

/** Settings tells the mic buttons to look again after a change. */
export const VOICE_CHANGED_EVENT = 'majarra:voice-changed';
export function announceVoiceChange(): void {
  window.dispatchEvent(new Event(VOICE_CHANGED_EVENT));
}

/** Where a typed message and a transcript meet: one space between them, nothing doubled. */
export function withTranscript(current: string, text: string): string {
  const said = text.trim();
  if (said === '') return current;
  if (current.trim() === '') return said;
  return /\s$/.test(current) ? `${current}${said}` : `${current} ${said}`;
}
