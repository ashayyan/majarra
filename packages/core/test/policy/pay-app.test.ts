import { describe, expect, it } from 'vitest';
import { PcControl, type PcApp, type PcDriver } from '../../src/pc/pc-control.js';
import { PcTools } from '../../src/pc/pc-tools.js';
import { judgeStep } from '../../src/policy/god-judge.js';
import type { StepContext } from '../../src/policy/god-verdict.js';
import { call } from './god-kit.js';
import { pc, readerOf } from './judge-places.js';

/** A click, Enter and Space in an app of this PC: the call names a point or a key, so the window is asked what stands there. */

const window = (title: string, ...lines: readonly string[]): string => [`Window "${title}", 800x600. Points are pixels from the window's top left corner.`, ...lines, ''].join('\n');
const SHOP = window(
  'Shop',
  '- title bar "Shop" [0,0 800x30]',
  '  - button "Close" [760,0 40x30]',
  '- pane [0,30 800x570]',
  '  - text "Lamp" [20,60 100x20]',
  '  - text "Total" [20,100 60x20]',
  '  - text "SAR 1,900.00" [100,100 100x20]',
  '  - edit "Name" [20,140 200x24]',
  '  - button "Pay now" [600,500 120x40]',
  '    - text "Pay now" [620,510 80x20]',
  '  - button "OK" [450,500 120x40]',
  '  - button [300,500 40x40]',
  '  - button "Remove" [200,500 80x40]',
);
const MUSIC = window(
  'Music',
  '- pane [0,0 800x600]',
  '  - edit "Search" [20,10 300x24]',
  '  - button "Play" [20,60 80x40] (focused)',
  '  - button "Delete account" [20,120 160x40]',
  '  - button "Share" [20,180 80x40]',
  '  - list item "Song one" [20,240 300x30]',
  '  - custom [400,60 300x300]',
);
const focusOn = (look: string, name: string): string => look.replace(' (focused)', '').replace(new RegExp(`^(.*"${name}" \\[[^\\]]*\\])`, 'm'), '$1 (focused)');

function ask(look: string, app: PcApp = { exe: 'shop.exe', title: 'Shop' }, over: Partial<StepContext> = {}) {
  const none = () => Promise.resolve();
  const driver: PcDriver = { foreground: () => Promise.resolve(app), passwordFocused: () => Promise.resolve(false), look: () => Promise.resolve(look), click: none, type: none, key: none };
  const control = new PcControl({ driver, allowedFor: () => [], everyApp: () => true });
  control.start('bot');
  const tools = new PcTools({ control, botOf: () => 'bot' });
  const ctx: StepContext = { place: pc('powershell'), reader: readerOf({}, {}, true), left: 0, currency: 'SAR', paymentReady: true, spot: (step, at) => tools.spot('chat', step, at), ...over };
  return async (tool: string, input: unknown) => (await judgeStep(call(`mcp__majarra__pc_control__${tool}`, input), ctx)).verdict;
}
const PAYS = { do: 'park', kind: 'payment' };

