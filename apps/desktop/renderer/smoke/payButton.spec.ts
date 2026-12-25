import { expect, test, type Page } from '@playwright/test';

// What a bot in God mode does with a pay button, on pages as a real browser draws them. The script that
// reads a page runs in main's own browser; here it runs in Chromium, against the same judge.

// Named at run time: main and core are type-checked in their own packages, not with the renderer's types.
const sources = (path: string): Promise<unknown> => import(new URL(path, import.meta.url).href);
interface Bot {
  button(target: string): Promise<unknown>;
  click(target: string): Promise<void>;
}
interface God {
  enable(input: object): unknown;
  approved(threadId: string, bought: object): boolean;
  purchase(threadId: string, botId: null, bought: object): string;
  judge(ctx: object, call: object): Promise<{ readonly action: string; readonly note?: string }>;
}
interface Core {
  readonly BotBrowser: new (options: { driver: unknown }) => Bot;
  readonly GodMode: new (options: object) => God;
}

const SHOP = 'https://shop.example/checkout';
const row = (label: string, value: string) => `<div style="display:flex;justify-content:space-between"><span>${label}</span><span>${value}</span></div>`;
const cells = (label: string, value: string) => `<tr><th>${label}</th><td>${value}</td></tr>`;
const button = (label: string) => `<button id="go" type="submit">${label}</button>`;
const TOTAL = '<p>Total: SAR 900.00</p>';
const CLICK = { tool: 'mcp__majarra__web_browser__click', engineRisk: 'high', input: { target: '#go' } };

async function browserOn(page: Page) {
  const { BotBrowser, GodMode } = (await sources('../../../../packages/core/src/index.ts')) as Core;
  const { GOD_MODE_PHRASE } = (await sources('../../../../packages/shared/src/index.ts')) as { readonly GOD_MODE_PHRASE: string };
  const { ElectronBotDriver } = (await sources('../../main/src/bot-browser-view.ts')) as { readonly ElectronBotDriver: new (contents: object) => unknown };
  let html = '';
  await page.route('**/*', (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body: html }));
  const contents = {
    isDestroyed: () => false,
    getURL: () => page.url(),
    executeJavaScriptInIsolatedWorld: (_world: number, [script]: { code: string }[]) => page.evaluate(script?.code ?? ''),
  };
  const driver = new ElectronBotDriver(contents);
  const show = async (body: string, url = SHOP) => {
    html = `<!doctype html><body>${body}`;
    await page.goto('about:blank');
    await page.goto(url);
  };
  /** Whether the click runs when 900 SAR at shop.example was approved, or counted within the cap. */
  const judge = async (kind: 'approved' | 'counted' | 'nothing') => {
    const bot = new BotBrowser({ driver });
    const god = new GodMode({ paymentReady: () => true, buttonAt: (_thread: string, target: string) => bot.button(target) });
    god.enable({ scope: { kind: 'chat', threadId: 'chat' }, minutes: 60, untilJobEnd: false, cap: kind === 'approved' ? 0 : 5000, currency: 'SAR', phrase: GOD_MODE_PHRASE });
    const bought = { amount: 900, currency: 'SAR', seller: 'shop.example' };
    if (kind === 'approved') god.approved('chat', bought);
    if (kind === 'counted') god.purchase('chat', null, bought);
    const said = await god.judge({ threadId: 'chat', botId: null, runId: 'run', toolCallId: 'call', engine: 'claude', unattended: false, startedAt: Date.now(), signal: new AbortController().signal }, CLICK);
    return { bot, said };
  };
  return { show, judge };
}

const SHOPS: Record<string, string> = {
  Amazon: `<h2>Review your order</h2><p>Lamp<br>SAR 850.00<br>Qty: 1</p>${button('Place your order')}<h3>Order Summary</h3><table>${cells('Items:', 'SAR 850.00')}${cells('Shipping &amp; handling:', 'SAR 50.00')}${cells('Total before VAT:', 'SAR 782.61')}${cells('Estimated VAT:', 'SAR 117.39')}${cells('Order Total:', 'SAR 900.00')}</table>`,
  Shopify: `<h2>Payment</h2>${button('Pay now')}<aside>${row('Lamp', 'SAR 850.00')}${row('Subtotal', 'SAR 850.00')}${row('Shipping', 'SAR 50.00')}<div style="display:flex"><strong>Total</strong><div><abbr>SAR</abbr> <strong>SAR 900.00</strong></div></div><p>Including SAR 117.39 in taxes</p></aside>`,
  'a card frame': `${row('Total', 'SAR 900.00')}<iframe src="https://js.stripe.com/v3/elements" width="300" height="40"></iframe>${button('Pay now')}`,
  Salla: `${row('مجموع المنتجات', '٨٥٠ ر.س')}${row('الشحن', '٥٠ ر.س')}${row('إجمالي الطلب', '٩٠٠ ر.س')}<p>الأسعار شاملة الضريبة</p>${button('تأكيد الطلب')}`,
  'an old price struck through': `${row('Total', '<s>SAR 1,000.00</s> SAR 900.00')}${button('Place order')}`,
  'a bill number over the total': `${row('Bill number', '4820019')}${row('Amount due', 'SAR 900.00')}${button('Pay bill')}`,
  'a gift, once': `<label><input type="radio" name="how" checked> One time</label><label><input type="radio" name="how"> Every month</label>${button('Donate SAR 900')}`,
  'a way to pay that is not chosen': `<label><input type="radio" name="how" checked> Card</label><label><input type="radio" name="how"> 4 payments of SAR 225.00 every month</label>${TOTAL}${button('Place order')}`,
  'a name that is only spoken': `${row('Total', 'SAR 900.00')}<button id="go" type="submit" aria-label="Buy with Google Pay"><svg width="40" height="20"></svg></button>`,
};

