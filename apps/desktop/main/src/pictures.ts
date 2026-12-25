import path from 'node:path';
import { PICTURE_MODELS, type PictureChoice } from '@majarra/core';
import { PICTURE_PROVIDERS, type IpcRequest, type ModelToolsResponses } from '@majarra/shared';
import { NotFoundError } from './ipc-router.js';
import { readSettingsFile, SETTINGS_FILE_NAME, writeSettingsKey } from './settings-file.js';

/**
 * Making pictures, main's side: which provider and model the person picked. It runs on the key they
 * have connected already, so there is none of its own. Off until they pick one.
 */

const SETTINGS_KEY = 'pictures';
type Status = ModelToolsResponses['pictures.status'];
type Chosen = NonNullable<Status['chosen']>;
type Provider = Chosen['provider'];

const modelsOf = (provider: Provider): string[] => PICTURE_MODELS[provider].models.map((m) => m.id);

/** A provider and model from the list, or null for anything else: the list changes with the app. */
function known(raw: unknown): Chosen | null {
  const { provider: asked, model } = (raw ?? {}) as { provider?: unknown; model?: unknown };
  const provider = PICTURE_PROVIDERS.find((p) => p === asked);
  return provider !== undefined && typeof model === 'string' && modelsOf(provider).includes(model) ? { provider, model } : null;
}

export interface PicturesForIpc {
  status(): Status;
  set(ask: IpcRequest<'pictures.set'>): Status;
}

export interface PictureSettings extends PicturesForIpc {
  /** What a picture is made with now; null when it is off or the key is gone. */
  choice(): PictureChoice | null;
}

export function openPictureSettings({ dataDir, keyOf }: { readonly dataDir: string; readonly keyOf: (provider: Provider) => string | null }): PictureSettings {
  const file = path.join(dataDir, SETTINGS_FILE_NAME);
  let chosen = known(readSettingsFile(file)?.[SETTINGS_KEY]);
  const status = (): Status => ({ providers: PICTURE_PROVIDERS.map((id) => ({ id, connected: keyOf(id) !== null, models: modelsOf(id) })), chosen });
  return {
    status,
    set(ask) {
      const next = 'off' in ask ? null : known(ask);
      if (next === null && !('off' in ask)) throw new NotFoundError();
      chosen = next;
      writeSettingsKey(dataDir, file, SETTINGS_KEY, chosen);
      return status();
    },
    choice() {
      const key = chosen && keyOf(chosen.provider);
      return chosen && key ? { ...chosen, key } : null;
    },
  };
}
