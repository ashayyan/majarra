import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { listBots, type BotSummary, type MajarraBridge } from '../bridge';
import type { FileViewRequest } from '../fileview/api';
import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { PlanetDot } from '../planets/PlanetDot';
import { useHue } from '../planets/useHue';
import { LoadError } from '../states/Blocks';
import { CloseButton } from '../states/CloseButton';
import { RowMenu, type RowMenuItem } from '../states/RowMenu';
import { SuhailNote } from '../states/SuhailNote';
import { filterSheet, type SheetBook, type SheetClash, type SheetFilter, type SheetNote, type SheetOp, type SheetRefused } from './api';
import { readArea } from './cells';
import { ClashBar } from './ClashBar';
import type { Point } from './Floating';
import { FilterMenu } from './FilterMenu';
import { FindBar } from './FindBar';
import { findMarked } from './findMarked';
import { FormulaBar } from './FormulaBar';
import { doubtCopy } from './lastCopy';
import { cellOnly } from './selection';
import { SheetGrid } from './SheetGrid';
import { SheetTabs } from './SheetTabs';
import { useBook, type OpenBook } from './useBook';
import { useSheetGrid, type Lost } from './useSheetGrid';
import { useSum } from './useSum';
import { counted, lockWords, problemWords, sortedWords, whyWords } from './words';

const KIND_KEYS: Readonly<Record<SheetBook['kind'], MessageKey>> = { xlsx: 'sheetKindXlsx', xlsm: 'sheetKindXlsm', csv: 'fileViewFormatCsv', tsv: 'fileViewFormatTsv' };
const NOTE_KEYS: Readonly<Record<SheetNote, MessageKey>> = {
  macros_kept: 'sheetNoteMacros',
  functions_kept: 'sheetNoteFunctions',
  external_links: 'sheetNoteLinks',
  csv_no_formulas: 'sheetNoteCsv',
  encoding_1252: 'sheetNoteEncoding',
};
const amount = (n: number) => n.toLocaleString('en', { maximumFractionDigits: 4 });

const without = <T,>(all: Readonly<Record<string, T>>, name: string): Readonly<Record<string, T>> => Object.fromEntries(Object.entries(all).filter(([key]) => key !== name));

/** A filter of one sheet: what it asks and the list it left. */
interface Filtered {
  list: readonly SheetFilter[];
  id: string;
  total: number;
}
/** Something to say with what can be done about it. */
interface Said {
  text: string;
  undo?: boolean;
}

interface SheetViewProps {
  bridge: MajarraBridge;
  /** As it was opened; it is kept up to date in here. */
  book: SheetBook;
  /** What opened it, for the folder it is in. */
  request: FileViewRequest;
  titleId: string;
  /** Every new state of it. */
  onBook: (book: SheetBook) => void;
  onClose: () => void;
  onFullView?: ((book: SheetBook) => void) | undefined;
  /** A question about closing it, over the sheet. */
  question: ReactNode;
}

