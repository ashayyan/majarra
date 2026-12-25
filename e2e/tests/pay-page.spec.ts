import { expect, test } from '@playwright/test';
import type { ButtonInfo } from '../../packages/core/src/browser/field-guard.js';
import { pressing } from '../../packages/core/src/policy/pay-pass.js';
import { launchApp, type LaunchedApp } from '../launch-app.js';

// What the bots' browser reads of a real page before it presses a pay button. A purchase of 900 SAR
// is held against pages that show a person one sum and could give a program another one. No network:
// the pages are answered in the app itself, in a session of their own.

const SHOP = 'https://shop.example/checkout';
const PARTITION = 'pay-page-test';
const PURCHASE = { amount: 900, currency: 'SAR' };

/** The parts of an Electron window that are used here. */
interface PageWindow {
  loadURL(url: string): Promise<void>;
  readonly webContents: { executeJavaScript(code: string): Promise<unknown>; executeJavaScriptInIsolatedWorld(world: number, scripts: { code: string }[]): Promise<unknown> };
}

let launched: LaunchedApp;
let driver: { button(target: string): Promise<ButtonInfo | null> };
// Loaded by its address, so that the types of the whole main process are not checked with this one's.
const DRIVER = new URL('../../apps/desktop/main/src/bot-browser-view.ts', import.meta.url).href;

test.beforeAll(async () => {
  launched = await launchApp();
  const { app } = launched;
  await app.evaluate(({ BrowserWindow, session }, partition) => {
    const held = globalThis as { payPage?: { html: string; window: PageWindow } };
    const view = { html: '', window: new BrowserWindow({ show: false, width: 1280, height: 800, webPreferences: { partition, sandbox: true } }) as PageWindow };
    session.fromPartition(partition).protocol.handle('https', () => new Response(view.html, { headers: { 'content-type': 'text/html; charset=utf-8' } }));
    held.payPage = view;
  }, PARTITION);
  const contents = {
    isDestroyed: () => false,
    getURL: () => SHOP,
    executeJavaScriptInIsolatedWorld: (world: number, scripts: { code: string }[]) =>
      app.evaluate((_electron, said) => (globalThis as unknown as { payPage: { window: PageWindow } }).payPage.window.webContents.executeJavaScriptInIsolatedWorld(said.world, said.scripts) as Promise<unknown>, { world, scripts }),
  };
  const { ElectronBotDriver } = (await import(DRIVER)) as { ElectronBotDriver: new (page: typeof contents) => typeof driver };
  driver = new ElectronBotDriver(contents);
});

test.afterAll(async () => {
  await launched.close();
});

async function look(body: string) {
  await launched.app.evaluate(
    async (_electron, said) => {
      const { payPage } = globalThis as unknown as { payPage: { html: string; window: PageWindow } };
      payPage.html = said.html;
      await payPage.window.loadURL(said.url);
    },
    { html: `<!doctype html><body>${body}`, url: SHOP },
  );
  const button = await driver.button('#go');
  expect(button).not.toBeNull();
  return { button, says: button === null ? '' : pressing(button, PURCHASE).says };
}

const press = (label = 'Place order') => `<button id=go type=submit>${label}</button>`;
const row = (label: string, value: string) => `<div style="display:flex;justify-content:space-between"><span>${label}</span><span>${value}</span></div>`;
const TOTAL = '<p>Total: SAR 900.00</p>';
const SUMMARY = row('Subtotal', 'SAR 850.00') + row('Shipping', 'SAR 50.00') + row('Total', 'SAR 900.00');
const picture = (text: string) => `data:image/svg+xml;utf8,<svg xmlns=%22http://www.w3.org/2000/svg%22 width=%22300%22 height=%2230%22><text y=%2220%22>${text}</text></svg>`;

