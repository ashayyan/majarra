import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { MajarraBridge } from '../bridge';
import { useT, type MessageKey } from '../i18n';
import { fillTemplate } from '../galaxy/model';
import { openFileView, saveFileView, type FileViewData, type FileViewProblem, type FileViewRequest } from './api';
import { parseDelimited, serializeDelimited, squared, type Delimited } from './csv';
import { FileContent, FileHead, FileQuestion, type FileLook } from './FileParts';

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
  const [view, setView] = useState<FileLook>('page');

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

  const edited = () => {
    setDirty(true);
    setStatus(null);
  };
  return (
    <section ref={root} aria-labelledby={titleId} className="fv" tabIndex={-1} onKeyDown={onKeyDown}>
      <FileHead titleId={titleId} file={file} dirty={dirty} busy={busy} asking={question !== null} onSave={() => setAsking('save')} onClose={tryClose} />
      {question && file && (
        <FileQuestion asking={question} file={file} busy={busy} onSave={() => void save()} onDiscard={close} onKeep={keepEditing} />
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
    </section>
  );
}
