import { contextBridge, ipcRenderer } from 'electron';
import { createRendererApi } from './preload-api.js';

contextBridge.exposeInMainWorld(
  'majarra',
  createRendererApi((channel, payload) => ipcRenderer.invoke(channel, payload)),
);