/** A spreadsheet, open: its name and what can be done with the file, where you are, the cells, and its sheets. */
export function SheetView({ bridge, book: opened, request, titleId, onBook, onClose, onFullView, question }: SheetViewProps) {
  const t = useT();
  const panelId = useId();
  const root = useRef<HTMLDivElement>(null);
  const open = useBook(bridge, opened);
  const { book, botEdit, saving } = open;
  const [wanted, setWanted] = useState(book.tabs[0]?.name ?? '');
  const tab = book.tabs.find((x) => x.name === wanted) ?? book.tabs[0];
  const [filters, setFilters] = useState<Readonly<Record<string, Filtered>>>({});
  const [heads, setHeads] = useState<Readonly<Record<string, number>>>({});
  const [filterAt, setFilterAt] = useState<{ col: number; at: Point } | null>(null);
  /** A save, or a choice about the file, that did not happen. */
  const [refused, setRefused] = useState<SheetRefused | null>(null);
  const [asking, setAsking] = useState<'original' | 'discard' | null>(null);
  const [why, setWhy] = useState<string | null>(null);
  const [said, setSaid] = useState<Said | null>(null);
  /** What the person typed and main would not have. It stays until they have seen to it. */
  const [lost, setLost] = useState<Lost | null>(null);
  const [finding, setFinding] = useState(false);
  const [noted, setNoted] = useState(false);

  useEffect(() => onBook(book), [book, onBook]);

  // Edits of last time are offered first: until the person says, the sheet is only to look at.
  const offered = book.draftKept && !book.dirty;
  const plain = book.kind === 'csv' || book.kind === 'tsv';
  const filtered = tab ? filters[tab.name] : undefined;
  if (!tab) throw new Error('A book has at least one sheet.');

  const grid = useSheetGrid({
    bridge,
    book,
    tab,
    view: filtered ?? null,
    heads: heads[tab.name] ?? null,
    readOnly: offered,
    onChange: async (ops) => {
      const answer = await open.edit(ops);
      // What was said is about the change before this one, and so is its Undo.
      if (answer.ok) setSaid(answer.sorted ? { text: sortedWords(t, answer.sorted), undo: true } : null);
      return answer;
    },
    onProblem: (text) => {
      setWhy(text);
      if (text !== null) setSaid(null);
    },
    onLost: setLost,
  });
  const sum = useSum(grid, book.rev);

  const toGrid = () => root.current?.querySelector<HTMLElement>('.sg')?.focus({ preventScroll: true });
  // The sheet takes the focus when it opens, unless the person is typing somewhere.
  useEffect(() => {
    if (!document.activeElement?.matches('input, textarea, [contenteditable="true"]')) toGrid();
  }, []);

  // ---------- The file ----------

  const settle = async (work: Promise<Awaited<ReturnType<OpenBook['save']>>>, done?: string) => {
    setAsking(null);
    setSaid(null);
    const answer = await work;
    setRefused(answer.ok || answer.problem === 'canceled' ? null : answer);
    if (answer.ok && done !== undefined) setSaid({ text: done });
    return answer.ok;
  };
  const copies = book.savesAs || book.readOnly;
  const save = (as = copies) => {
    grid.commit('stay');
    void settle(open.save(as));
  };
  const undo = (redo = false) => {
    if (!(redo ? book.redo : book.undo)) return;
    setSaid(null);
    void open.undo(redo ? { redo: true } : {}).then((answer) => setWhy(answer.ok ? null : problemWords(t, answer)));
  };

  const copyLost = async (words: string) => {
    const copied = await (bridge.copyText?.(words) ?? navigator.clipboard.writeText(words).then(() => true)).catch(() => false);
    if (!copied) return setWhy(t('sheetCopyMineFailed'));
    doubtCopy();
    setLost(null);
    toGrid();
  };

  // ---------- The rows that show ----------

  const filter = async (col: number, next: SheetFilter | null) => {
    const list = [...(filtered?.list ?? []).filter((f) => f.col !== col), ...(next ? [next] : [])];
    const answer = await filterSheet(bridge, book.token, tab.name, list);
    if (!answer.ok) return setWhy(problemWords(t, answer));
    const { view, total } = answer;
    setFilters((was) => (view === null ? without(was, tab.name) : { ...was, [tab.name]: { list, id: view, total } }));
    toGrid();
  };
  const showAll = () => {
    setFilters((was) => without(was, tab.name));
    void filterSheet(bridge, book.token, tab.name, []);
    toGrid();
  };

  const show = (sheet: string, at: string) => {
    const place = readArea(at);
    if (!place) return;
    if (filters[sheet]) setFilters((was) => without(was, sheet));
    setWanted(sheet);
    setJump({ sheet, row: place.top, col: place.left });
  };
  // Chosen once the sheet it is in is the one on screen.
  const [jump, setJump] = useState<{ sheet: string; row: number; col: number } | null>(null);
  if (jump && jump.sheet === tab.name && !filtered) {
    setJump(null);
    grid.select(cellOnly({ row: jump.row, col: jump.col }));
  }

  // ---------- The sheets ----------

  const changeBook = async (op: SheetOp) => {
    const answer = await open.edit([op]);
    setWhy(answer.ok ? null : problemWords(t, answer));
    return answer.ok;
  };
  const deleteSheet = async (name: string) => {
    if (!(await changeBook({ op: 'deleteSheet', sheet: name }))) return;
    setSaid({ text: fillTemplate(t('sheetDeleted'), { name }), undo: true });
    toGrid();
  };

  // ---------- A bot at work in it ----------

  const bot = useBot(bridge, botEdit?.by ?? null);
  const hue = useHue(bot?.avatar ?? null);
  const showBotEdit = async () => {
    const found = await findMarked(bridge, book, { sheet: tab.name, ...grid.selection.at });
    if (found) show(found.sheet, found.at);
  };
  const undoBotEdit = async () => {
    for (const botBatch of [...(botEdit?.batches ?? [])].reverse()) {
      const answer = await open.undo({ botBatch });
      if (!answer.ok) return setWhy(problemWords(t, answer));
    }
    open.forgetBotEdit();
  };

  // ---------- Keys ----------

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.nativeEvent.isComposing) return;
    const key = e.key.toLowerCase();
    const inField = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
    if (key === 's') {
      e.preventDefault();
      if (book.dirty || grid.editing) save();
    } else if (key === 'f' && !e.shiftKey) {
      e.preventDefault();
      const field = root.current?.querySelector<HTMLInputElement>('.sv-find input');
      field?.focus();
      field?.select();
      setFinding(true);
    } else if ((key === 'z' || key === 'y') && !inField) {
      e.preventDefault();
      undo(key === 'y' || e.shiftKey);
    }
  };

  const wrong = grid.editing || sum !== null ? null : whyWords(t, grid.cell(grid.selection.at));
  const state = saving ? 'sheetSaving' : book.savesAs ? 'sheetNoFile' : book.dirty ? 'sheetUnsaved' : 'sheetSaved';
  const reveal = 'libraryId' in request ? () => bridge.invoke('library.act', { id: request.libraryId, action: 'reveal' }) : 'root' in request ? () => bridge.invoke('folder.act', { root: request.root, path: request.path, action: 'reveal' }) : null;
  const items: RowMenuItem[] = [
    { id: 'find', icon: 'search', label: t('sheetFind'), run: () => setFinding(true) },
    { id: 'copy', icon: 'copy', label: t('fileViewSaveAs'), run: () => void save(true) },
    ...(book.savesAs ? [] : [{ id: 'original', icon: 'undo' as const, label: t('sheetOriginal'), run: () => setAsking('original') }]),
    ...(reveal ? [{ id: 'reveal', icon: 'folder' as const, label: t('sheetReveal'), run: () => void reveal().catch(() => undefined) }] : []),
    ...(grid.filtered ? [] : [{ id: 'heads', icon: 'table' as const, label: t(grid.heads > 0 ? 'sheetHeadsOff' : 'sheetHeadsOn'), run: () => setHeads({ ...heads, [tab.name]: grid.heads > 0 ? 0 : Math.max(1, tab.frozenRows) }) }]),
  ];
  const notes = [...book.notes.map((n) => t(NOTE_KEYS[n])), ...(tab.hiddenRows > 0 ? [counted(t, 'sheetHiddenRow', 'sheetHiddenRows', tab.hiddenRows)] : []), ...(tab.lock ? [lockWords(t, tab.lock)] : [])];

  return (
    <div ref={root} className="sv" onKeyDown={onKeyDown}>
      <header className="sv-head">
        <LineIcon name="table" className="fv-icon" />
        <div className="fv-head-text">
          <h2 id={titleId} className="fv-title" dir="auto">
            {book.name}
          </h2>
          <p className="fv-meta" role="status">
            {`${t(KIND_KEYS[book.kind])}, ${t(state)}`}
          </p>
        </div>
        <div className="sv-actions">
          <button type="button" className="btn btn-icon" aria-label={t('sheetUndo')} title={t('sheetUndo')} aria-disabled={!book.undo} aria-keyshortcuts="Control+Z" onClick={() => undo()}>
            <LineIcon name="undo" />
          </button>
          <button type="button" className="btn btn-icon" aria-label={t('sheetRedo')} title={t('sheetRedo')} aria-disabled={!book.redo} aria-keyshortcuts="Control+Y" onClick={() => undo(true)}>
            <LineIcon name="redo" />
          </button>
          <button type="button" className={question || asking || offered ? 'btn btn-small' : 'btn btn-primary btn-small'} aria-keyshortcuts="Control+S" disabled={saving || offered || (!book.dirty && !book.savesAs)} onClick={() => save()}>
            {t(book.savesAs ? 'sheetSaveTo' : copies ? 'fileViewSaveAs' : 'fileViewSave')}
          </button>
          {onFullView && (
            <button type="button" className="btn btn-icon" aria-label={t('sheetFullView')} title={t('sheetFullView')} onClick={() => onFullView(book)}>
              <LineIcon name="external" />
            </button>
          )}
          <RowMenu label={fillTemplate(t('sheetMore'), { name: book.name })} items={items} />
          <CloseButton onClose={onClose} />
        </div>
      </header>

      {question}
      {offered && (
        <Bar text={t('sheetDraft')}>
          <button type="button" className="btn btn-primary btn-small" onClick={() => void settle(open.resolve('mine'), t('sheetDraftBack')).then(toGrid)}>
            {t('sheetDraftUse')}
          </button>
          <button type="button" className="btn btn-quiet btn-small" onClick={() => void settle(open.resolve('discard')).then(toGrid)}>
            {t('sheetDraftDrop')}
          </button>
        </Bar>
      )}
      {asking && (
        <Bar text={t(asking === 'original' ? 'sheetOriginalAsk' : 'sheetDiscardAsk')} role="alertdialog">
          <button type="button" className="btn btn-bad-fill btn-small" onClick={() => void settle(open.resolve(asking), t(asking === 'original' ? 'sheetOriginalDone' : 'sheetDiscardDone')).then(toGrid)}>
            {t(asking === 'original' ? 'sheetOriginal' : 'sheetDiscard')}
          </button>
          <button type="button" className="btn btn-quiet btn-small" autoFocus onClick={() => setAsking(null)}>
            {t('fileViewKeepEditing')}
          </button>
        </Bar>
      )}
      {refused && !asking && (
        <Bar text={problemWords(t, refused)} role="alert">
          {(refused.problem === 'open_elsewhere' || refused.problem === 'busy' || refused.problem === 'changed') && (
            <button type="button" className="btn btn-small" onClick={() => save(false)}>
              {t('sheetSaveAgain')}
            </button>
          )}
          <button type="button" className="btn btn-small" onClick={() => save(true)}>
            {t('fileViewSaveAs')}
          </button>
          {refused.problem === 'changed' && (
            <button type="button" className="btn btn-quiet btn-small" onClick={() => setAsking('discard')}>
              {t('sheetDiscard')}
            </button>
          )}
          <Dismiss onClick={() => setRefused(null)} />
        </Bar>
      )}
      {book.clashes.length > 0 && (
        <ClashBar
          clashes={book.clashes}
          busy={saving}
          onShow={(clash: SheetClash) => show(clash.sheet, clash.at)}
          onResolve={(side, clash) => void settle(open.resolve(side, clash ? [{ sheet: clash.sheet, at: clash.at }] : undefined))}
        />
      )}
      {botEdit && (
        <Bar
          text={fillTemplate(counted(t, 'sheetBotCell', 'sheetBotCells', botEdit.touched), { bot: bot?.name ?? t('sheetSomeBot') })}
          mark={
            <span ref={hue}>
              <PlanetDot color={bot?.avatar ?? null} />
            </span>
          }
        >
          <button type="button" className="btn btn-small" onClick={() => void showBotEdit()}>
            {t('sheetShow')}
          </button>
          {botEdit.batches.length > 0 && (
            <button type="button" className="btn btn-quiet btn-small" onClick={() => void undoBotEdit()}>
              {t('sheetUndoOne')}
            </button>
          )}
          <Dismiss onClick={open.forgetBotEdit} />
        </Bar>
      )}
      {grid.editing?.lost && <Bar text={t('sheetEditMoved')} role="alert" />}
      {lost && (
        <Bar text={lost.why} role="alert" words={lost.words}>
          <button type="button" className="btn btn-small" onClick={() => void copyLost(lost.words)}>
            {t('sheetCopyMine')}
          </button>
          <Dismiss onClick={() => setLost(null)} />
        </Bar>
      )}
      {(why ?? said) !== null && (
        <Bar text={why ?? said?.text ?? ''}>
          {why === null && said?.undo && (
            <button type="button" className="btn btn-small" onClick={() => undo()}>
              {t('sheetUndoOne')}
            </button>
          )}
          <Dismiss
            onClick={() => {
              setWhy(null);
              setSaid(null);
            }}
          />
        </Bar>
      )}
      {filtered && (
        <Bar text={fillTemplate(t('sheetShowing'), { n: Math.max(0, grid.reach.usedRows - grid.heads).toLocaleString('en'), count: Math.max(0, tab.rows - grid.heads).toLocaleString('en') })}>
          <button type="button" className="btn btn-small" onClick={showAll}>
            {t('sheetShowAll')}
          </button>
        </Bar>
      )}

      {finding && (
        <FindBar
          bridge={bridge}
          grid={grid}
          view={filtered?.id ?? null}
          rev={book.rev}
          onProblem={(answer) => setWhy(problemWords(t, answer))}
          onClose={() => {
            setFinding(false);
            toGrid();
          }}
        />
      )}

      <div className="sv-sheet">
        <FormulaBar grid={grid} plain={plain} why={wrong === null ? undefined : `${panelId}-why`} onGone={toGrid} />
        <div id={panelId} role="tabpanel" aria-label={tab.name} className="sv-panel">
          <SheetGrid key={tab.name} grid={grid} label={fillTemplate(t('sheetGridLabel'), { sheet: tab.name, name: book.name })} filters={new Set(filtered?.list.map((f) => f.col))} onFilter={(col, at) => setFilterAt({ col, at })} />
          {grid.store.problem !== null && (
            <div className="sv-lost">
              {grid.store.problem === 'gone' ? (
                <SuhailNote>
                  <p className="suhail-note-text">{problemWords(t, { problem: 'gone' })}</p>
                </SuhailNote>
              ) : (
                <LoadError onRetry={() => grid.store.retry()}>{problemWords(t, { problem: grid.store.problem })}</LoadError>
              )}
            </div>
          )}
        </div>
        <SheetTabs
          tabs={book.tabs}
          now={tab.name}
          id={panelId}
          readOnly={plain || offered}
          onSheet={(name) => {
            grid.commit('stay');
            setWanted(name);
          }}
          onChange={changeBook}
          onDelete={(name) => void deleteSheet(name)}
        >
          {wrong !== null && (
            <p id={`${panelId}-why`} className="sv-why" dir="auto">
              {wrong}
            </p>
          )}
          {sum && sum.filled > 0 && (
            <p className="sv-sum">
              {sum.numbers > 0 && (
                <>
                  <span>{fillTemplate(t('sheetSum'), { n: amount(sum.sum) })}</span>
                  <span>{fillTemplate(t('sheetAverage'), { n: amount(sum.sum / sum.numbers) })}</span>
                </>
              )}
              <span>{fillTemplate(t('sheetCount'), { n: amount(sum.filled) })}</span>
            </p>
          )}
        </SheetTabs>
      </div>
      {notes.length > 0 && !noted && (
        <div className="sv-notes">
          <p>{notes.join(' ')}</p>
          <Dismiss onClick={() => setNoted(true)} />
        </div>
      )}
      {filterAt && (
        <FilterMenu
          bridge={bridge}
          token={book.token}
          sheet={tab.name}
          col={filterAt.col}
          name={grid.heads > 0 ? (grid.cell({ row: grid.heads, col: filterAt.col })?.t ?? null) : null}
          now={filtered?.list.find((f) => f.col === filterAt.col) ?? null}
          numbers={grid.cell({ row: grid.heads + 1, col: filterAt.col })?.k === 'n'}
          at={filterAt.at}
          onFilter={(next) => void filter(filterAt.col, next)}
          onClose={() => setFilterAt(null)}
        />
      )}
    </div>
  );
}

