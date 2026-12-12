/**
 * Public channel check (P12-L9) over the bridge: the kinds of private data main found in a public
 * post an approval card holds. Checked and never throws; anything off-shape reads as none, since
 * the step asks either way and the list only explains why.
 */
import type { MajarraBridge } from '../bridge';

export const PRIVATE_DATA_KINDS = ['email', 'phone', 'card', 'iban', 'secret', 'id_number'] as const;
export type PrivateDataKind = (typeof PRIVATE_DATA_KINDS)[number];

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function readPrivateKinds(data: unknown): PrivateDataKind[] | null {
  if (!isRecord(data) || Object.keys(data).length !== 1 || !Array.isArray(data.kinds)) return null;
  const kinds = data.kinds;
  if (kinds.length > PRIVATE_DATA_KINDS.length) return null;
  if (!kinds.every((k) => (PRIVATE_DATA_KINDS as readonly unknown[]).includes(k))) return null;
  if (new Set(kinds).size !== kinds.length) return null;
  return kinds as PrivateDataKind[];
}

/** The kinds found for this approval; empty when none, or when main has no such channel. */
export async function getPrivateCheck(bridge: MajarraBridge, approvalId: string): Promise<PrivateDataKind[]> {
  if (!bridge.channels.includes('approval.privateCheck')) return [];
  let reply: unknown;
  try {
    reply = await bridge.invoke('approval.privateCheck', { approvalId });
  } catch {
    return [];
  }
  if (!isRecord(reply) || reply.ok !== true) return [];
  return readPrivateKinds(reply.data) ?? [];
}
