import { MAX_CLIPBOARD_TEXT, type MajarraBridge } from '../bridge';
import type { BoardContent, BoardView } from '../featureRequests';
import type { MessageKey } from '../i18n';
import type { RowMenuItem } from '../states/RowMenu';
import { exportRows, savePicture } from './api';
import { dataToExport, diagramToMermaid, diagramToSvg } from './exportText';
import type { DataView, Diagram } from './types';

/** The names main takes for a file. */
const FILE_NAME_MAX = 100;

interface Saved {
  name: string;
  content: BoardContent;
  view: BoardView;
}

/** What can be copied or saved from a tile or a visual, as the person sees it. `said` gets the words for what came of it. */
export function saveItems(bridge: MajarraBridge, { name, content, view }: Saved, t: (key: MessageKey) => string, said: (key: MessageKey) => void): RowMenuItem[] {
  const file = name.slice(0, FILE_NAME_MAX).trim() || t('boardKindDiagram');
  const copy = (text: string): RowMenuItem[] =>
    bridge.copyText && text.length > 0 && text.length <= MAX_CLIPBOARD_TEXT
      ? [{ id: 'copy', label: t('boardCopy'), icon: 'copy', run: () => void bridge.copyText?.(text).then((ok) => said(ok ? 'boardCopied' : 'boardCopyFailed'), () => said('boardCopyFailed')) }]
      : [];
  if (content.kind === 'data') {
    const { columns, rows } = dataToExport(content, view as DataView);
    const save = (as: 'csv' | 'xlsx') => void exportRows(bridge, { name: file, columns, rows, as }).then((ok) => said(ok ? 'boardSavedLibrary' : 'boardSaveFailed'));
    const text = [columns, ...rows].map((row) => row.map((cell) => String(cell ?? '').replace(/\s+/g, ' ')).join('\t')).join('\n');
    return [
      ...copy(text),
      { id: 'csv', label: t('boardSaveCsv'), icon: 'download', run: () => save('csv') },
      { id: 'xlsx', label: t('boardSaveExcel'), icon: 'table', run: () => save('xlsx') },
    ];
  }
  if (content.kind === 'diagram') {
    const diagram = content as Diagram;
    const mermaid = diagramToMermaid(diagram);
    const save = (format: 'svg' | 'mermaid', text: string) =>
      void savePicture(bridge, { name: file, format, text }).then((ok) => {
        // The person closed the dialog: there is nothing to say.
        if (ok !== false) said(ok ? 'boardSaved' : 'boardSaveFailed');
      });
    return [
      ...copy(mermaid),
      { id: 'svg', label: t('boardSavePicture'), icon: 'image', run: () => save('svg', diagramToSvg(diagram, 'at' in view ? view.at : {})) },
      { id: 'mermaid', label: t('boardSaveMermaid'), icon: 'code', run: () => save('mermaid', mermaid) },
    ];
  }
  return content.kind === 'note' ? copy(content.text) : [];
}
