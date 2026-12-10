import { CLIPBOARD_WRITE_CHANNEL, parseClipboardWrite } from '@majarra/shared';
import type { IpcMainLike, IpcResponse } from './ipc-router.js';

/**
 * Main side of window.majarra.copyText (#21/#31 MAJOR). The session still denies every
 * permission, clipboard included; the app window asks main instead, which writes plain
 * text only, at most MAX_CLIPBOARD_TEXT characters, and never reads the clipboard.
 */
export function registerClipboardHandler<E>(
  ipcMain: IpcMainLike<E>,
  writeText: (text: string) => void,
  isTrustedSender: (event: E) => boolean,
): void {
  ipcMain.handle(CLIPBOARD_WRITE_CHANNEL, async (event, payload): Promise<IpcResponse> => {
    if (!isTrustedSender(event)) {
      return { ok: false, error: { code: 'FORBIDDEN_SENDER', message: 'Sender is not trusted' } };
    }
    const parsed = parseClipboardWrite(payload);
    if (!parsed.ok) return { ok: false, error: parsed.error };
    try {
      writeText(parsed.text);
    } catch {
      // The error text may hold paths, so it is not passed on.
      return { ok: false, error: { code: 'INTERNAL', message: 'Request failed' } };
    }
    return { ok: true, data: { copied: true } };
  });
}
