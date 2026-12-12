/**
 * The vault over the bridge (P0-B5, P12-L6): names of saved secrets, saving and removing one.
 * A value only ever goes out in secret.put; nothing here reads one back, logs one or keeps one.
 */
import type { MajarraBridge } from '../bridge';

export const SECRET_LABEL = /^[a-z0-9][a-z0-9._-]{0,63}$/;
export const SECRET_VALUE_MAX_BYTES = 8192;

export type VaultAnswer<T> = { ok: true; value: T } | { ok: false; code: string };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Bytes the value takes as UTF-8, as main counts it. */
export const secretBytes = (value: string): number => new TextEncoder().encode(value).length;

async function call<T>(run: () => Promise<unknown>, read: (data: unknown) => T | null): Promise<VaultAnswer<T>> {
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

export function listSecrets(bridge: MajarraBridge): Promise<VaultAnswer<string[]>> {
  if (!bridge.channels.includes('secret.list')) return Promise.resolve({ ok: false, code: 'NOT_IMPLEMENTED' });
  return call(
    () => bridge.invoke('secret.list', {}),
    (data) => {
      if (!isRecord(data) || Object.keys(data).length !== 1 || !Array.isArray(data.labels)) return null;
      const labels = data.labels;
      return labels.every((l) => typeof l === 'string' && SECRET_LABEL.test(l)) ? (labels as string[]) : null;
    },
  );
}

/** Saves the value under the label; a name already there is replaced. */
export function saveSecret(bridge: MajarraBridge, label: string, value: string): Promise<VaultAnswer<true>> {
  return call(
    () => bridge.invoke('secret.put', { label, value }),
    (data) => (isRecord(data) && data.ok === true ? true : null),
  );
}

export function removeSecret(bridge: MajarraBridge, label: string): Promise<VaultAnswer<boolean>> {
  return call(
    () => bridge.invoke('secret.delete', { label }),
    (data) => (isRecord(data) && typeof data.deleted === 'boolean' ? data.deleted : null),
  );
}
