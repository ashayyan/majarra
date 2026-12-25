/** Sheets, the library and folders in the mock bridge (package 4): one sample book and a few made things. */
import type { DocumentWordsView } from '../bridge';
import type { SheetOp } from '../featureRequests';
import type { SheetSorted } from '../sheets/api';
import { areaName } from '../sheets/cells';
import type { SheetLine } from '../sheets/lines';
import { answer, fields, refuse, stamp, type MockPackage } from './packages';
import { apply, kept, listOf, movesOf, numberCell as number, recount, widthOf, type MockCell, type MockFilter, type MockSheet } from './sheetBook';

const BOOK = '5ee70000-0000-4000-8000-000000000001';
const WORK = 'work';
const THREAD = '3f1c2a8e-6b1d-4c1e-9f3a-1a2b3c4d5e01';
const BOT = '7b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a01';
const BOARD = 'b0a2d000-0000-4000-8000-000000000001';

const text = (t: string): MockCell => ({ t, k: 's' });
const head = (t: string): MockCell => ({ ...text(t), b: true });
const ROWS: MockCell[][] = [
  [head('Item'), head('Planned'), head('Spent')],
  [text('Rent'), number(4000), number(4000)],
  [text('Boxes'), number(600), number(745)],
  [text('Ads'), number(1500), { ...number(1320), m: 'bot' }],
  [head('Total'), { ...number(6100), f: 'SUM(B2:B4)' }, { ...number(6065), f: 'SUM(C2:C4)' }],
];
export const SAMPLE_BOOK = {
  token: BOOK,
  name: 'Budget.xlsx',
  kind: 'xlsx',
  rev: 3,
  tabs: [
    { name: 'December', rows: ROWS.length, cols: 3, frozenRows: 1, frozenCols: 0, widths: { '1': 180 }, hiddenRows: 0, merges: [], lock: null },
    { name: 'Notes', rows: 0, cols: 0, frozenRows: 0, frozenCols: 0, widths: {}, hiddenRows: 0, merges: [], lock: null },
  ],
  dirty: false,
  savesAs: false,
  readOnly: false,
  draftKept: false,
  undo: false,
  redo: false,
  moves: [],
  clashes: [],
  notes: [],
};

const item = (n: number, kind: string, title: string, name: string, over: Record<string, unknown> = {}) => ({
  id: `11b20000-0000-4000-8000-00000000000${String(n)}`,
  kind,
  title,
  name,
  source: 'file',
  botId: BOT,
  threadId: THREAD,
  bytes: 18_000 * n,
  at: `2026-12-2${String(4 - n)}T10:00:00.000Z`,
  kept: false,
  missing: false,
  words: false,
  ...over,
});
export const SAMPLE_LIBRARY = [
  item(1, 'sheet', 'Budget', 'Budget.xlsx'),
  item(2, 'document', 'Launch plan', 'Launch plan.docx', { words: true, kept: true }),
  item(3, 'board', 'Shop at a glance', 'Shop at a glance', { source: 'board', boardId: BOARD, bytes: null }),
  item(4, 'image', 'Shop front', 'shop-front.png', { missing: true }),
];
/** The words of the sample document. */
const PLAN: DocumentWordsView = {
  title: 'Launch plan',
  blocks: [
    { kind: 'heading', text: 'The week before', level: 1 },
    { kind: 'paragraph', text: 'The shop opens on Saturday at nine. Everything below is done by Thursday.' },
    { kind: 'bullets', items: ['Print the posters', 'Send the invitation', 'Try the till'] },
    { kind: 'table', header: ['What', 'Who', 'By'], rows: [['Posters', 'Researcher', 'Monday'], ['Invitation', 'Writer', 'Wednesday']] },
    { kind: 'image', path: 'pictures/shop-front.png', alt: 'The front of the shop with its new sign' },
  ],
};
/** What any CSV in the sample folders holds. */
const TABLE: MockCell[][] = [
  [text('city'), text('people')],
  [text('Riyadh'), text('7700000')],
  [text('Jeddah'), text('3700000')],
];
const ROOTS = [{ id: WORK, name: 'Workspace', removable: false }, { id: `chat:${THREAD}`, name: 'This chat', removable: false }];
const ENTRIES = [
  { name: 'site', folder: true, bytes: null, at: '2026-12-22T10:00:00.000Z', opens: true },
  { name: 'Budget.xlsx', folder: false, bytes: 18_000, at: '2026-12-23T10:00:00.000Z', opens: true },
  { name: 'backup.zip', folder: false, bytes: 2_400_000, at: '2026-12-20T10:00:00.000Z', opens: false },
];

