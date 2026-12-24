import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import type { MajarraBridge } from '../bridge';
import { useT, type MessageKey } from '../i18n';
import { fillTemplate } from '../galaxy/model';
import { openFileView, saveFileView, type FileViewData, type FileViewProblem, type FileViewRequest } from './api';
import { parseDelimited, serializeDelimited, squared, type Delimited } from './csv';
import { FileContent, FileHead, FileQuestion, type FileLook } from './FileParts';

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
  const [view, setView] = useState<FileLook>('page');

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

  const edited = () => {
    setDirty(true);
    setStatus(null);
  };
  return createPortal(
    <div className="fv-layer">
      <div className="fv-scrim" onClick={tryClose} />
      <div ref={sheet} role="dialog" aria-modal="true" aria-labelledby={titleId} className="fv-dialog" tabIndex={-1} onKeyDown={onKeyDown}>
        <FileHead titleId={titleId} file={file} dirty={dirty} busy={busy} asking={asking !== null} onSave={() => setAsking('save')} onClose={tryClose} />
        {asking && file && (
          <FileQuestion asking={asking} file={file} busy={busy} onSave={() => void save()} onDiscard={close} onKeep={() => setAsking(null)} />
        )}
        {status && (
          <p className="fv-status" role="status">
            {status}
          </p>
        )}
        <div className="fv-body">
          {loaded.kind === 'loading' && (
            <p className="fv-status" role="status">
              {t('fileViewLoading')}
            </p>
          )}
          {loaded.kind === 'failed' && (
            <p role="alert" className="fv-problem">
              {t(PROBLEM_KEYS[loaded.problem])}
            </p>
          )}
          {file && (
            <FileContent
              file={file}
              text={text}
              rows={grid?.rows ?? null}
              header={header}
              jsonProblem={jsonProblem}
              look={view}
              onLook={setView}
              onHeader={setHeader}
              onRows={(rows) => {
                if (grid) setGrid({ ...grid, rows });
                edited();
              }}
              onText={(value) => {
                setText(value);
                edited();
              }}
            />
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
