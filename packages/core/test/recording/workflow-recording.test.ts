import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import {
  RECORDER_DRAIN_SCRIPT,
  RECORDER_PAGE_SCRIPT,
  RECORDER_STOP_SCRIPT,
  RECORDING_STEPS_MAX,
  WorkflowRecorder,
  draftSkillFromRecording,
  looksLikeCardNumber,
  skillProblem,
  recordedAddress,
  type RawRecordedEvent,
} from '../../src/index.js';

/** P12-S1: recording a workflow once; password and card fields are never recorded. */
const page = (over: Partial<RawRecordedEvent> = {}): RawRecordedEvent => ({ source: 'browser', action: 'click', url: 'https://shop.example.com/cart?session=abc#x', ...over });

describe('WorkflowRecorder (P12-S1)', () => {
  it('keeps clean steps: address without query, target role and name, typed text', () => {
    const r = new WorkflowRecorder();
    expect(r.add(page())).toBe('not_recording');
    r.start();
    r.add(page({ action: 'open' }));
    r.add(page({ action: 'open' }));
    r.add(page({ target: { role: 'button', text: '  Check\nout ' } }));
    r.add(page({ action: 'type', target: { tag: 'input', label: 'Search' }, value: 'blue m' }));
    r.add(page({ action: 'type', target: { tag: 'input', label: 'Search' }, value: 'blue mug' }));
    r.add(page({ action: 'key', key: 'Enter' }));
    const { steps, dropped } = r.stop();
    expect(steps).toEqual([
      { source: 'browser', action: 'open', where: 'https://shop.example.com/cart', target: null, text: null, secret: null, key: null },
      { source: 'browser', action: 'click', where: 'https://shop.example.com/cart', target: { role: 'button', name: 'Check out' }, text: null, secret: null, key: null },
      { source: 'browser', action: 'type', where: 'https://shop.example.com/cart', target: { role: null, name: 'Search' }, text: 'blue mug', secret: null, key: null },
      { source: 'browser', action: 'key', where: 'https://shop.example.com/cart', target: null, text: null, secret: null, key: 'Enter' },
    ]);
    expect(dropped).toEqual({ closedApp: 0, bad: 0, full: 0 });
    expect(r.recording).toBe(false);
  });

  it('never keeps what was typed into a password, card or one-time code field', () => {
    const r = new WorkflowRecorder();
    r.start();
    const typed = [
      { target: { type: 'password', name: 'pw' }, value: 'hunter2' },
      { target: { autocomplete: 'cc-number', label: 'Number' }, value: '4111 1111 1111 1111' },
      { target: { name: 'cvv' }, value: '123' },
      { target: { label: 'رمز التحقق' }, value: '884213' },
      { target: { label: 'Gift message' }, value: '4111-1111-1111-1111' },
    ];
    const outcomes = typed.map((t) => r.add(page({ action: 'type', ...t })));
    expect(outcomes).toEqual(['secret', 'secret', 'secret', 'secret', 'secret']);
    const { steps } = r.stop();
    const all = JSON.stringify(steps);
    for (const t of typed) expect(all).not.toContain(t.value);
    expect(steps.map((s) => s.secret)).toEqual(['password', 'card-number', 'card-code', 'one-time-code', 'card-number']);
    expect(steps.every((s) => s.text === null)).toBe(true);
  });

  it('drops events in closed apps, single key presses, and bad addresses; keeps only the program name', () => {
    const r = new WorkflowRecorder();
    r.start();
    expect(r.add({ source: 'pc', action: 'type', app: { exe: 'C:\\Program Files\\1Password\\1Password.exe', title: 'Vault' }, value: 'x' })).toBe('closed_app');
    expect(r.add({ source: 'pc', action: 'click', app: { exe: 'AlRajhiBank.exe', title: 'Home' } })).toBe('closed_app');
    expect(r.add({ source: 'pc', action: 'key', app: { exe: 'notepad.exe', title: 'secret plans.txt' }, key: 'a' })).toBe('bad_event');
    expect(r.add({ source: 'pc', action: 'key', app: { exe: 'notepad.exe', title: 'x' }, key: 'Shift+A' })).toBe('bad_event');
    expect(r.add({ source: 'pc', action: 'key', app: { exe: 'C:\\Windows\\notepad.exe', title: 'secret plans.txt' }, key: 'Ctrl+S' })).toBe('kept');
    expect(r.add(page({ url: 'file:///C:/Users/a/doc.html' }))).toBe('bad_event');
    expect(r.add(page({ url: 'https://user:pw@example.com/' }))).toBe('bad_event');
    const { steps, dropped } = r.stop();
    expect(steps).toEqual([{ source: 'pc', action: 'key', where: 'notepad', target: null, text: null, secret: null, key: 'Ctrl+S' }]);
    expect(JSON.stringify(steps)).not.toContain('secret plans');
    expect(dropped).toEqual({ closedApp: 2, bad: 4, full: 0 });
  });

  it('stops keeping steps at the limit, and starts fresh', () => {
    const r = new WorkflowRecorder();
    r.start();
    for (let i = 0; i <= RECORDING_STEPS_MAX; i += 1) r.add(page({ target: { role: 'button', text: `B${i}` } }));
    const first = r.stop();
    expect(first.steps).toHaveLength(RECORDING_STEPS_MAX);
    expect(first.dropped.full).toBe(1);
    r.start();
    expect(r.stop().steps).toEqual([]);
  });

  it('knows a card number and an address', () => {
    expect(looksLikeCardNumber('4111111111111111')).toBe(true);
    expect(looksLikeCardNumber('4111111111111112')).toBe(false);
    expect(looksLikeCardNumber('0551234567')).toBe(false);
    expect(recordedAddress('http://a.example/b?c=d')).toBe('http://a.example/b');
    expect(recordedAddress('javascript:alert(1)')).toBeNull();
  });
});

