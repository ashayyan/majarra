import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { MajarraBridge } from '../bridge';
import { useT, type MessageKey } from '../i18n';
import { fillTemplate } from '../galaxy/model';
import { openFileView, saveFileView, type FileViewData, type FileViewProblem, type FileViewRequest } from './api';
import { closeSheet, type SheetBook } from '../sheets/api';
import { SheetView } from '../sheets/SheetView';
import { FileContent, FileHead, FileQuestion, type FileLook } from './FileParts';

export const PROBLEM_KEYS: Readonly<Record<FileViewProblem, MessageKey>> = {
  gone: 'fileViewGone',
  outside: 'fileViewOutside',
  too_large: 'fileViewTooLarge',
  not_supported: 'fileViewNotSupported',
  locked_file: 'fileViewLockedFile',
  unreadable: 'fileViewUnreadable',
  canceled: 'fileViewCanceled',
  changed: 'fileViewChanged',
  unwritable: 'fileViewUnwritable',
};

type Loaded = { kind: 'loading' } | { kind: 'failed'; problem: FileViewProblem } | { kind: 'open'; file: FileViewData };

/**
 * Files with edits that are not saved, by chat, so opening another chat does not lose them. For this
 * window only. A spreadsheet's own edits are kept by main; it is opened again, unless it is in no
 * file yet: then it stays open.
 */
interface Kept {
  request: FileViewRequest;
  file: FileViewData | null;
  name: string;
  text: string;
}
const kept = new Map<string, Kept>();
/** The file this chat still has unsaved edits in. */
export const keptFile = (chat: string | null): FileViewRequest | null => (chat === null ? null : (kept.get(chat)?.request ?? null));

/** A sheet that was left with changes main keeps: they are not in the file yet. */
export interface FileLeft {
  name: string;
  request: FileViewRequest;
}
/** The one this chat was left with, without closing it. */
export function keptLeft(chat: string): FileLeft | null {
  const was = kept.get(chat);
  return was && was.file === null ? { name: was.name, request: was.request } : null;
}
export const letGo = (chat: string): void => void kept.delete(chat);

interface FileViewerProps {
  bridge: MajarraBridge;
  request: FileViewRequest;
  onClose: (left?: FileLeft) => void;
  /** Another file was asked for, and the person chose to go on with this one. */
  onKeep?: (request: FileViewRequest) => void;
  /** The chat it belongs to, to keep unsaved edits by. */
  chat?: string | null;
  /** Gives the file the main surface. */
  onFullView?: ((request: FileViewRequest) => void) | undefined;
}

/**
 * The file viewer (composer, 2026-12-19): a file the person attached, a file a reply named, or one
 * they open, beside the chat. Spreadsheets have a view of their own, text, Markdown and JSON edit in
 * a plain editor, and a PDF shows in Chromium's own viewer with its words beside it. Save asks first,
 * then main checks the file again before it writes.
 */
export function FileViewer({ bridge, request, onClose, onKeep, chat = null, onFullView }: FileViewerProps) {
  const t = useT();
  const titleId = useId();
  const root = useRef<HTMLElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const [back] = useState(() => {
    const was = chat === null ? undefined : kept.get(chat);
    return was?.request === request && was.file ? { ...was, file: was.file } : undefined;
  });
  /** The file on screen: another one takes its place at once, or after the person let its edits go. */
  const [shown, setShown] = useState(request);
  const [loaded, setLoaded] = useState<Loaded>(back ? { kind: 'open', file: back.file } : { kind: 'loading' });
  const [text, setText] = useState(back?.text ?? '');
  const [dirty, setDirty] = useState(back !== undefined);
  const [asking, setAsking] = useState<'save' | 'close' | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<FileLook>('page');

  if (request !== shown && !dirty) {
    setShown(request);
    setLoaded({ kind: 'loading' });
    setText('');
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
      if (!live) {
        // Asked for and gone again before it came.
        if (answer.ok && answer.file.book && !('book' in shown)) void closeSheet(bridge, answer.file.book.token);
        return;
      }
      if (!answer.ok) {
        setLoaded({ kind: 'failed', problem: answer.problem });
        return;
      }
      setLoaded({ kind: 'open', file: answer.file });
      setText(answer.file.text);
    });
    return () => {
      live = false;
    };
  }, [bridge, shown, back]);

  const file = loaded.kind === 'open' ? loaded.file : null;
  const book = file?.book ?? null;
  /** Main brings a sheet's edits back when it opens it again; one that only this window has must stay open. */
  const again = book !== null && !book.savesAs && !('book' in shown);

  // Kept while there is something to lose; let go with a save, a discard or a close.
  useEffect(() => {
    if (chat === null) return;
    if (file && (dirty || book?.dirty)) kept.set(chat, { request: shown, file: again ? null : file, name: file.name, text });
    else kept.delete(chat);
  }, [chat, dirty, file, book, again, shown, text]);

  // A sheet is closed when another file takes its place or the viewer goes, unless it waits here for its chat.
  const token = book?.token;
  const mine = !('shared' in shown);
  useEffect(() => {
    if (token === undefined || !mine) return;
    return () => {
      const waits = chat === null ? undefined : kept.get(chat);
      if (waits?.file?.token !== token) void closeSheet(bridge, token);
    };
  }, [bridge, token, mine, chat]);

  const onBook = useCallback((now: SheetBook) => {
    // One that is shared is asked about where it was opened.
    setDirty(mine && now.dirty && now.savesAs);
    setLoaded((was) => (was.kind === 'open' && was.file.book !== now ? { kind: 'open', file: { ...was.file, name: now.name, savesAs: now.savesAs, book: now } } : was));
  }, [mine]);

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
    onClose(again && book?.dirty ? { name: book.name, request: shown } : undefined);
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
    const saved = await saveFileView(bridge, file.token, text);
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

  const ask = question && file && <FileQuestion asking={question} file={file} busy={busy} onSave={() => void save()} onDiscard={close} onKeep={keepEditing} />;
  if (file && book) {
    return (
      <section ref={root} aria-labelledby={titleId} className="fv" tabIndex={-1} onKeyDown={onKeyDown}>
        <SheetView key={book.token} bridge={bridge} book={book} request={shown} titleId={titleId} onBook={onBook} onClose={tryClose} onFullView={onFullView && ((now) => onFullView({ book: now, shared: true }))} question={ask} />
      </section>
    );
  }
  // A picture and a PDF have nothing to lose, so they open a second time over the whole surface.
  const wide = onFullView && file && (file.format === 'image' || file.format === 'pdf') && !('pick' in shown) ? () => onFullView(shown) : undefined;
  return (
    <section ref={root} aria-labelledby={titleId} className="fv" tabIndex={-1} onKeyDown={onKeyDown}>
      <FileHead titleId={titleId} file={file} dirty={dirty} busy={busy} asking={question !== null} onSave={() => setAsking('save')} onClose={tryClose} onFullView={wide} />
      {ask}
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
            jsonProblem={jsonProblem}
            look={view}
            onLook={setView}
            onText={(value) => {
              setText(value);
              setDirty(true);
              setStatus(null);
            }}
          />
        )}
      </div>
    </section>
  );
}
