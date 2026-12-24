import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { MajarraBridge } from '../bridge';
import { useT, type MessageKey } from '../i18n';
import { fillTemplate } from '../galaxy/model';
import { Message } from '../messages/Message';
import { openFileView, saveFileView, sizeLabel, type FileViewData, type FileViewProblem, type FileViewRequest } from './api';
import { CsvGrid } from './CsvGrid';
import { parseDelimited, serializeDelimited, squared, type Delimited } from './csv';
import './fileView.css';

export const PROBLEM_KEYS: Readonly<Record<FileViewProblem, MessageKey>> = {
  gone: 'fileViewGone',
  outside: 'fileViewOutside',
  too_large: 'fileViewTooLarge',
  not_supported: 'fileViewNotSupported',
  unreadable: 'fileViewUnreadable',
  canceled: 'fileViewCanceled',
  changed: 'fileViewChanged',
  unwritable: 'fileViewUnwritable',
};

const FORMAT_KEYS = {
  csv: 'fileViewFormatCsv',
  tsv: 'fileViewFormatTsv',
  text: 'fileViewFormatText',
  markdown: 'fileViewFormatMarkdown',
  json: 'fileViewFormatJson',
  pdf: 'fileViewFormatPdf',
} as const;

type Loaded = { kind: 'loading' } | { kind: 'failed'; problem: FileViewProblem } | { kind: 'open'; file: FileViewData };

/** Edits not saved yet, by chat, so opening another chat does not lose them. For this window only. */
interface Kept {
  request: FileViewRequest;
  file: FileViewData;
  text: string;
  grid: Delimited | null;
  header: boolean;
}
const kept = new Map<string, Kept>();
/** The file this chat still has unsaved edits in. */
export const keptFile = (chat: string | null): FileViewRequest | null => (chat === null ? null : (kept.get(chat)?.request ?? null));

interface FileViewerProps {
  bridge: MajarraBridge;
  request: FileViewRequest;
  onClose: () => void;
  /** Another file was asked for, and the person chose to go on with this one. */
  onKeep?: (request: FileViewRequest) => void;
  /** The chat it belongs to, to keep unsaved edits by. */
  chat?: string | null;
}

/**
 * The file viewer (composer, 2026-12-19): a file the person attached, a file a reply named, or one
 * they open, beside the chat. CSV and TSV edit as a grid, text, Markdown and JSON in a plain editor,
 * and a PDF shows in Chromium's own viewer with its words beside it. Save asks first, then main
 * checks the file again before it writes.
 */