/** A tiny page: just enough DOM for the page script. */
function fakePage() {
  const listeners: Record<string, ((ev: unknown) => void)[]> = {};
  const el = (tag: string, attrs: Record<string, string>, value = '', text = '') => {
    const node = {
      tagName: tag.toUpperCase(),
      id: attrs.id ?? '',
      value,
      textContent: text,
      labels: attrs.label ? [{ textContent: attrs.label }] : [],
      getAttribute: (k: string) => attrs[k] ?? null,
      closest: () => node,
    };
    return node;
  };
  const context: Record<string, unknown> = {
    document: { addEventListener: (type: string, fn: (ev: unknown) => void) => (listeners[type] ??= []).push(fn) },
    location: { href: 'https://shop.example.com/checkout?token=t' },
  };
  context.globalThis = context;
  const run = (code: string): unknown => runInNewContext(code, context);
  const fire = (type: string, target: unknown, extra: Record<string, unknown> = {}) => {
    for (const fn of listeners[type] ?? []) fn({ target, ...extra });
  };
  return { el, run, fire, listeners };
}

describe('the page script (P12-S1)', () => {
  it('reports clicks, typed text and Enter, but never reads a password or card field', () => {
    const p = fakePage();
    expect(p.run(RECORDER_PAGE_SCRIPT)).toBe(true);
    expect(p.run(RECORDER_PAGE_SCRIPT)).toBe(true);
    expect(p.listeners.click).toHaveLength(1);
    p.fire('click', p.el('button', {}, '', 'Pay now'));
    p.fire('change', p.el('input', { name: 'q', label: 'Search' }, 'mug'));
    p.fire('change', p.el('input', { type: 'password', name: 'pw' }, 'hunter2'));
    p.fire('change', p.el('input', { autocomplete: 'cc-number' }, '4111111111111111'));
    p.fire('keydown', null, { key: 'Enter' });
    p.fire('keydown', null, { key: 'h' });
    const events = JSON.parse(JSON.stringify(p.run(RECORDER_DRAIN_SCRIPT))) as RawRecordedEvent[];
    expect(events.map((e) => e.action)).toEqual(['click', 'type', 'type', 'type', 'key']);
    expect(events[1]?.value).toBe('mug');
    expect(events[2]).not.toHaveProperty('value');
    expect(events[3]).not.toHaveProperty('value');
    expect(JSON.stringify(events)).not.toContain('hunter2');
    expect(p.run(RECORDER_DRAIN_SCRIPT)).toEqual([]);
    const r = new WorkflowRecorder();
    r.start();
    for (const e of events) r.add(e);
    expect(r.stop().steps.map((s) => s.where)).toEqual(Array(5).fill('https://shop.example.com/checkout'));
    p.run(RECORDER_STOP_SCRIPT);
    p.fire('click', p.el('button', {}, '', 'Again'));
    expect(p.run(RECORDER_DRAIN_SCRIPT)).toEqual([]);
  });
});

describe('a recording becomes a draft skill (P12-S2)', () => {
  it('turns the fixture workflow into numbered steps a bot can follow, with no secret in them', () => {
    const r = new WorkflowRecorder();
    r.start();
    const shop = (over: Partial<RawRecordedEvent>) => r.add({ source: 'browser', action: 'click', url: 'https://shop.example.com/cart?session=abc', ...over });
    shop({ action: 'open' });
    shop({ action: 'type', target: { role: 'searchbox', label: 'Search' }, value: 'blue mug' });
    shop({ action: 'key', key: 'Enter' });
    shop({ target: { role: 'button', text: 'Add to cart' } });
    shop({ action: 'select', target: { label: 'Size' }, value: 'Large' });
    shop({ action: 'type', target: { type: 'password', label: 'Password' }, value: 'hunter2' });
    r.add({ source: 'pc', action: 'click', app: { exe: 'EXCEL.EXE', title: 'Budget.xlsx' }, target: { role: 'tab', name: 'Data' } });
    const draft = draftSkillFromRecording(r.stop(), 'Reorder a mug');
    expect(draft).toEqual({
      name: 'reorder-a-mug',
      description: 'Reorder a mug: 7 recorded steps, starting on shop.example.com.',
      body: [
        'Steps I recorded once. Follow them in order; if a page looks different, stop and ask me.',
        'Ask me before anything that sends, pays, books or signs in.',
        '',
        '1. Open https://shop.example.com/cart.',
        '2. Type "blue mug" into the searchbox "Search".',
        '3. Press Enter.',
        '4. Click the button "Add to cart".',
        '5. Pick "Large" in "Size".',
        '6. Ask me to type my password into "Password" myself. Never type it.',
        '7. In excel, click the tab "Data".',
      ].join('\n'),
    });
    expect(draft?.body).not.toContain('hunter2');
    expect(draft && skillProblem(draft)).toBeNull();
    expect(draftSkillFromRecording({ steps: [], dropped: { closedApp: 0, bad: 0, full: 0 } })).toBeNull();
  });
});