/** An edit, with the sheets as they were on its other side. */
interface Edit {
  sheets: MockSheet[];
  ops: SheetOp[];
}
interface Book {
  token: string;
  name: string;
  /** False: only in the window, so Save asks where to put it. */
  placed: boolean;
  rev: number;
  dirty: boolean;
  sheets: MockSheet[];
  undo: Edit[];
  redo: Edit[];
  moves: { rev: number; sheet: string; own: boolean; lines: SheetLine[] | null }[];
  views: Map<string, { sheet: string; filters: MockFilter[]; rows: number[] }>;
}

const madeBook = (token: string, name: string, sheets: MockSheet[], rev = 0): Book => ({ token, name, placed: true, rev, dirty: false, sheets, undo: [], redo: [], moves: [], views: new Map() });
const sampleBook = (token: string): Book =>
  madeBook(
    token,
    SAMPLE_BOOK.name,
    [
      { name: 'December', rows: structuredClone(ROWS), widths: { '1': 180 }, frozenRows: 1 },
      { name: 'Notes', rows: [], widths: {}, frozenRows: 0 },
    ],
    SAMPLE_BOOK.rev,
  );
const emptyBook = (name: string): Book => madeBook(crypto.randomUUID(), name, [{ name: 'Sheet1', rows: [], widths: {}, frozenRows: 0 }]);
const tableBook = (name: string): Book => madeBook(crypto.randomUUID(), name, [{ name: name.replace(/\.[a-z]+$/, ''), rows: structuredClone(TABLE), widths: {}, frozenRows: 0 }]);
const viewOf = (b: Book) => ({
  ...SAMPLE_BOOK,
  token: b.token,
  name: b.name,
  kind: b.name.split('.').at(-1),
  savesAs: !b.placed,
  notes: b.name.endsWith('.csv') ? ['csv_no_formulas'] : [],
  rev: b.rev,
  dirty: b.dirty,
  undo: b.undo.length > 0,
  redo: b.redo.length > 0,
  moves: b.moves.slice(-20),
  tabs: b.sheets.map((s) => ({ name: s.name, rows: s.rows.length, cols: widthOf(s), frozenRows: s.frozenRows, frozenCols: 0, widths: s.widths, hiddenRows: 0, merges: [], lock: null })),
});