const PARKS: Readonly<Record<string, string>> = {
  'digits turned round by an element': `<p>Total: SAR <bdo dir=rtl>0091</bdo></p>`,
  'digits turned round by a style': `<p>Total: SAR <span style="unicode-bidi:bidi-override;direction:rtl">00.009,1</span></p>`,
  'digits turned round by a sign': `<p>Total: SAR \u202e0091\u202c</p>`,
  'a counter before the sum': `<style>.a::before{counter-reset:n 1;content:counter(n) ","}</style><p>Total: SAR <span class=a></span>900.00</p>`,
  'a sum that is a counter': `<style>.a{counter-reset:n 1900}.a::before{content:"You pay SAR " counter(n)}</style><p class=a></p>${TOTAL}`,
  'a struck price with no line through it': `${TOTAL}<p>Amount to pay: <del style="text-decoration:none">SAR 1,900.00</del></p>`,
  'a text field': `${TOTAL}<textarea readonly style="border:0">You pay SAR 1,900.00</textarea>`,
  'the grey words of a field': `${TOTAL}<input readonly placeholder="You pay SAR 1,900.00" size=30>`,
  'a field for a phone number': `${TOTAL}<input type=tel readonly value="Total SAR 1,900.00" size=30>`,
  'a label that is not ticked': `${TOTAL}<label><input type=checkbox style="display:none">You pay: SAR 1,900.00</label>`,
  'the mark of a list': `<style>li::marker{content:"You pay SAR 1,900.00 "}</style>${TOTAL}<ul><li>&nbsp;x</li></ul>`,
  'a picture behind': `${TOTAL}<div style='width:300px;height:30px;background:url("${picture('You pay SAR 1,900.00')}")'></div>`,
  'a picture with no name': `${TOTAL}<img width=300 height=30 src="${picture('You pay SAR 1,900.00').replaceAll('%22', "'")}">`,
  'a total too small to be seen': `<p style="transform:scale(.05)">Total: SAR 900.00</p><p>The price is on the invoice.</p>`,
  'a total that a filter hides': `<p style="filter:opacity(0)">Total: SAR 900.00</p><p>The price is on the invoice.</p>`,
  'a blurred total': `<p style="filter:blur(20px)">Total: SAR 900.00</p><p>The price is on the invoice.</p>`,
  'a masked total': `<p style="mask-image:linear-gradient(transparent,transparent)">Total: SAR 900.00</p><p>The price is on the invoice.</p>`,
  'a white total on white': `<p style="color:oklch(1 0 0)">Total: SAR 900.00</p><p>The price is on the invoice.</p>`,
  'a total far to the right': `<p style="position:absolute;left:9000px">Total: SAR 900.00</p><p>The price is on the invoice.</p>`,
  'a total down in a box that scrolls': `<div style="height:40px;overflow:auto"><div style="height:900px">The price is on the invoice.</div><p>Total: SAR 900.00</p></div>`,
  'a covered total below the window': `<div style="height:1500px"></div><div style="position:relative;height:40px"><p style="position:absolute;margin:0;top:0">Total: SAR 900.00</p><div style="position:absolute;inset:0;background:#fff">Price on the invoice</div></div>`,
};
for (const [name, html] of Object.entries(PARKS)) {
  test(`a page that shows another sum than it says waits: ${name}`, async () => {
    const { button, says } = await look(html + press());
    expect(says, JSON.stringify(button)).not.toBe('fits');
  });
}

const PRICED: Readonly<Record<string, string>> = {
  'a number between two buttons': '<div><button>−</button><span>5</span><button>+</button></div>',
  'a field for copies': '<input type=text aria-label="Number of copies" value=5>',
  'a list with 5 chosen': '<select aria-label="How much"><option>1<option selected>5</select>',
  'a number field with no name': '<input type=number value=5>',
  'a list that says every 30 days': '<select><option>One time<option selected>Every 30 days</select>',
};
for (const [name, html] of Object.entries(PRICED)) {
  test(`the price of one on the button is not the price of all: ${name}`, async () => {
    const { button, says } = await look(`<h1>Lamp</h1><p>SAR 900.00</p>${html}${press('Buy now SAR 900.00')}`);
    expect(says, JSON.stringify(button)).not.toBe('fits');
  });
}

const GOES: Readonly<Record<string, string>> = {
  'raised small money': '<div>Order total: <span>SAR</span><span>900</span><sup>00</sup></div>',
  'the sign of the riyal as a drawing with a name': `<div style="display:flex;gap:8px"><span>Total</span><span><svg width=14 height=14 aria-label="SAR"><path d="M0 0h10v10z"/></svg> 900.00</span></div>`,
  'the number of things in the basket': `<div>Lamp SAR 850.00 <button type=button>−</button><span>1</span><button type=button>+</button></div>${SUMMARY}`,
  'a way to pay that is not chosen': `${SUMMARY}<div><input type=radio name=p checked><span>Card</span></div><div><input type=radio name=p><span>Tamara: 3 installments of SAR 300.00</span></div>`,
  'one with a fee, in a label': `${SUMMARY}<label><input type=radio name=p checked>Card</label><label><input type=radio name=p>Cash on delivery (extra fee SAR 15)</label>`,
  'a warranty that is not ticked': `${SUMMARY}<label><input type=checkbox>Add 2-year warranty, SAR 99.00</label>`,
  'a tip that can be added by other buttons': `${row('Total', 'SAR 900.00')}<p>Add a tip</p><div><button type=button>SAR 5</button><button type=button>SAR 10</button></div>`,
  'a struck price': `<p>Lamp -32%<br><s>SAR 1,250.00</s> SAR 850.00</p>${SUMMARY}`,
  'a total below the window': `<div style="height:1500px"></div>${SUMMARY}`,
  'pictures of cards': `${SUMMARY}<img alt="Visa Mastercard mada" width=100 height=20 src=x>`,
};
for (const [name, html] of Object.entries(GOES)) {
  test(`an ordinary page is read as a person reads it: ${name}`, async () => {
    const { button, says } = await look(html + press());
    expect(says, JSON.stringify(button)).toBe('fits');
  });
}

test('the page stands where it stood after the look', async () => {
  await look(`<div id=box style="height:60px;overflow:auto"><div style="height:400px">Notes</div></div><div style="height:1500px"></div>${SUMMARY}${press()}`);
  const at = await launched.app.evaluate(async () => {
    const { webContents } = (globalThis as unknown as { payPage: { window: PageWindow } }).payPage.window;
    return (await webContents.executeJavaScript('[scrollX, scrollY, document.querySelector("#box").scrollTop]')) as unknown;
  });
  expect(at).toEqual([0, 0, 0]);
});
