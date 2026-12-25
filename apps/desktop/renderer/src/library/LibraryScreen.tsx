import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { BoardTarget } from '../boards/BoardsScreen';
import { listThreads, type BotSummary, type MajarraBridge } from '../bridge';
import { DocumentReview } from '../documents/DocumentReview';
import { viewableName, type FileViewRequest } from '../fileview/api';
import { FileViewer, keptFile, keptLeft, letGo, type FileLeft } from '../fileview/FileViewer';
import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { dayLabel, groupByDay } from '../logbook/model';
import { createSheet } from '../sheets/api';
import { LeftNote } from '../sheets/LeftNote';
import { EmptyNote, LoadError } from '../states/Blocks';
import { GroupTabs } from '../states/GroupTabs';
import { ViewHead } from '../states/ViewHead';
import { libraryAct, type LibraryAction, type LibraryItem } from './api';
import { FolderTree } from './FolderTree';
import { KINDS } from './kinds';
import { LibraryRow, nameOf } from './LibraryRow';
import { useLibrary } from './useLibrary';

export interface LibraryScreenProps {
  bridge: MajarraBridge;
  onClose: () => void;
  bots: readonly BotSummary[];
  /** A file or sheet to show over the whole surface ("Full view" in a chat). Without it: the list. */
  file?: FileViewRequest | undefined;
  onOpenThread: (threadId: string) => void;
  onOpenBoard: (target: BoardTarget) => void;
}

type Part = 'made' | 'folders';
const PARTS: readonly Part[] = ['made', 'folders'];
const PART_NAMES: Readonly<Record<Part, MessageKey>> = { made: 'libraryMade', folders: 'libraryFolders' };
/** What this screen has open keeps its unsaved edits under this name, as a chat does under its own. */
const HERE = 'library';
/** A search starts once the typing pauses. */
const PAUSE = 180;
const DID: Readonly<Partial<Record<LibraryAction, MessageKey>>> = { reveal: 'libraryRevealed', trash: 'libraryTrashed', forget: 'libraryForgotten', keep: 'libraryKept' };

type Open = { file: FileViewRequest } | { review: string };
/** What it starts with: the file it was asked for, else the one whose edits only this window has. */
const startWith = (file: FileViewRequest | undefined): Open | null => {
  const start = file ?? (keptLeft(HERE) ? null : keptFile(HERE));
  return start && { file: start };
};

