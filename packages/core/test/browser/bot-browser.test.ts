/**
 * P11-B9: Majarra's own browser. The bots get their own session partition; a password or card
 * field is refused to the bot; take-control hands one step to the person and resumes after.
 */
import { describe, expect, it } from 'vitest';
import { BOT_PARTITION, botAddressProblem, botMayOpen } from '../../src/browser/address-policy.js';
import {
  BLANK,
  BotBrowser,
  BROWSER_READ_MAX,
  BrowserRefusedError,
  type BrowserDriver,
  type BrowserLogEntry,
} from '../../src/browser/bot-browser.js';
import { botMayType, guardedField, type FieldInfo } from '../../src/browser/field-guard.js';
import * as core from '../../src/index.js';

/** A page in memory: fields by target, clicks that can redirect, everything recorded. */
function fakeDriver(fields: Record<string, FieldInfo> = {}, redirects: Record<string, string> = {}) {
  const calls: string[] = [];
  let here = BLANK;
  let text = 'Hello';
  const driver: BrowserDriver = {
    open: async (url) => {
      calls.push(`open ${url}`);
      here = redirects[url] ?? url;
    },
    url: () => here,
    field: async (t) => fields[t] ?? null,
    type: async (t, v) => {
      calls.push(`type ${t}=${v}`);
    },
    click: async (t) => {
      calls.push(`click ${t}`);
      if (redirects[t] !== undefined) here = redirects[t];
    },
    read: async () => text,
    leave: async () => {
      calls.push('leave');
      here = BLANK;
    },
    close: async () => {
      calls.push('close');
    },
  };
  return { driver, calls, setText: (t: string) => (text = t) };
}

function browser(fields?: Record<string, FieldInfo>, redirects?: Record<string, string>) {
  const d = fakeDriver(fields, redirects);
  const log: BrowserLogEntry[] = [];
  const b = new BotBrowser({ driver: d.driver, log: (e) => log.push(e) });
  return { b, log, ...d };
}

async function refusal(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(BrowserRefusedError);
    return (e as BrowserRefusedError).refusal.reason;
  }
  throw new Error('expected a refusal');
}

describe('field guard', () => {
  it.each<[FieldInfo, string]>([
    [{ type: 'password' }, 'password'],
    [{ type: 'PASSWORD' }, 'password'],
    [{ autocomplete: 'current-password' }, 'password'],
    [{ autocomplete: 'section-a cc-number' }, 'card-number'],
    [{ autocomplete: 'cc-csc' }, 'card-code'],
    [{ autocomplete: 'cc-exp-month' }, 'card-expiry'],
    [{ autocomplete: 'one-time-code' }, 'one-time-code'],
    [{ name: 'cardNumber' }, 'card-number'],
    [{ id: 'cc_number' }, 'card-number'],
    [{ label: 'Card number' }, 'card-number'],
    [{ placeholder: 'CVV' }, 'card-code'],
    [{ name: 'security_code' }, 'card-code'],
    [{ label: 'Expiry date (MM/YY)' }, 'card-expiry'],
    [{ label: 'Enter the OTP we sent' }, 'one-time-code'],
    [{ label: 'PIN' }, 'password'],
    [{ label: 'رقم البطاقة' }, 'card-number'],
    [{ label: 'كلمة المرور' }, 'password'],
    [{ label: 'رمز التحقق' }, 'one-time-code'],
  ])('%j is guarded as %s', (field, kind) => {
    expect(guardedField(field)).toBe(kind);
    expect(botMayType(field)).toBe(false);
  });

  it.each<FieldInfo>([
    { type: 'email', name: 'email' },
    { type: 'text', label: 'Full name' },
    { label: 'Passport country' },
    { label: 'Years of experience' },
    { name: 'search', type: 'search' },
    { autocomplete: 'street-address' },
    {},
  ])('%j is open to the bot', (field) => {
    expect(guardedField(field)).toBeNull();
    expect(botMayType(field)).toBe(true);
  });
});

describe('address policy', () => {
  it('uses its own partition, never the default session', () => {
    expect(BOT_PARTITION).toBe('persist:majarra-bots');
    expect(BOT_PARTITION.startsWith('persist:')).toBe(true);
  });

  it.each([
    ['https://example.com/', null],
    ['https://shop.example.co.uk/cart?x=1', null],
    ['https://93.184.215.14/', null],
    ['http://example.com/', 'is not an https address'],
    ['file:///etc/passwd', 'is not an https address'],
    ['javascript:alert(1)', 'is not an https address'],
    ['https://user:pw@example.com/', 'has a user name in it'],
    ['https://localhost/', 'is not a public address'],
    ['https://printer.local/', 'is not a public address'],
    ['https://intranet/', 'is not a public address'],
    ['https://127.0.0.1/', 'points to a private address'],
    ['https://192.168.1.1/', 'points to a private address'],
    ['https://[::1]/', 'points to a private address'],
    ['https://169.254.169.254/latest', 'points to a private address'],
    ['not a url', 'is not an address'],
  ])('%s → %s', (url, problem) => {
    expect(botAddressProblem(url)).toBe(problem);
    expect(botMayOpen(url)).toBe(problem === null);
  });
});

