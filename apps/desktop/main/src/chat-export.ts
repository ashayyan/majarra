import path from 'node:path';
import type { SaveDialogAnswer, SaveDialogOptions } from './audit-export.js';

/**
 * "Save as a file" for a chat. Main asks where with its own save dialog and writes the file itself:
 * the window never names a path. The words come from core's exportMarkdown and exportHtml, which
 * mask secrets; a PDF is printed from the page only once the person said where it goes.
 */
export interface ChatSaverDeps {
  /** Electron's dialog.showSaveDialog, bound to the app window when there is one. */
  readonly showSaveDialog: (options: SaveDialogOptions) => Promise<SaveDialogAnswer>;
  readonly writeFile: (filePath: string, contents: string | Uint8Array) => Promise<void>;
  /** pdf-printer.ts. */
  readonly printPdf: (html: string) => Promise<Uint8Array>;
  /** Where the dialog opens (the Documents folder). */
  readonly defaultDir: () => string;
}

export interface ChatCopy {
  readonly title: string;
  readonly format: 'md' | 'pdf';
  /** Markdown, or the page a PDF is printed from. */
  readonly text: string;
}

const WORDS = Object.freeze({ title: 'Save this chat', button: 'Save', md: 'Markdown file', pdf: 'PDF file' });
const NAME_MAX = 80;
/** Names Windows gives to devices, with any ending. */
const DEVICE_NAME = /^(?:con|prn|aux|nul|(?:com|lpt)\d)(?:\.|$)/i;

/** The chat's title as a file name: no folder, no sign a file name cannot hold, no dot in front or at the end. */
function fileName(title: string): string {
  const name = [...title.replace(/[\\/:*?"<>|\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').replace(/^[\s.]+/, '')].slice(0, NAME_MAX).join('').replace(/[\s.]+$/, '');
  return name === '' || DEVICE_NAME.test(name) ? 'chat' : name;
}

/** Answers true once written; false when the person closed the dialog. Throws when printing or writing fails. */
export function createChatSaver(deps: ChatSaverDeps): (copy: ChatCopy) => Promise<boolean> {
  return async ({ title, format, text }) => {
    const answer = await deps.showSaveDialog({
      title: WORDS.title,
      buttonLabel: WORDS.button,
      defaultPath: path.join(deps.defaultDir(), `${fileName(title)}.${format}`),
      filters: [{ name: WORDS[format], extensions: [format] }],
      properties: ['createDirectory', 'showOverwriteConfirmation'],
    });
    if (answer.canceled || !answer.filePath) return false;
    await deps.writeFile(answer.filePath, format === 'pdf' ? await deps.printPdf(text) : text);
    return true;
  };
}
