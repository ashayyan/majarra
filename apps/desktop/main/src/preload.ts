import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { CLIPBOARD_WRITE_CHANNEL } from '@majarra/shared/channels';
import { createRendererApi } from './preload-api.js';

contextBridge.exposeInMainWorld(
  'majarra',
  createRendererApi(
    (channel, payload) => ipcRenderer.invoke(channel, payload),
    (channel, handler) => {
      // Never hand the renderer the IpcRendererEvent: it carries a sender handle.
      const fn = (_event: IpcRendererEvent, payload: unknown): void => handler(payload);
      ipcRenderer.on(channel, fn);
      return () => {
        ipcRenderer.removeListener(channel, fn);
      };
    },
    (payload) => ipcRenderer.invoke(CLIPBOARD_WRITE_CHANNEL, payload),
  ),
);