describe('a click in an app of this PC', () => {
  it.each([
    ['the pay button', 640, 512, PAYS],
    ['its edge, beside the text', 605, 505, PAYS],
    ['a button beside a total', 460, 510, PAYS],
    ['a button with no words', 310, 510, { do: 'park', kind: 'step' }],
    ['a place where nothing is named', 700, 300, { do: 'park', kind: 'step' }],
    ['a place outside of everything', 5000, 5000, { do: 'park', kind: 'step' }],
    ['a field', 40, 150, { do: 'go' }],
    ['a step that does not pay', 210, 510, { do: 'go' }],
    ['the close button of the window', 770, 10, { do: 'go' }],
  ] as const)('on %s', async (_what, x, y, verdict) => {
    expect(await ask(SHOP)('click', { x, y })).toMatchObject(verdict);
  });

  it.each([
    ['Play', 30, 70, { do: 'go' }],
    ['a song', 30, 250, { do: 'go' }],
    ['Share', 30, 190, { do: 'go', sent: true }],
    ['Delete account', 30, 130, { do: 'park', kind: 'step' }],
    ['a drawing', 500, 100, { do: 'park', kind: 'step' }],
  ] as const)('where nothing can be paid: %s', async (_what, x, y, verdict) => {
    expect(await ask(MUSIC)('click', { x, y })).toMatchObject(verdict);
  });

  it('reads Arabic words too', async () => {
    expect(await ask(window('متجر', '- زر "ادفع الآن" [10,10 90x30]'))('click', { x: 20, y: 20 })).toMatchObject(PAYS);
  });

  it('of two controls that lie over each other, the one that pays counts', async () => {
    expect(await ask(window('Shop', '- button "Buy now" [10,10 90x30]', '- button "Play" [10,10 90x30]'))('click', { x: 20, y: 20 })).toMatchObject(PAYS);
  });

  it('a purchase that is open lets no button of an app through, and names what an Allow once counts', async () => {
    const open = { passes: [{ amount: 900, currency: 'SAR', seller: 'shop.example' }] } as const;
    expect(await ask(SHOP, undefined, open)('click', { x: 640, y: 512 })).toMatchObject({ ...PAYS, buys: { costs: 1900 }, why: expect.stringContaining('1900 SAR') as unknown });
  });

  it('a sheet with a total is no shop', async () => {
    const sheet = window('Budget.xlsx - Excel', '- button "Bold" [10,10 30x30]', '- data item "Total" [10,60 80x20]', '- data item "SAR 1,900.00" [90,60 80x20]');
    expect(await ask(sheet, { exe: 'EXCEL.EXE', title: 'Budget.xlsx - Excel' })('click', { x: 20, y: 20 })).toMatchObject({ do: 'go' });
    expect(await ask(sheet)('click', { x: 20, y: 20 })).toMatchObject(PAYS);
  });

  it('waits when the window cannot be read, and in the window of Majarra', async () => {
    expect(await ask('')('click', { x: 20, y: 20 })).toMatchObject({ do: 'park', kind: 'step' });
    expect(await ask(MUSIC, { exe: 'Majarra.exe', title: 'Majarra' })('click', { x: 30, y: 70 })).toMatchObject({ do: 'park', kind: 'step' });
  });
});

describe('a key in an app of this PC', () => {
  it.each(['Enter', 'Return', 'Space', 'ctrl+enter'])('%s on a pay button waits', async (key) => {
    expect(await ask(focusOn(SHOP, 'Pay now'))('key', { key })).toMatchObject(PAYS);
  });
  it.each(['Enter', 'alt+p', 'p', 'F9'])('%s waits where the window can pay and nothing says what it presses', async (key) => {
    expect(await ask(SHOP)('key', { key })).toMatchObject(PAYS);
    expect((await ask(focusOn(SHOP, 'Name'))('key', { key: 'Enter' })).do).toBe('park');
  });
  it.each(['Tab', 'Escape', 'Down', 'PageDown', 'ctrl+c', 'alt+left', 'Backspace'])('%s goes', async (key) => {
    expect(await ask(SHOP)('key', { key })).toEqual({ do: 'go' });
  });
  it('Enter and Space go on a button that does not pay, and in a search', async () => {
    expect(await ask(MUSIC)('key', { key: 'Enter' })).toMatchObject({ do: 'go' });
    expect(await ask(MUSIC)('key', { key: 'Space' })).toMatchObject({ do: 'go' });
    expect(await ask(focusOn(MUSIC, 'Search'))('key', { key: 'Enter' })).toMatchObject({ do: 'go' });
  });
  it('Enter waits when nothing has the focus', async () => {
    expect(await ask(MUSIC.replace(' (focused)', ''))('key', { key: 'Enter' })).toMatchObject({ do: 'park', kind: 'step' });
  });
  it('text that ends with a new line, or a space, is the same key', async () => {
    const onPay = ask(focusOn(SHOP, 'Pay now'));
    for (const text of ['\n', ' ', 'x\n', 'a b', '\t\t ', '\t\n']) expect(await onPay('type', { text }), JSON.stringify(text)).toMatchObject(PAYS);
    expect(await ask(focusOn(SHOP, 'Name'))('type', { text: 'Ali Hassan' })).toEqual({ do: 'go' });
    expect(await ask(MUSIC)('type', { text: 'lofi beats' })).toEqual({ do: 'go' });
  });
  it('a letter goes to an editor, with new lines', async () => {
    const notes = ask(window('notes.txt - Notepad', '- document "Text editor" [0,60 800x500] value "Total SAR 900" (focused)'), { exe: 'notepad.exe', title: 'notes.txt - Notepad' });
    expect(await notes('type', { text: 'Dear all,\nsee you.' })).toEqual({ do: 'go' });
    expect(await notes('key', { key: 'Enter' })).toEqual({ do: 'go' });
    expect(await notes('click', { x: 100, y: 100 })).toEqual({ do: 'go' });
  });
});
