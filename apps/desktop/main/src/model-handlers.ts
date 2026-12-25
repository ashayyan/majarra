import { modelToolsRequestSchemas, type IpcRequest, type ModelToolsChannel, type ModelToolsResponses } from '@majarra/shared';
import type { IpcHandlers } from './ipc-router.js';
import type { PicturesForIpc } from './pictures.js';
import type { ReadAloudSettings } from './read-aloud.js';
import type { ResearchForIpc } from './research.js';
import type { ToolInstallForIpc } from './tool-install.js';

export interface ModelToolsForIpc {
  readonly abilities: (ask: IpcRequest<'engine.abilities'>) => Promise<ModelToolsResponses['engine.abilities']>;
  readonly install: ToolInstallForIpc;
  readonly research: ResearchForIpc;
  readonly pictures: PicturesForIpc;
  readonly readAloud: ReadAloudSettings;
}

/** What models can do for the window: abilities, tool installs, web research, making pictures and reading aloud. */
export function modelHandlers(notYet: (channel: string) => () => Promise<never>, tools?: ModelToolsForIpc): Pick<IpcHandlers, ModelToolsChannel> {
  if (!tools) return Object.fromEntries(Object.keys(modelToolsRequestSchemas).map((c) => [c, notYet(c)])) as unknown as Pick<IpcHandlers, ModelToolsChannel>;
  const { abilities, install, research, pictures, readAloud } = tools;
  return {
    'engine.abilities': async (ask) => abilities(ask),
    'toolInstall.list': async () => install.list(),
    'toolInstall.start': async (ask) => install.start(ask),
    'research.status': async () => research.status(),
    'research.pasteKey': async () => research.pasteKey(),
    'research.removeKey': async () => research.removeKey(),
    'research.sources': async (ask) => research.sources(ask),
    'pictures.status': async () => pictures.status(),
    'pictures.set': async (ask) => pictures.set(ask),
    'settings.getReadAloud': async () => readAloud.get(),
    'settings.setReadAloud': async (ask) => readAloud.set(ask),
  };
}
