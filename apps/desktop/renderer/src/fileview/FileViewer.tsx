import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import type { MajarraBridge } from '../bridge';
import { useT, type MessageKey } from '../i18n';
import { fillTemplate } from '../galaxy/model';
import { Message } from '../messages/Message';
import { openFileView, saveFileView, sizeLabel, type FileViewData, type FileViewProblem, type FileViewRequest } from './api';
import { CsvGrid } from './CsvGrid';
import { parseDelimited, serializeDelimited, squared, type Delimited } from './csv';
import './fileView.css';

const TABBABLE = 'button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), iframe, summary, [tabindex]';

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

/**
 * The file viewer (composer, 2026-12-19): a dialog over the chat for a file the person attached,
 * a file a reply named, or one they open. CSV and TSV edit as a grid, text, Markdown and JSON in
 * a plain editor, and a PDF shows in Chromium's own viewer with its words beside it. Save asks
 * first, then main checks the file again before it writes.
 */
export function FileViewer({ bridge, request, onClose }: { bridge: MajarraBridge; request: FileViewRequest; onClose: () => void }) {
  const t = useT();
  const titleId = useId();
  const sheet = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const [loaded, setLoaded] = useState<Loaded>({ kind: 'loading' });
  const [text, setText] = useState('');
  const [grid, setGrid] = useState<Delimited | null>(null);
  const [header, setHeader] = useState(true);
  const [dirty, setDirty] = useState(false);
  const [asking, setAsking] = useState<'save' | 'close' | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<'page' | 'text' | 'preview'>('page');

  useLayoutEffect(() => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    sheet.current?.focus();
  }, []);

  const requestKey = JSON.stringify(request);
  useEffect(() => {
    let live = true;
    void openFileView(bridge, JSON.parse(requestKey) as FileViewRequest).then((answer) => {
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
  }, [bridge, requestKey]);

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
    opener.current?.focus();
    onClose();
  };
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

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (asking) setAsking(null);
      else tryClose();
    } else if (e.key === 'Tab') {
      const stops = Array.from(sheet.current?.querySelectorAll<HTMLElement>(TABBABLE) ?? []).filter((el) => el.tabIndex >= 0);
      const first = stops[0];
      const last = stops.at(-1);
      if (!first || !last) return;
      if (e.shiftKey && (document.activeElement === first || document.activeElement === sheet.current)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && file?.canSave && dirty) {
      e.preventDefault();
      setAsking('save');
    }
  };

  const title = file?.name ?? t('fileViewTitle');
  return createPortal(
    <div className="fv-layer">
      <div className="fv-scrim" onClick={tryClose} />
      <div ref={sheet} role="dialog" aria-modal="true" aria-labelledby={titleId} className="fv-dialog" tabIndex={-1} onKeyDown={onKeyDown}>
        <header className="fv-head">
          <div className="fv-head-text">
            <h2 id={titleId} className="fv-title" dir="auto">
              {title}
            </h2>
            {file && (
              <p className="muted small fv-meta">
                {t(FORMAT_KEYS[file.format])} · <span dir="ltr">{sizeLabel(file.bytes)}</span>
                {dirty && <> · {t('fileViewUnsaved')}</>}
              </p>
            )}
          </div>
          {file?.canSave && (
            <button type="button" className="btn btn-primary btn-small" disabled={!dirty || busy} onClick={() => setAsking('save')}>
              {file.savesAs ? t('fileViewSaveAs') : t('fileViewSave')}
            </button>
          )}
          <button type="button" className="btn btn-ghost btn-small" onClick={tryClose}>
            {t('fileViewClose')}
          </button>
        </header>

        {asking && file && (
          <div className="fv-confirm" role="alertdialog" aria-label={asking === 'save' ? t('fileViewSave') : t('fileViewClose')}>
            <p dir="auto">
              {asking === 'save'
                ? fillTemplate(t(file.savesAs ? 'fileViewConfirmSaveAs' : 'fileViewConfirmSave'), { name: file.name })
                : t('fileViewConfirmClose')}
            </p>
            {asking === 'save' ? (
              <button type="button" className="btn btn-primary btn-small" disabled={busy} autoFocus onClick={() => void save()}>
                {file.savesAs ? t('fileViewSaveAs') : t('fileViewReplace')}
              </button>
            ) : (
              <button type="button" className="btn btn-primary btn-small" autoFocus onClick={close}>
                {t('fileViewDiscard')}
              </button>
            )}
            <button type="button" className="btn btn-ghost btn-small" onClick={() => setAsking(null)}>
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
                <button type="button" className="btn btn-ghost btn-small" aria-pressed={view === 'page'} onClick={() => setView('page')}>
                  {t('fileViewPdfPages')}
                </button>
                <button type="button" className="btn btn-ghost btn-small" aria-pressed={view === 'text'} onClick={() => setView('text')}>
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
                  <button type="button" className="btn btn-ghost btn-small" aria-pressed={view !== 'preview'} onClick={() => setView('page')}>
                    {t('fileViewEdit')}
                  </button>
                  <button type="button" className="btn btn-ghost btn-small" aria-pressed={view === 'preview'} onClick={() => setView('preview')}>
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
      </div>
    </div>,
    document.body,
  );
}