/** One line over the sheet: what happened, and what can be done about it. */
function Bar({ text, words, mark, role = 'status', children }: { text: string; words?: string; mark?: ReactNode; role?: 'status' | 'alert' | 'alertdialog'; children?: ReactNode }) {
  return (
    <div className="sv-bar" role={role === 'alertdialog' ? role : undefined} aria-label={role === 'alertdialog' ? text : undefined}>
      {mark}
      <p className="sv-bar-text" role={role === 'alertdialog' ? undefined : role} dir="auto">
        {text}
        {words !== undefined && <bdi className="sv-bar-words">{words}</bdi>}
      </p>
      {children && <div className="sv-bar-actions">{children}</div>}
    </div>
  );
}

function Dismiss({ onClick }: { onClick: () => void }) {
  const t = useT();
  return (
    <button type="button" className="btn btn-icon sv-dismiss" aria-label={t('sheetDismiss')} title={t('sheetDismiss')} onClick={onClick}>
      <LineIcon name="close" size={14} />
    </button>
  );
}

/** The bot with this id, for its name and its planet. */
function useBot(bridge: MajarraBridge, id: string | null): BotSummary | null {
  const [bots, setBots] = useState<readonly BotSummary[]>([]);
  const known = bots.find((b) => b.id === id) ?? null;
  const missing = id !== null && known === null;
  useEffect(() => {
    if (!missing) return;
    let live = true;
    void listBots(bridge).then((answer) => live && answer.ok && setBots(answer.bots));
    return () => {
      live = false;
    };
  }, [bridge, missing, id]);
  return known;
}