/** What the bots made, by day, and the folders around it. A file opens over the whole surface. */
export function LibraryScreen({ bridge, onClose, bots, file, onOpenThread, onOpenBoard }: LibraryScreenProps): ReactNode {
  const t = useT();
  const titleId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const [asked, setAsked] = useState(file);
  const [open, setOpen] = useState<Open | null>(() => startWith(file));
  const [part, setPart] = useState<Part>('made');
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);
  const [left, setLeft] = useState<FileLeft | null>(() => keptLeft(HERE));
  const [typed, setTyped] = useState('');
  const [find, setFind] = useState('');
  const [kind, setKind] = useState('');
  const [botId, setBotId] = useState('');
  const chats = useChatNames(bridge);
  const list = useLibrary(bridge, { ...(find !== '' && { find }), ...(kind !== '' && { kind }), ...(botId !== '' && { botId }) });
  // Asked for something else while it was on screen.
  if (asked !== file) {
    setAsked(file);
    setOpen(startWith(file));
  }

  useEffect(() => {
    const timer = setTimeout(() => setFind(typed.trim()), PAUSE);
    return () => clearTimeout(timer);
  }, [typed]);

  // Back from a file: on the row it was opened from, else at the title.
  const from = useRef<string | null>(null);
  const listed = open === null;
  useEffect(() => {
    if (!listed) return;
    const row = from.current === null ? null : document.querySelector<HTMLElement>(`[data-library="${from.current}"]`);
    (row ?? heading.current)?.focus();
    from.current = null;
  }, [listed]);

  const show = (next: Open, item?: LibraryItem) => {
    setNote(null);
    setLeft(null);
    from.current = item?.id ?? null;
    setOpen(next);
  };
  const act = async (item: LibraryItem, action: LibraryAction) => {
    const name = nameOf(item);
    const did = await libraryAct(bridge, item.id, action);
    const words = did === 'done' ? DID[action] : did === 'gone' ? 'libraryGone' : did === 'in_use' ? 'libraryInUse' : 'libraryFailed';
    setNote(words ? { text: fillTemplate(t(words), { name }), ...(did !== 'done' && { bad: true }) } : null);
    if (did === 'gone') list.reload();
    if (action === 'forget' || action === 'trash') heading.current?.focus();
  };
  const openItem = (item: LibraryItem) => {
    if (item.source === 'board') return item.boardId !== null ? onOpenBoard({ boardId: item.boardId }) : undefined;
    if (item.source === 'link') return item.threadId !== null ? onOpenThread(item.threadId) : undefined;
    if (item.words) return show({ review: item.id }, item);
    if (viewableName(item.name)) return show({ file: { libraryId: item.id } }, item);
    // Nothing here can show it, so it is shown where it is.
    void act(item, 'reveal');
  };
  const newSheet = async () => {
    const book = await createSheet(bridge, null, t('sheetNewFile'));
    if (book) show({ file: { book } });
    else setNote({ text: t('sheetNewFailed'), bad: true });
  };

  if (open && 'file' in open) {
    const whole = asked !== undefined && open.file === asked;
    return (
      <div className="library-file">
        <FileViewer
          bridge={bridge}
          request={open.file}
          chat={whole ? null : HERE}
          onKeep={(request) => setOpen({ file: request })}
          onClose={(now) => {
            // Full view was asked for in a chat: that is where it goes back to.
            if (whole) return onClose();
            setLeft(now ?? null);
            setOpen(null);
          }}
        />
      </div>
    );
  }
  if (open) {
    return (
      <DocumentReview
        bridge={bridge}
        id={open.review}
        onBack={(said) => {
          setOpen(null);
          if (said === undefined) return;
          setNote({ text: said });
          list.reload();
        }}
      />
    );
  }

  const filtered = find !== '' || kind !== '' || botId !== '';
  const clear = () => {
    setTyped('');
    setFind('');
    setKind('');
    setBotId('');
  };
  const { items } = list;
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    e.preventDefault();
    onClose();
  };
  const made = (
    <div className="library-made">
      {(filtered || typed !== '' || (items !== null && items.length > 0)) && (
        <div role="search" aria-label={t('libraryFind')} className="library-tools">
          <span className="library-search">
            <LineIcon name="search" size={16} />
            <input type="search" className="field" aria-label={t('libraryFind')} placeholder={t('libraryFind')} value={typed} maxLength={200} onChange={(e) => setTyped(e.target.value)} />
          </span>
          <select className="field" aria-label={t('libraryKind')} value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="">{t('libraryKindAll')}</option>
            {KINDS.map((k) => (
              <option key={k.id} value={k.id}>
                {t(k.many)}
              </option>
            ))}
          </select>
          {bots.length > 0 && (
            <select className="field" aria-label={t('libraryBot')} value={botId} onChange={(e) => setBotId(e.target.value)}>
              <option value="">{t('libraryBotAll')}</option>
              {bots.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          )}
        </div>
      )}
      {list.failed ? (
        <LoadError onRetry={list.reload}>{t('libraryLoadFailed')}</LoadError>
      ) : items === null ? (
        <p role="status" className="library-quiet">
          {t('libraryLoading')}
        </p>
      ) : items.length === 0 ? (
        filtered ? (
          <div className="library-none">
            <p role="status">{find !== '' ? fillTemplate(t('libraryNoMatch'), { text: find }) : t('libraryNoneSuch')}</p>
            <button type="button" className="btn btn-small" onClick={clear}>
              {t('libraryClear')}
            </button>
          </div>
        ) : (
          <EmptyNote icon="library">{t('libraryEmpty')}</EmptyNote>
        )
      ) : (
        <>
          {groupByDay(items).map(({ day, entries }) => (
            <section key={day} className="library-day" aria-label={dayLabel(day)}>
              <h3>{dayLabel(day)}</h3>
              <ul className="rows">
                {entries.map((item) => (
                  <LibraryRow
                    key={item.id}
                    item={item}
                    bot={bots.find((b) => b.id === item.botId)}
                    chat={item.threadId === null ? undefined : chats.get(item.threadId)}
                    onOpen={() => openItem(item)}
                    onAct={(action) => void act(item, action)}
                    onOpenThread={onOpenThread}
                  />
                ))}
              </ul>
            </section>
          ))}
          {list.more && (
            <button type="button" className="btn library-older" aria-disabled={list.reading} onClick={list.reading ? undefined : list.older}>
              {t('libraryOlder')}
            </button>
          )}
        </>
      )}
    </div>
  );

  return (
    <section className="view library" aria-labelledby={titleId} onKeyDown={onKeyDown}>
      <ViewHead
        titleId={titleId}
        title={t('libraryTitle')}
        intro={t('libraryIntro')}
        headingRef={heading}
        onBack={onClose}
        actions={
          <button type="button" className="btn btn-primary" onClick={() => void newSheet()}>
            <LineIcon name="plus" size={16} />
            {t('sheetNewFile')}
          </button>
        }
      />
      {left && (
        <LeftNote
          left={left}
          onOpen={() => show({ file: left.request })}
          onDismiss={() => {
            letGo(HERE);
            setLeft(null);
            heading.current?.focus();
          }}
        />
      )}
      <p role="status" className="library-note" data-bad={note?.bad}>
        {note?.text}
      </p>
      <GroupTabs groups={PARTS} names={PART_NAMES} label={t('libraryTitle')} selected={part} onSelect={setPart} panels={{ made, folders: <FolderTree bridge={bridge} threadId={null} canAdd onOpen={(request) => show({ file: request })} /> }} />
    </section>
  );
}

/** What each chat is called, by its id. */
function useChatNames(bridge: MajarraBridge): ReadonlyMap<string, string> {
  const [names, setNames] = useState<ReadonlyMap<string, string>>(new Map());
  useEffect(() => {
    let live = true;
    void listThreads(bridge).then((answer) => live && answer.ok && setNames(new Map(answer.threads.map((x) => [x.id, x.title]))));
    return () => {
      live = false;
    };
  }, [bridge]);
  return names;
}
