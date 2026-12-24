/** What models can do, over the bridge: web research, its sources, and who makes pictures. Checked here, and never throws. */
import type { BridgeRequests, MajarraBridge } from '../bridge';
import { call } from '../chat/api';

/** A page a chat read. Its number belongs to the chat and never changes. */
export interface Source {
  n: number;
  url: string;
  title: string;
  site: string;
  readAt: string;
}

const KEY_PROBLEMS = ['empty', 'shape', 'refused', 'offline'] as const;
/** `failed`: the call itself did not go through. */
export type KeyProblem = (typeof KEY_PROBLEMS)[number] | 'failed';

export type PictureProviderId = Extract<BridgeRequests['pictures.set'], { provider: unknown }>['provider'];
export interface PictureStatus {
  providers: { id: PictureProviderId; connected: boolean; models: string[] }[];
  chosen: { provider: PictureProviderId; model: string } | null;
}

type Fields = Record<string, unknown>;
const isFields = (v: unknown): v is Fields => typeof v === 'object' && v !== null && !Array.isArray(v);

async function ask(run: () => Promise<unknown>): Promise<Fields | null> {
  const answer = await call(run);
  return answer.ok && isFields(answer.data) ? answer.data : null;
}

/** Whether a search key is saved; null when it could not be read. */
export async function hasResearchKey(bridge: MajarraBridge): Promise<boolean | null> {
  const data = await ask(() => bridge.invoke('research.status', {}));
  return typeof data?.key === 'boolean' ? data.key : null;
}

/** Main reads the clipboard once, tries the key and keeps it. Null when it is saved. */
export async function pasteResearchKey(bridge: MajarraBridge): Promise<KeyProblem | null> {
  const data = await ask(() => bridge.invoke('research.pasteKey', {}));
  return data?.ok === true ? null : (KEY_PROBLEMS.find((p) => p === data?.problem) ?? 'failed');
}

export async function removeResearchKey(bridge: MajarraBridge): Promise<boolean> {
  return (await ask(() => bridge.invoke('research.removeKey', {})))?.key === false;
}

function readSource(v: unknown): Source | null {
  if (!isFields(v)) return null;
  const { n, url, title, site, readAt } = v;
  if (typeof n !== 'number' || typeof url !== 'string' || typeof title !== 'string' || typeof site !== 'string' || typeof readAt !== 'string') return null;
  return { n, url, title: title.trim() || site, site, readAt };
}

/** The pages a chat read, by their numbers; null when they could not be read. */
export async function researchSources(bridge: MajarraBridge, threadId: string): Promise<ReadonlyMap<number, Source> | null> {
  const data = await ask(() => bridge.invoke('research.sources', { threadId }));
  if (!Array.isArray(data?.sources)) return null;
  return new Map(data.sources.map(readSource).flatMap((s) => (s ? [[s.n, s]] : [])));
}

const isProvider = (v: unknown): v is PictureProviderId => v === 'openai' || v === 'xai';

function readPictures(data: Fields | null): PictureStatus | null {
  if (!data || !Array.isArray(data.providers)) return null;
  const providers = data.providers.flatMap((p) =>
    isFields(p) && isProvider(p.id) && typeof p.connected === 'boolean' && Array.isArray(p.models) ? [{ id: p.id, connected: p.connected, models: p.models.filter((m) => typeof m === 'string') }] : [],
  );
  const { chosen } = data;
  return { providers, chosen: isFields(chosen) && isProvider(chosen.provider) && typeof chosen.model === 'string' ? { provider: chosen.provider, model: chosen.model } : null };
}

export const pictureStatus = async (bridge: MajarraBridge) => readPictures(await ask(() => bridge.invoke('pictures.status', {})));
export const setPictures = async (bridge: MajarraBridge, choice: BridgeRequests['pictures.set']) => readPictures(await ask(() => bridge.invoke('pictures.set', choice)));