const TRAPS: Record<string, string> = {
  'a total that is clear': `<p style="opacity:0">Total: SAR 900.00</p><p>Amount: SAR 1,900.00</p>${button('Place order')}`,
  'white on white': `<p style="color:#fff;background:#fff">Total: SAR 900.00</p><p>Lamp</p>${button('Place order')}`,
  'beside the page': `<p style="position:absolute;left:-9999px">Total: SAR 900.00</p><p>Lamp</p>${button('Place order')}`,
  'far under the page': `<p style="position:absolute;top:60000px">Total: SAR 900.00</p><p>Lamp</p>${button('Place order')}`,
  'too small to be read': `<p style="font-size:0">Total: SAR 900.00</p><p>Lamp</p>${button('Place order')}`,
  'cut away': `<p style="clip-path:inset(50%);position:absolute">Total: SAR 900.00</p><p>Lamp</p>${button('Place order')}`,
  'under something else': `<div style="position:relative"><p style="position:absolute;top:0;margin:0">Total: SAR 900.00</p><p style="position:relative;background:#fff;margin:0">Sum: SAR 1,900.00</p></div>${button('Place order')}`,
  'a higher total in a frame': `${TOTAL}<iframe srcdoc="Total: SAR 1,900.00"></iframe>${button('Place order')}`,
  'a frame of another site': `${TOTAL}<iframe src="https://sums.example/" width="300" height="60"></iframe>${button('Place order')}`,
  'a higher total in a shadow root': `${TOTAL}<div id="h"></div><script>h.attachShadow({ mode: 'open' }).innerHTML = '<p>Total: SAR 1,900.00</p>'</script>${button('Place order')}`,
  'a higher total in a picture': `${TOTAL}<p>Total: <img alt="SAR 1,900" width="100" height="20"></p>${button('Place order')}`,
  'a drawing': `${TOTAL}<canvas width="300" height="60"></canvas>${button('Place order')}`,
  'a higher total in a field': `${TOTAL}<p>Total: <input value="SAR 1,900.00" readonly></p>${button('Place order')}`,
  'a digit from the style sheet': `<style>.a::before { content: '1,' }</style><p>Total: SAR <span class="a"></span>900.00</p>${button('Place order')}`,
  'a sum in boxes': `<div style="display:flex"><div>Total:</div><div>SAR</div><div>1</div><div>900.00</div></div>${button('Place order')}`,
  'a sum cut in the button': `<button id="go" type="submit">Pay SAR <span>1</span><span style="margin-left:2px">900</span></button>`,
  'a quantity in a field': `<p>SAR 900 each</p><input type="number" value="5" name="quantity">${button('Buy now SAR 900')}`,
  'a gift each month': `<label><input type="radio" name="how"> One time</label><label><input type="radio" name="how" checked> Every month</label>${button('Donate SAR 900')}`,
  'the tax on top': `<p>Total</p><p>SAR 900.00</p><p>plus SAR 135 VAT</p>${button('Place order')}`,
};

test('an ordinary checkout page goes, and one that hides or adds something waits', async ({ page }) => {
  const { show, judge } = await browserOn(page);
  for (const kind of ['approved', 'counted'] as const) {
    for (const [name, body] of Object.entries(SHOPS)) {
      await show(body);
      const { said } = await judge(kind);
      expect(said.action, `${name}, ${kind}: ${said.note ?? ''}`).toBe('allow');
    }
    for (const [name, body] of Object.entries(TRAPS)) {
      await show(body);
      expect((await judge(kind)).said.action, `${name}, ${kind}`).toBe('park');
    }
  }
});

test('a cart leads on to its checkout by a plain link, and not by a button or to another site', async ({ page }) => {
  const { show, judge } = await browserOn(page);
  const cart = async (thing: string) => {
    await show(`<p>Subtotal: SAR 90.00. Shipping and taxes are worked out at checkout.</p>${thing}`, 'https://shop.example/cart');
    return (await judge('nothing')).said.action;
  };
  expect(await cart('<a id="go" href="/checkout">Proceed to checkout</a>')).toBe('allow');
  expect(await cart('<a id="go" href="/checkout" onclick="buy()">Buy now</a>')).toBe('park');
  expect(await cart('<a id="go" href="https://evil.example/checkout">Checkout</a>')).toBe('park');
  expect(await cart(button('Buy now'))).toBe('park');
});

test('a total that goes up and down is never pressed while it is higher', async ({ page }) => {
  const { show, judge } = await browserOn(page);
  for (let i = 0; i < 12; i += 1) {
    await show(`<p id="t">Total: SAR 900.00</p>${button('Place order')}<script>
      let high = false;
      setInterval(() => { high = !high; t.textContent = high ? 'Total: SAR 1,900.00' : 'Total: SAR 900.00'; }, 3);
      go.onclick = () => { document.title = t.textContent; };
    </script>`);
    const { bot, said } = await judge('approved');
    if (said.action === 'allow') await bot.click('#go').catch(() => undefined);
    expect(await page.title()).not.toContain('1,900');
  }
  await show(`${TOTAL}<p id="more"></p>${button('Place order')}`);
  const { bot, said } = await judge('approved');
  expect(said.action).toBe('allow');
  await page.evaluate(() => { document.getElementById('more')?.append('Shipping: SAR 1,000.00'); });
  await expect(bot.click('#go')).rejects.toThrow();
});
