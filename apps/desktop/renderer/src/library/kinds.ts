import type { MessageKey } from '../i18n';
import type { LineIconName } from '../icons/LineIcon';

interface Kind {
  id: string;
  one: MessageKey;
  many: MessageKey;
  icon: LineIconName;
}
/** What a thing in the library is, in words and as an icon. */
export const KINDS: readonly Kind[] = [
  { id: 'sheet', one: 'librarySheet', many: 'librarySheets', icon: 'table' },
  { id: 'document', one: 'libraryDocument', many: 'libraryDocuments', icon: 'document' },
  { id: 'deck', one: 'libraryDeck', many: 'libraryDecks', icon: 'screen' },
  { id: 'pdf', one: 'libraryPdf', many: 'libraryPdfs', icon: 'document' },
  { id: 'image', one: 'libraryImage', many: 'libraryImages', icon: 'image' },
  { id: 'board', one: 'libraryBoard', many: 'libraryBoards', icon: 'board' },
  { id: 'page', one: 'libraryPage', many: 'libraryPages', icon: 'web' },
  { id: 'text', one: 'libraryText', many: 'libraryTexts', icon: 'file' },
  { id: 'data', one: 'libraryData', many: 'libraryDatas', icon: 'code' },
  { id: 'link', one: 'libraryLink', many: 'libraryLinks', icon: 'link' },
];
const OTHER: Pick<Kind, 'one' | 'icon'> = { one: 'libraryFile', icon: 'file' };
/** One that a later version of main names is a file here. */
export const kindOf = (id: string): Pick<Kind, 'one' | 'icon'> => KINDS.find((k) => k.id === id) ?? OTHER;

/** The icon of a file by its name, in a folder. */
export function iconOf(name: string): LineIconName {
  if (/\.(?:xlsx|xlsm|xls|ods|csv|tsv)$/i.test(name)) return 'table';
  if (/\.(?:png|jpe?g|webp|gif|svg|bmp|avif)$/i.test(name)) return 'image';
  if (/\.(?:docx?|pdf|odt|rtf)$/i.test(name)) return 'document';
  return 'file';
}
