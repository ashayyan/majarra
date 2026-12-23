/** Boards in the mock bridge (package 3): one sample board with a tile of each kind to draw. */
import { answer, fields, notReady, type MockPackage } from './packages';

const BOARD = 'b0a2d000-0000-4000-8000-000000000001';
const THREAD = '3f1c2a8e-6b1d-4c1e-9f3a-1a2b3c4d5e01';
const BOT = '7b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a01';
const AT = '2026-12-23T16:00:00.000Z';
const tile = (n: number, name: string, content: unknown, view: unknown, place: { x: number; y: number; w: number; h: number }) => ({
  id: `b0a2d000-0000-4000-8000-00000000010${String(n)}`,
  name,
  content,
  view,
  place,
  contentRev: 1,
  changedBy: 'bot',
  botId: BOT,
  threadId: THREAD,
  routineId: null,
  contentAt: AT,
  canRefresh: true,
  canPutBack: false,
});

export const SAMPLE_BOARD = {
  id: BOARD,
  name: 'Shop at a glance',
  rev: 4,
  tiles: [
    tile(1, 'This month', { kind: 'numbers', items: [{ label: 'Orders', value: '318', change: '+12%' }, { label: 'Returns', value: '9' }] }, {}, { x: 0, y: 0, w: 12, h: 3 }),
    tile(
      2,
      'Sales by month',
      { kind: 'data', columns: ['Month', 'Sales', 'Costs'], rows: [['September', 9200, 6100], ['October', 10400, 6900], ['November', 12800, 7200], ['December', 15100, 8000]] },
      { as: 'bar', x: 'Month', y: ['Sales', 'Costs'], stacked: false, filters: [], sort: null },
      { x: 0, y: 3, w: 6, h: 8 },
    ),
    tile(
      3,
      'How an order moves',
      {
        kind: 'diagram',
        direction: 'right',
        nodes: [
          { id: 'order', label: 'Order', shape: 'round' },
          { id: 'paid', label: 'Paid?', shape: 'decision' },
          { id: 'pack', label: 'Pack', shape: 'box' },
          { id: 'ask', label: 'Remind', shape: 'box' },
        ],
        links: [
          { from: 'order', to: 'paid', line: 'solid', arrow: 'end' },
          { from: 'paid', to: 'pack', label: 'Yes', line: 'solid', arrow: 'end' },
          { from: 'paid', to: 'ask', label: 'No', line: 'dashed', arrow: 'end' },
        ],
      },
      {},
      { x: 6, y: 3, w: 6, h: 8 },
    ),
    tile(4, 'To do', { kind: 'note', text: '- Order more boxes\n- Check the November returns' }, {}, { x: 0, y: 11, w: 6, h: 4 }),
  ],
  undo: 'Move Sales by month',
  redo: null,
};

export const createBoardsMock: MockPackage = () => (channel, payload) => {
  switch (channel) {
    case 'board.list':
      return answer({
        boards: [{ id: BOARD, name: SAMPLE_BOARD.name, tiles: SAMPLE_BOARD.tiles.length, updatedAt: AT, changedBy: 'bot', threadIds: [THREAD] }],
        removed: [{ id: 'b0a2d000-0000-4000-8000-000000000002', name: 'Old numbers' }],
      });
    case 'board.get':
      return answer(fields(payload).boardId === BOARD ? SAMPLE_BOARD : null);
    case 'board.create':
    case 'board.rename':
    case 'board.remove':
    case 'board.restore':
    case 'board.keep':
    case 'board.change':
    case 'board.undo':
    case 'board.redo':
    case 'board.refresh':
    case 'viz.save':
      return notReady;
    default:
      return undefined;
  }
};
