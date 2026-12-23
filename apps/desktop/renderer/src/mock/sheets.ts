/** Sheets, the library and folders in the mock bridge (package 4): one sample book and a few made things. */
import { answer, fields, notReady, type MockPackage } from './packages';

const BOOK = '5ee70000-0000-4000-8000-000000000001';
const WORK = 'work';
const THREAD = '3f1c2a8e-6b1d-4c1e-9f3a-1a2b3c4d5e01';
const BOT = '7b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a01';
const BOARD = 'b0a2d000-0000-4000-8000-000000000001';

const text = (t: string) => ({ t, k: 's' });
const head = (t: string) => ({ ...text(t), b: true });
const number = (n: number) => ({ t: n.toLocaleString('en'), k: 'n', v: String(n) });
const ROWS = [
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
const ROOTS = { roots: [{ id: WORK, name: 'Workspace', removable: false }, { id: `chat:${THREAD}`, name: 'This chat', removable: false }] };
const FOLDER = {
  ok: true,
  entries: [
    { name: 'site', folder: true, bytes: null, at: '2026-12-22T10:00:00.000Z', opens: true },
    { name: 'Budget.xlsx', folder: false, bytes: 18_000, at: '2026-12-23T10:00:00.000Z', opens: true },
    { name: 'backup.zip', folder: false, bytes: 2_400_000, at: '2026-12-20T10:00:00.000Z', opens: false },
  ],
  more: false,
};

function rows(p: Record<string, unknown>) {
  const [from, count, col, cols] = [p.from, p.count, p.col, p.cols].map(Number) as [number, number, number, number];
  const all = p.sheet === 'December' ? ROWS : [];
  const page = all.slice(from - 1, from - 1 + count).map((cells, i) => ({ n: from + i, cells: Array.from({ length: cols }, (_, c) => cells[col - 1 + c] ?? null) }));
  return { rev: SAMPLE_BOOK.rev, total: all.length, rows: page };
}

export const createSheetsMock: MockPackage = () => (channel, payload) => {
  const p = fields(payload);
  switch (channel) {
    case 'sheets.create':
      return answer({ book: SAMPLE_BOOK });
    case 'sheets.rows':
      return answer(rows(p));
    case 'sheets.close':
      return answer({ closed: true });
    case 'library.list':
      return answer({
        items: SAMPLE_LIBRARY.filter((i) => (p.kind === undefined || i.kind === p.kind) && (typeof p.find !== 'string' || i.title.toLowerCase().includes(p.find.toLowerCase()))),
        more: false,
      });
    case 'folder.roots':
      return answer(ROOTS);
    case 'folder.list':
      return answer(p.path === '' ? FOLDER : { ok: true, entries: [], more: false });
    case 'fileView.open':
      return p.libraryId !== undefined || p.root !== undefined ? notReady : undefined;
    case 'sheets.edit':
    case 'sheets.undo':
    case 'sheets.view':
    case 'sheets.values':
    case 'sheets.save':
    case 'sheets.resolve':
    case 'sheets.export':
    case 'library.act':
    case 'folder.add':
    case 'folder.remove':
    case 'folder.act':
    case 'documents.preview':
      return notReady;
    default:
      return undefined;
  }
};
