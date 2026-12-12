import { ATTACH_FILE_BYTES_MAX, ATTACH_FILES_MAX, type AttachPickResponse, type Locale } from '@majarra/shared';
import type { AttachmentStore } from '@majarra/core';

/**
 * P12-O3: main's own open dialog for files to attach to a message. The renderer never names a
 * path: main asks, reads the files the person picked, and keeps only their text in the store.
 * A file over the size limit is refused before it is read; past ATTACH_FILES_MAX are left out.
 */

export interface AttachDialogOptions {
  title: string;
  buttonLabel: string;
  defaultPath: string;
  properties: ['openFile', 'multiSelections'];
}

export interface AttachDialogAnswer {
  canceled: boolean;
  filePaths: string[];
}

export interface AttachmentPickerDeps {
  showOpenDialog: (options: AttachDialogOptions) => Promise<AttachDialogAnswer>;
  fileSize: (filePath: string) => Promise<number>;
  readFile: (filePath: string) => Promise<Uint8Array>;
  store: Pick<AttachmentStore, 'add' | 'tooLarge'>;
  locale: () => Locale;
  defaultDir: () => string;
}

const WORDS: Readonly<Record<Locale, { title: string; button: string }>> = Object.freeze({
  ar: { title: 'إرفاق ملفات', button: 'أرفِق' },
  en: { title: 'Attach files', button: 'Attach' },
});

export function createAttachmentPicker(deps: AttachmentPickerDeps): () => Promise<AttachPickResponse> {
  return async () => {
    const words = WORDS[deps.locale()] ?? WORDS.en;
    const answer = await deps.showOpenDialog({
      title: words.title,
      buttonLabel: words.button,
      defaultPath: deps.defaultDir(),
      properties: ['openFile', 'multiSelections'],
    });
    const result: AttachPickResponse = { files: [], refused: [] };
    if (answer.canceled) return result;
    for (const filePath of answer.filePaths.slice(0, ATTACH_FILES_MAX)) {
      let kept;
      try {
        kept = (await deps.fileSize(filePath)) > ATTACH_FILE_BYTES_MAX ? deps.store.tooLarge(filePath) : deps.store.add(filePath, await deps.readFile(filePath));
      } catch {
        // A file gone or locked since the dialog: named, with nothing read.
        kept = { refused: { ...deps.store.tooLarge(filePath).refused, reason: 'unreadable' as const } };
      }
      if ('file' in kept) result.files.push(kept.file);
      else result.refused.push(kept.refused);
    }
    return result;
  };
}
