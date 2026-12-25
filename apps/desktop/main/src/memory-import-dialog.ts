/**
 * P12-M2: main's own open dialog for an export from another assistant. The renderer never names a
 * path: main asks, reads the one file the person picked, and hands its name and text to the
 * handler. A file over the size limit is refused before it is read.
 */

/** Largest export read, in bytes: a ChatGPT data export's conversations.json can be large. */
export const MEMORY_EXPORT_MAX_BYTES = 200 * 1024 * 1024;

export interface OpenDialogOptions {
  title: string;
  buttonLabel: string;
  defaultPath: string;
  filters: { name: string; extensions: string[] }[];
  properties: ['openFile'];
}

export interface OpenDialogAnswer {
  canceled: boolean;
  filePaths: string[];
}

export interface MemoryExportPickerDeps {
  showOpenDialog: (options: OpenDialogOptions) => Promise<OpenDialogAnswer>;
  fileSize: (filePath: string) => Promise<number>;
  readFile: (filePath: string) => Promise<string>;
  defaultDir: () => string;
}

const WORDS = Object.freeze({ title: 'Import memory from another assistant', button: 'Open', filter: 'Export file' });

const baseName = (filePath: string): string => filePath.split(/[\\/]/).pop() ?? '';

/** The picked file, or `tooLarge` without its text when it is over the limit. */
export type PickedExport = { readonly name: string; readonly text: string; readonly tooLarge?: true };

export function createMemoryExportPicker(deps: MemoryExportPickerDeps): () => Promise<PickedExport | null> {
  return async () => {
    const answer = await deps.showOpenDialog({
      title: WORDS.title,
      buttonLabel: WORDS.button,
      defaultPath: deps.defaultDir(),
      filters: [{ name: WORDS.filter, extensions: ['json', 'txt', 'md', 'html', 'htm'] }],
      properties: ['openFile'],
    });
    const filePath = answer.canceled ? undefined : answer.filePaths[0];
    if (!filePath) return null;
    const name = baseName(filePath);
    if ((await deps.fileSize(filePath)) > MEMORY_EXPORT_MAX_BYTES) return { name, text: '', tooLarge: true };
    return { name, text: await deps.readFile(filePath) };
  };
}