export function FileViewer({ bridge, request, onClose, onKeep, chat = null }: FileViewerProps) {
  const t = useT();
  const titleId = useId();
  const root = useRef<HTMLElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const [back] = useState(() => {
    const was = chat === null ? undefined : kept.get(chat);
    return was?.request === request ? was : undefined;
  });
  /** The file on screen: another one takes its place at once, or after the person let its edits go. */
  const [shown, setShown] = useState(request);
  const [loaded, setLoaded] = useState<Loaded>(back ? { kind: 'open', file: back.file } : { kind: 'loading' });
  const [text, setText] = useState(back?.text ?? '');
  const [grid, setGrid] = useState<Delimited | null>(back?.grid ?? null);
  const [header, setHeader] = useState(back?.header ?? true);
  const [dirty, setDirty] = useState(back !== undefined);
  const [asking, setAsking] = useState<'save' | 'close' | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<'page' | 'text' | 'preview'>('page');

  if (request !== shown && !dirty) {
    setShown(request);
    setLoaded({ kind: 'loading' });
    setText('');
    setGrid(null);
    setAsking(null);
    setStatus(null);
    setView('page');
  }
  /** A file waits to be shown until these edits are saved or let go. */
  const waiting = request !== shown;

  useLayoutEffect(() => {
    if (back) return;
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    root.current?.focus();
  }, [request, back]);

  useEffect(() => {
    if (back?.request === shown) return;
    let live = true;
    void openFileView(bridge, shown).then((answer) => {
      if (!live) return;
      if (!answer.ok) {
        setLoaded({ kind: 'failed', problem: answer.problem });
        return;
      }
      setLoaded({ kind: 'open', file: answer.file });
      setText(answer.file.text);
      if (answer.file.format === 'csv' || answer.file.format === 'tsv') {
        const doc = parseDelimited(answer.file.text, answer.file.format === 'tsv' ? '\t' : ',');
        setGrid({ ...doc, rows: squared(doc.rows.length > 0 ? doc.rows : [['']]) });
      }
    });
    return () => {
      live = false;
    };
  }, [bridge, shown, back]);

  // Kept while there is something to lose; let go with a save, a discard or a close.
  useEffect(() => {
    if (chat === null) return;
    if (dirty && loaded.kind === 'open') kept.set(chat, { request: shown, file: loaded.file, text, grid, header });
    else kept.delete(chat);
  }, [chat, dirty, loaded, shown, text, grid, header]);

  const file = loaded.kind === 'open' ? loaded.file : null;
  const separator = file?.format === 'tsv' ? '\t' : ',';
  const jsonProblem = useMemo(() => {
    if (file?.format !== 'json' || text.trim() === '' || file.name.toLowerCase().endsWith('.jsonl')) return false;
    try {
      JSON.parse(text);
      return false;
    } catch {
      return true;
    }
  }, [file, text]);

  const close = () => {
    if (chat !== null) kept.delete(chat);
    // Edits let go for another file: that one comes now.
    if (waiting) return setDirty(false);
    opener.current?.focus();
    onClose();
  };
  const keepEditing = () => {
    setAsking(null);
    if (waiting) onKeep?.(shown);
  };
  const question = waiting ? 'close' : asking;
  const tryClose = () => {
    if (dirty) setAsking('close');
    else close();
  };

  const save = async () => {
    if (!file) return;
    setBusy(true);
    const out = grid ? serializeDelimited(grid, separator) : text;
    const saved = await saveFileView(bridge, file.token, out);
    setBusy(false);
    setAsking(null);
    if (saved.ok) {
      setDirty(false);
      setStatus(fillTemplate(t('fileViewSaved'), { name: file.name }));
    } else {
      setStatus(t(PROBLEM_KEYS[saved.problem]));
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (question) keepEditing();
      else tryClose();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && file?.canSave && dirty) {
      e.preventDefault();
      setAsking('save');
    }
  };

  const title = file?.name ?? t('fileViewTitle');
  return (
    <section ref={root} aria-labelledby={titleId} className="fv" tabIndex={-1} onKeyDown={onKeyDown}>
      <header className="fv-head">
        <div className="fv-head-text">
          <h2 id={titleId} className="fv-title" dir="auto">
            {title}
          </h2>
          {file && (
            <p className="muted small fv-meta">
              {t(FORMAT_KEYS[file.format])}, <span>{sizeLabel(file.bytes)}</span>
              {dirty && <>, {t('fileViewUnsaved')}</>}
            </p>
          )}
        </div>
        {file?.canSave && (
          <button type="button" className="btn btn-primary btn-small" disabled={!dirty || busy} onClick={() => setAsking('save')}>
            {file.savesAs ? t('fileViewSaveAs') : t('fileViewSave')}
          </button>
        )}
        <button type="button" className="btn btn-small" onClick={tryClose}>
          {t('fileViewClose')}
        </button>
      </header>

      {question && file && (
        <div className="fv-confirm" role="alertdialog" aria-label={question === 'save' ? t('fileViewSave') : t('fileViewClose')}>
          <p dir="auto">
            {question === 'save'
              ? fillTemplate(t(file.savesAs ? 'fileViewConfirmSaveAs' : 'fileViewConfirmSave'), { name: file.name })
              : t('fileViewConfirmClose')}
          </p>
          {question === 'save' ? (
            <button type="button" className="btn btn-primary btn-small" disabled={busy} autoFocus onClick={() => void save()}>
              {file.savesAs ? t('fileViewSaveAs') : t('fileViewReplace')}
            </button>
          ) : (
            <button type="button" className="btn btn-primary btn-small" autoFocus onClick={close}>
              {t('fileViewDiscard')}
            </button>
          )}
          <button type="button" className="btn btn-small" onClick={keepEditing}>
            {t('fileViewKeepEditing')}
          </button>
        </div>
      )}
      {status && (
        <p className="muted small fv-status" role="status">
          {status}
        </p>
      )}

      <div className="fv-body">
        {loaded.kind === 'loading' && <p className="muted">{t('fileViewLoading')}</p>}
        {loaded.kind === 'failed' && (
          <p role="alert" className="fv-problem">
            {t(PROBLEM_KEYS[loaded.problem])}
          </p>
        )}
        {file && grid && (
          <>
            <label className="fv-check small">
              <input type="checkbox" checked={header} onChange={(e) => setHeader(e.target.checked)} />
              {t('fileViewHeaderRow')}
            </label>
            <CsvGrid
              rows={grid.rows}
              header={header}
              label={file.name}
              onChange={(rows) => {
                setGrid({ ...grid, rows });
                setDirty(true);
                setStatus(null);
              }}
            />
          </>
        )}
        {file?.format === 'pdf' && (
          <>
            <div className="fv-toolbar" role="group" aria-label={t('fileViewPdfViews')}>
              <button type="button" className="btn btn-small" aria-pressed={view === 'page'} onClick={() => setView('page')}>
                {t('fileViewPdfPages')}
              </button>
              <button type="button" className="btn btn-small" aria-pressed={view === 'text'} onClick={() => setView('text')}>
                {t('fileViewPdfText')}
              </button>
            </div>
            {view === 'page' && file.frameUrl ? (
              <iframe className="fv-pdf" src={file.frameUrl} title={file.name} />
            ) : (
              <pre className="fv-pdf-text" dir="auto" tabIndex={0}>
                {file.text || t('fileViewPdfNoText')}
              </pre>
            )}
          </>
        )}
        {file && !grid && file.format !== 'pdf' && (
          <>
            {file.format === 'markdown' && (
              <div className="fv-toolbar" role="group" aria-label={t('fileViewMarkdownViews')}>
                <button type="button" className="btn btn-small" aria-pressed={view !== 'preview'} onClick={() => setView('page')}>
                  {t('fileViewEdit')}
                </button>
                <button type="button" className="btn btn-small" aria-pressed={view === 'preview'} onClick={() => setView('preview')}>
                  {t('fileViewPreview')}
                </button>
              </div>
            )}
            {file.format === 'markdown' && view === 'preview' ? (
              <div className="fv-preview">
                <Message role="assistant" text={text} />
              </div>
            ) : (
              <textarea
                className="fv-editor"
                dir="auto"
                spellCheck={false}
                value={text}
                aria-label={fillTemplate(t('fileViewEditorLabel'), { name: file.name })}
                onChange={(e) => {
                  setText(e.target.value);
                  setDirty(true);
                  setStatus(null);
                }}
              />
            )}
            {jsonProblem && <p className="muted small">{t('fileViewJsonInvalid')}</p>}
          </>
        )}
      </div>
    </section>
  );
}
