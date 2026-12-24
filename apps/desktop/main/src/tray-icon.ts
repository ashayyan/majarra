import { drawMark, type Mark } from './icon-art.js';
import { encodePng } from './png.js';

/**
 * P5-B6: the tray icon. The same mark as the app icon, drawn here as a PNG Electron's nativeImage
 * reads (no native module, no file on disk), once for each scale Windows shows the tray at.
 */
export const TRAY_SCALES = Object.freeze([
  { scaleFactor: 1, size: 16 },
  { scaleFactor: 1.25, size: 20 },
  { scaleFactor: 1.5, size: 24 },
  { scaleFactor: 2, size: 32 },
] as const);

export type TraySize = (typeof TRAY_SCALES)[number]['size'];

export function trayPng(mark: Mark, size: TraySize = 16): Buffer {
  return encodePng(drawMark(size, mark), size, size);
}

/** What the tray says at a glance: what waits for the person first, then what runs, then the pause. */
export function trayMark(state: { readonly waiting: number; readonly chats: number; readonly routines: number; readonly paused: boolean }): Mark {
  if (state.waiting > 0) return 'needs-you';
  if (state.chats > 0 || state.routines > 0) return 'working';
  return state.paused ? 'paused' : 'rest';
}