describe('BotBrowser', () => {
  it('opens, types, clicks and reads, logging no typed text', async () => {
    const { b, log, calls } = browser({ q: { type: 'search', name: 'q' } });
    await b.open('https://example.com/');
    await b.type('q', 'pizza near me');
    await b.click('go');
    expect(await b.read()).toBe('Hello');
    expect(calls).toEqual(['open https://example.com/', 'type q=pizza near me', 'click go']);
    expect(log).toEqual([
      { kind: 'open', url: 'https://example.com/' },
      { kind: 'type', target: 'q', chars: 13 },
      { kind: 'click', target: 'go' },
      { kind: 'read', chars: 5 },
    ]);
    expect(JSON.stringify(log)).not.toContain('pizza');
  });

  it('refuses an address before the driver sees it', async () => {
    const { b, calls, log } = browser();
    expect(await refusal(b.open('http://example.com/'))).toBe('address');
    expect(await refusal(b.open('https://localhost:3000/'))).toBe('address');
    expect(calls).toEqual([]);
    expect(log.every((e) => e.kind === 'refused')).toBe(true);
  });

  it('leaves at once when a redirect or click lands somewhere private', async () => {
    const { b, calls } = browser({}, { 'https://short.example/x': 'https://10.0.0.5/', link: 'http://example.com/' });
    expect(await refusal(b.open('https://short.example/x'))).toBe('address');
    expect(calls.at(-1)).toBe('leave');
    await b.open('https://example.com/');
    expect(await refusal(b.click('link'))).toBe('address');
    expect(calls.at(-1)).toBe('leave');
  });

  it('refuses a password or card field and types nothing', async () => {
    const { b, calls } = browser({
      pw: { type: 'password', name: 'pw' },
      card: { name: 'cardnumber', autocomplete: 'cc-number' },
      cvc: { label: 'CVC' },
    });
    await b.open('https://shop.example.com/checkout');
    for (const t of ['pw', 'card', 'cvc']) {
      expect(await refusal(b.type(t, 'secret'))).toBe('guarded-field');
    }
    expect(await refusal(b.type('missing', 'x'))).toBe('unknown-field');
    expect(calls.filter((c) => c.startsWith('type'))).toEqual([]);
  });

  it('the refusal tells the bot to hand the step back', async () => {
    const { b } = browser({ pw: { type: 'password' } });
    await b.open('https://example.com/');
    await expect(b.type('pw', 'x')).rejects.toThrow(/take control/);
  });

  it('take-control hands one step to the person and resumes after hand-back', async () => {
    const { b, calls, log } = browser({ q: { name: 'q' } });
    await b.open('https://example.com/login');
    b.takeControl('Sign in to your account');
    expect(b.control).toBe('person');
    expect(b.step).toBe('Sign in to your account');
    expect(await refusal(b.click('go'))).toBe('person-in-control');
    expect(await refusal(b.type('q', 'x'))).toBe('person-in-control');
    expect(await refusal(b.read())).toBe('person-in-control');
    b.handBack();
    expect(b.control).toBe('bot');
    expect(b.step).toBeNull();
    await b.click('go');
    expect(calls.at(-1)).toBe('click go');
    expect(log.map((e) => e.kind)).toContain('take-control');
    expect(log.map((e) => e.kind)).toContain('hand-back');
  });

  it('a type that started before take-control does not go through', async () => {
    const d = fakeDriver({ q: { name: 'q' } });
    const holder: { b?: BotBrowser } = {};
    const slow: BrowserDriver = {
      ...d.driver,
      field: async (t) => {
        holder.b?.takeControl('Pay');
        return d.driver.field(t);
      },
    };
    const b = new BotBrowser({ driver: slow });
    holder.b = b;
    await b.open('https://example.com/');
    expect(await refusal(b.type('q', 'x'))).toBe('person-in-control');
    expect(d.calls.filter((c) => c.startsWith('type'))).toEqual([]);
  });

  it('stop ends it for good and closes once', async () => {
    const { b, calls } = browser();
    await b.open('https://example.com/');
    await b.stop();
    await b.stop();
    expect(calls.filter((c) => c === 'close')).toHaveLength(1);
    expect(b.control).toBe('stopped');
    expect(await refusal(b.open('https://example.com/'))).toBe('stopped');
    expect(() => b.takeControl('x')).toThrow(BrowserRefusedError);
    b.handBack();
    expect(b.control).toBe('stopped');
  });

  it('stop while the person holds control still stops', async () => {
    const { b } = browser();
    b.takeControl('Pay');
    await b.stop();
    expect(b.control).toBe('stopped');
    expect(b.step).toBeNull();
  });

  it('cuts a long page to the read limit', async () => {
    const { b, setText } = browser();
    setText('x'.repeat(BROWSER_READ_MAX + 50));
    await b.open('https://example.com/');
    expect(await b.read()).toHaveLength(BROWSER_READ_MAX);
  });

  it('is exported from the package', () => {
    expect(core.BotBrowser).toBe(BotBrowser);
    expect(core.BOT_PARTITION).toBe(BOT_PARTITION);
    expect(core.guardedField).toBe(guardedField);
  });
});
