import type { PlusContext, PlusEntry } from '../chat/PlusMenu';
import type { FileViewRequest } from '../fileview/api';
import { translate } from '../i18n';
import { closeSheet, createSheet } from './api';

/** What sheets add to the composer's plus menu: a new one, open beside the chat. */
export const sheetPlus = ({ bridge, threadId, openFile }: PlusContext): PlusEntry[] => {
  const name = translate('sheetNewFile');
  const make = async (): Promise<FileViewRequest | null> => {
    // In the chat's own folder, where its bot can work in it too; else only in this window until it is saved.
    const book = (await createSheet(bridge, threadId, name)) ?? (await createSheet(bridge, null, name));
    if (!book || book.savesAs || threadId === null) return book && { book };
    // It is a file by now, so it opens as one, and its edits are kept the way any file's are.
    await closeSheet(bridge, book.token);
    return { threadId, path: book.name };
  };
  return [{ id: 'sheet-new', label: name, icon: 'sheet', run: () => void make().then((request) => request && openFile(request)) }];
};
