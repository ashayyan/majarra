import { useT, type MessageKey } from '../i18n';
import { fillTemplate } from '../galaxy/model';
import { LineIcon } from '../icons/LineIcon';
import { Message } from '../messages/Message';
import { sizeLabel, type FileViewData } from './api';
import './fileView.css';

const FORMAT_KEYS: Readonly<Record<FileViewData['format'], MessageKey>> = {
  csv: 'fileViewFormatCsv',
  tsv: 'fileViewFormatTsv',
  text: 'fileViewFormatText',
  markdown: 'fileViewFormatMarkdown',
  json: 'fileViewFormatJson',
  pdf: 'fileViewFormatPdf',
  sheet: 'sheetKindXlsx',
  image: 'fileViewFormatImage',
};

interface FileHeadProps {
  titleId: string;
  /** Null while it opens, and when it could not be opened. */
  file: FileViewData | null;
  dirty: boolean;
  busy: boolean;
  /** A question under the head has the one filled button. */
  asking: boolean;
  onSave: () => void;
  onClose: () => void;
  onFullView?: (() => void) | undefined;
}

/** The file's name, what it is and how big, with Save and Close beside it. */
export function FileHead({ titleId, file, dirty, busy, asking, onSave, onClose, onFullView }: FileHeadProps) {
  const t = useT();
  const says = file && [t(FORMAT_KEYS[file.format]), sizeLabel(file.bytes), ...(dirty ? [t('fileViewUnsaved')] : [])].join(', ');
  return (
    <header className="fv-head">
      <LineIcon name={file?.format === 'image' ? 'image' : 'file'} size={18} className="fv-icon" />
      <div className="fv-head-text">
        <h2 id={titleId} className="fv-title" dir="auto">
          {file?.name ?? t('fileViewTitle')}
        </h2>
        {says && <p className="fv-meta">{says}</p>}
      </div>
      <div className="fv-actions">
        {file?.canSave && (
          <button type="button" className={asking ? 'btn btn-small' : 'btn btn-primary btn-small'} disabled={!dirty || busy} onClick={onSave}>
            {t(file.savesAs ? 'fileViewSaveAs' : 'fileViewSave')}
          </button>
        )}
        {onFullView && (
          <button type="button" className="btn btn-icon" aria-label={t('sheetFullView')} title={t('sheetFullView')} onClick={onFullView}>
            <LineIcon name="external" />
          </button>
        )}
        <button type="button" className="btn btn-quiet btn-small" onClick={onClose}>
          {t('fileViewClose')}
        </button>
      </div>
    </header>
  );
}

interface FileQuestionProps {
  asking: 'save' | 'close';
  file: FileViewData;
  busy: boolean;
  onSave: () => void;
  onDiscard: () => void;
  onKeep: () => void;
}

/** The question before the file on the PC is changed, or before edits are let go. */
export function FileQuestion({ asking, file, busy, onSave, onDiscard, onKeep }: FileQuestionProps) {
  const t = useT();
  const save = asking === 'save';
  return (
    <div className="confirm fv-confirm" role="alertdialog" aria-label={t(save ? 'fileViewSave' : 'fileViewClose')}>
      <p dir="auto">
        {save ? fillTemplate(t(file.savesAs ? 'fileViewConfirmSaveAs' : 'fileViewConfirmSave'), { name: file.name }) : t('fileViewConfirmClose')}
      </p>
      <div className="fv-actions">
        {save ? (
          <button type="button" className="btn btn-primary btn-small" disabled={busy} autoFocus onClick={onSave}>
            {t(file.savesAs ? 'fileViewSaveAs' : 'fileViewReplace')}
          </button>
        ) : (
          <button type="button" className="btn btn-bad-fill btn-small" onClick={onDiscard}>
            {t('fileViewDiscard')}
          </button>
        )}
        <button type="button" className="btn btn-quiet btn-small" autoFocus={!save} onClick={onKeep}>
          {t('fileViewKeepEditing')}
        </button>
      </div>
    </div>
  );
}

export type FileLook = 'page' | 'text' | 'preview';

function Looks({ label, looks, now, onLook }: { label: string; looks: readonly [FileLook, string][]; now: FileLook; onLook: (look: FileLook) => void }) {
  return (
    <div className="fv-looks" role="group" aria-label={label}>
      {looks.map(([look, words]) => (
        <button key={look} type="button" className="btn btn-small btn-quiet" aria-pressed={now === look} onClick={() => onLook(look)}>
          {words}
        </button>
      ))}
    </div>
  );
}

interface FileContentProps {
  file: FileViewData;
  text: string;
  jsonProblem: boolean;
  look: FileLook;
  onLook: (look: FileLook) => void;
  onText: (text: string) => void;
}

/** The file itself: a picture, pages or words for a PDF, an editor for text. A spreadsheet has a view of its own. */
export function FileContent({ file, text, jsonProblem, look, onLook, onText }: FileContentProps) {
  const t = useT();
  if (file.format === 'image') return file.frameUrl ? <img className="fv-image" src={file.frameUrl} alt={file.name} /> : <p className="fv-problem">{t('fileViewUnreadable')}</p>;
  if (file.format === 'pdf') {
    const page = look === 'page';
    return (
      <>
        <Looks
          label={t('fileViewPdfViews')}
          looks={[
            ['page', t('fileViewPdfPages')],
            ['text', t('fileViewPdfText')],
          ]}
          now={look}
          onLook={onLook}
        />
        {page && file.frameUrl ? (
          <iframe className="fv-pdf" src={file.frameUrl} title={file.name} />
        ) : (
          <pre className="fv-pdf-text" dir="auto" tabIndex={0}>
            {file.text || t('fileViewPdfNoText')}
          </pre>
        )}
      </>
    );
  }
  const preview = file.format === 'markdown' && look === 'preview';
  return (
    <>
      {file.format === 'markdown' && (
        <Looks
          label={t('fileViewMarkdownViews')}
          looks={[
            ['page', t('fileViewEdit')],
            ['preview', t('fileViewPreview')],
          ]}
          now={preview ? 'preview' : 'page'}
          onLook={onLook}
        />
      )}
      {preview ? (
        <div className="fv-preview" tabIndex={0} role="group" aria-label={file.name}>
          <Message role="assistant" text={text} />
        </div>
      ) : (
        <textarea
          className="fv-editor"
          dir="auto"
          spellCheck={false}
          value={text}
          aria-label={fillTemplate(t('fileViewEditorLabel'), { name: file.name })}
          onChange={(e) => onText(e.target.value)}
        />
      )}
      {jsonProblem && (
        <p className="fv-note" role="status">
          {t('fileViewJsonInvalid')}
        </p>
      )}
    </>
  );
}