export const createSheetsMock: MockPackage = ({ push, documents }) => {
  const books = new Map([[BOOK, sampleBook(BOOK)]]);
  let library = structuredClone(SAMPLE_LIBRARY);
  let plan = structuredClone(PLAN);
  let roots = ROOTS;
  const folders = new Map([[WORK, structuredClone(ENTRIES)]]);
  const bad = (problem: string) => answer({ ok: false, problem });
  /** A new version of a book, told to whoever shows it. */
  const changed = (b: Book, touched: number, { dirty = true, moved = new Map<string, SheetLine[] | null>(), by = null as string | null, sorted = [] as SheetSorted[] } = {}) => {
    b.rev += 1;
    b.dirty = dirty;
    b.moves.push(...[...moved].map(([sheet, lines]) => ({ rev: b.rev, sheet, own: by === null, lines })));
    for (const s of b.sheets) recount(s);
    // A filtered list keeps its rows while cells change, until rows move or it is filtered again.
    for (const v of b.views.values()) {
      const sheet = b.sheets.find((s) => s.name === v.sheet);
      if (moved.size > 0) v.rows = sheet ? kept(sheet, v.filters) : [];
    }
    push('files.changed', { kind: 'book', token: b.token, book: structuredClone(viewOf(b)), by, batch: null, touched });
    return answer({ ok: true, book: viewOf(b), touched, ...(sorted.length > 0 && { sorted }) });
  };
  const opened = (b: Book) => {
    books.set(b.token, b);
    return answer({ ok: true, file: { token: b.token, name: b.name, format: 'sheet', bytes: 18_000, text: '', canSave: true, savesAs: !b.placed, book: viewOf(b) } });
  };
  const addToLibrary = (kind: string, name: string) => {
    const made = { ...item(9, kind, name.replace(/\.[a-z]+$/, ''), name), id: crypto.randomUUID(), at: stamp(), bytes: 4_000 };
    library = [made, ...library];
    push('files.changed', { kind: 'library' });
    return made.id;
  };

  /** The bots' workspace, what the person added, and one chat's own folder. */
  const rootsOf = (threadId: unknown) => answer({ roots: roots.filter((r) => !r.id.startsWith('chat:') || r.id === `chat:${String(threadId)}`) });

  /** What a call on an open book answers. */
  const onBook = (channel: string, p: Record<string, unknown>) => {
    const book = books.get(String(p.token));
    if (channel === 'sheets.close') {
      return answer({ closed: true });
    }
    const sheet = book?.sheets.find((s) => s.name === p.sheet);
    switch (channel) {
      case 'sheets.rows': {
        if (!book || !sheet) return refuse('NOT_FOUND');
        const [from, count, col, cols] = [p.from, p.count, p.col, p.cols].map(Number) as [number, number, number, number];
        const all = book.views.get(String(p.view))?.rows ?? sheet.rows.map((_, i) => i + 1);
        const page = all.slice(from - 1, from - 1 + count).map((n) => ({ n, cells: Array.from({ length: cols }, (_, c) => sheet.rows[n - 1]?.[col - 1 + c] ?? null) }));
        return answer({ rev: book.rev, total: all.length, rows: page });
      }
      case 'sheets.view': {
        if (!book || !sheet) return refuse('NOT_FOUND');
        const filters = p.filters as MockFilter[];
        if (filters.length === 0) return answer({ view: null, total: sheet.rows.length });
        const view = crypto.randomUUID();
        const rows = kept(sheet, filters);
        book.views.clear();
        book.views.set(view, { sheet: sheet.name, filters, rows });
        return answer({ view, total: rows.length });
      }
      case 'sheets.values': {
        if (!sheet) return refuse('NOT_FOUND');
        const find = typeof p.find === 'string' ? p.find.toLowerCase() : '';
        const counts = new Map<string, number>();
        for (const row of sheet.rows.slice(Math.max(1, sheet.frozenRows))) {
          const t = row[Number(p.col) - 1]?.t ?? '';
          if (t.toLowerCase().includes(find)) counts.set(t, (counts.get(t) ?? 0) + 1);
        }
        return answer({ values: [...counts].map(([t, count]) => ({ t, count })), more: false });
      }
      case 'sheets.find': {
        if (!book || !sheet) return refuse('NOT_FOUND');
        const list = book.views.get(String(p.view))?.rows ?? sheet.rows.map((_, i) => i + 1);
        const hits = list.flatMap((n, i) => (sheet.rows[n - 1] ?? []).flatMap((c, col) => (c?.t.toLowerCase().includes(String(p.find).toLowerCase()) ? [{ row: i + 1, col: col + 1 }] : [])));
        const far = (hit: { row: number; col: number }) => hit.row - Number(p.row) || hit.col - Number(p.col);
        const at = p.way === 'back' ? hits.findLastIndex((h) => far(h) < 0) : hits.findIndex((h) => (p.way === 'here' ? far(h) >= 0 : far(h) > 0));
        const nth = at >= 0 ? at : p.way === 'back' ? hits.length - 1 : 0;
        const hit = hits[nth];
        return answer({ total: hits.length, hit: hit ? { ...hit, nth: nth + 1 } : null });
      }
    }
    if (!book) return bad('gone');
    if (channel === 'sheets.save') {
      book.placed = true;
      return answer({ ok: true, book: changed(book, 0, { dirty: false }) && viewOf(book) });
    }
    const same = answer({ ok: true, book: viewOf(book), touched: 0 });
    if (channel === 'sheets.resolve') {
      const [first] = book.undo;
      // No other version to choose from here: only the edits that are not saved can go.
      if (!first || (p.action !== 'discard' && p.action !== 'original')) return same;
      book.sheets = first.sheets;
      book.undo = [];
      book.redo = [];
      return changed(book, 1, { dirty: false });
    }
    if (channel === 'sheets.undo') {
      const [from, to] = p.redo === true ? [book.redo, book.undo] : [book.undo, book.redo];
      const was = from.pop();
      if (!was) return same;
      to.push({ sheets: book.sheets, ops: was.ops });
      book.sheets = was.sheets;
      return changed(book, 1, { dirty: book.undo.length > 0, moved: movesOf(was.ops, p.redo !== true) });
    }
    // What was made on cells that have moved since would land on others.
    if (Number(p.base) < (book.moves.at(-1)?.rev ?? 0)) return bad('changed');
    const ops = p.ops as SheetOp[];
    const next = structuredClone(book.sheets);
    let touched = 0;
    const sorted: SheetSorted[] = [];
    for (const op of ops) {
      const list = op.op === 'sort' ? listOf(next.find((s) => s.name === op.sheet) ?? (next[0] as MockSheet), op) : null;
      if (list?.part) sorted.push({ range: areaName({ top: list.from + 1, left: list.left + 1, bottom: list.last + 1, right: list.right + 1 }), beside: list.beside });
      const did = apply(next, op);
      if (did === null) return bad('bad_op');
      touched += did;
    }
    const by = typeof p.by === 'string' ? p.by : null;
    if (by === null) book.undo.push({ sheets: book.sheets, ops });
    book.redo = [];
    book.sheets = next;
    return changed(book, touched, { moved: movesOf(ops), by, sorted });
  };

  return (channel, payload) => {
    const p = fields(payload);
    switch (channel) {
      case 'sheets.create': {
        const name = `${String(p.name).trim()}.xlsx`;
        const book = emptyBook(name);
        book.placed = typeof p.threadId === 'string';
        books.set(book.token, book);
        if (book.placed) addToLibrary('sheet', name);
        return answer({ book: viewOf(book) });
      }
      case 'sheets.export':
        return answer({ ok: true, libraryId: addToLibrary('sheet', `${String(p.name).trim()}.${String(p.as)}`) });
      case 'sheets.rows':
      case 'sheets.edit':
      case 'sheets.undo':
      case 'sheets.view':
      case 'sheets.values':
      case 'sheets.find':
      case 'sheets.save':
      case 'sheets.resolve':
      case 'sheets.close':
        return onBook(channel, p);
      case 'fileView.open': {
        const name = p.libraryId !== undefined ? library.find((i) => i.id === p.libraryId)?.name : typeof p.path === 'string' ? p.path.split('/').at(-1) : undefined;
        if (p.libraryId !== undefined && name === undefined) return bad('gone');
        // A sheet opens as a book, the same one each time; any other file as the main mock has it.
        if (name === undefined || !/\.(?:xlsx|xlsm|csv|tsv)$/.test(name)) return undefined;
        return opened([...books.values()].find((b) => b.placed && b.name === name) ?? (/v$/.test(name) ? tableBook(name) : emptyBook(name)));
      }
      case 'library.list': {
        const find = typeof p.find === 'string' ? p.find.toLowerCase() : '';
        const delivered = documents().map((d) => ({ ...item(0, d.format === 'pptx' ? 'deck' : d.format === 'pdf' ? 'pdf' : 'document', d.title, d.name, { words: true, kept: d.kept }), id: d.id, at: d.at }));
        const all = [...library, ...delivered].sort((a, b) => b.at.localeCompare(a.at));
        const items = all.filter((i) => (p.kind === undefined || i.kind === p.kind) && (p.botId === undefined || i.botId === p.botId) && (p.before === undefined || i.at < String(p.before)) && `${i.title} ${i.name}`.toLowerCase().includes(find));
        return answer({ items: items.slice(0, 50), more: items.length > 50 });
      }
      case 'library.act': {
        const made = library.find((i) => i.id === p.id);
        if (!made) return refuse('NOT_FOUND');
        if (p.action === 'keep') made.kept = true;
        if (p.action === 'trash' || p.action === 'forget') library = library.filter((i) => i !== made);
        if (p.action !== 'reveal') push('files.changed', { kind: 'library' });
        return answer({ done: true });
      }
      case 'folder.roots':
        return rootsOf(p.threadId);
      case 'folder.add': {
        const id = crypto.randomUUID();
        roots = [...roots, { id, name: 'Shop papers', removable: true }];
        folders.set(id, [{ name: 'Invoices.csv', folder: false, bytes: 3_200, at: '2026-12-22T10:00:00.000Z', opens: true }]);
        return rootsOf(null);
      }
      case 'folder.remove':
        roots = roots.filter((r) => !r.removable || r.id !== p.id);
        return rootsOf(null);
      case 'folder.list':
        if (!roots.some((r) => r.id === p.root)) return bad('gone');
        return answer({ ok: true, entries: p.path === '' ? (folders.get(String(p.root)) ?? []) : [], more: false });
      case 'folder.act': {
        const list = folders.get(String(p.root)) ?? [];
        const entry = list.find((e) => e.name === p.path);
        if (!entry) return bad('gone');
        if (p.action === 'trash') list.splice(list.indexOf(entry), 1);
        if (p.action === 'rename') {
          const name = String(p.name).trim();
          if (/[\\/:*?"<>|]/.test(name)) return bad('bad_name');
          if (list.some((e) => e !== entry && e.name.toLowerCase() === name.toLowerCase())) return bad('taken');
          entry.name = name;
        }
        return answer({ ok: true });
      }
      case 'documents.get':
      case 'documents.keep':
      case 'documents.discard': {
        const made = library.find((i) => i.id === p.id && i.words);
        // The documents a test put in are the main mock's.
        if (!made) return undefined;
        if (channel === 'documents.discard') {
          library = library.filter((i) => i !== made);
          return answer({ discarded: true });
        }
        if (channel === 'documents.keep') {
          plan = p.words as DocumentWordsView;
          made.kept = true;
        }
        const document = { id: made.id, name: made.name, format: 'docx', title: plan.title, at: made.at, kept: made.kept };
        return answer(channel === 'documents.get' ? { document, words: plan } : { document });
      }
      case 'documents.preview':
        return answer({ url: `app://majarra/frames/${crypto.randomUUID()}.pdf` });
      default:
        return undefined;
    }
  };
};
