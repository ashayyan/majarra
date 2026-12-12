import { describe, expect, it } from 'vitest';
import {
  ASK_BAR_ACCELERATOR_DEFAULT,
  ASK_BAR_OFFERS,
  ASK_BAR_DRAFT_MAX,
  ASK_BAR_TEXT_MAX,
  askBarItemSchema,
  askBarResponseSchemas,
  askBarDraftPayloadSchema,
  askBarStateSchema,
  isAskBarAccelerator,
  normaliseAccelerator,
} from '../src/ask-bar.js';
import { ASK_BAR_DRAFT_CHANNEL, IPC_CHANNEL_NAMES, IPC_PUSH_CHANNEL_NAMES } from '../src/channels.js';
import { parseIpcRequest } from '../src/ipc.js';

describe('ask bar hotkey (P12-B1)', () => {
  it('accepts the default and spells chords one way', () => {
    expect(isAskBarAccelerator(ASK_BAR_ACCELERATOR_DEFAULT)).toBe(true);
    expect(normaliseAccelerator('ctrl+alt+space')).toBe('Control+Alt+Space');
    expect(normaliseAccelerator('Alt+CommandOrControl+Space')).toBe('Control+Alt+Space');
    expect(normaliseAccelerator('Super+Shift+k')).toBe('Shift+Super+K');
    expect(normaliseAccelerator('Alt+F12')).toBe('Alt+F12');
  });

  it('refuses chords a global hotkey should not take', () => {
    for (const chord of ['Space', 'Shift+A', 'Control+Alt', 'Control+Control+A', 'Control+Hyper+A', 'Control++', '', 'Control+Alt+Space+A']) {
      expect(isAskBarAccelerator(chord), chord).toBe(false);
    }
    expect(isAskBarAccelerator('x'.repeat(61))).toBe(false);
    expect(isAskBarAccelerator(42)).toBe(false);
  });

  it('never takes the kill switch chord, however it is spelt', () => {
    expect(isAskBarAccelerator('CommandOrControl+Shift+.')).toBe(false);
    expect(isAskBarAccelerator('Shift+Ctrl+.')).toBe(false);
    expect(isAskBarAccelerator('Control+Alt+.')).toBe(true);
  });

  it('reads Win as the Windows key, as the settings hint writes it', () => {
    expect(normaliseAccelerator('Win+Alt+K')).toBe('Alt+Super+K');
  });

  it('offers only usable chords, written one way', () => {
    for (const chord of ASK_BAR_OFFERS) expect(normaliseAccelerator(chord)).toBe(chord);
    expect(ASK_BAR_OFFERS[0]).toBe(ASK_BAR_ACCELERATOR_DEFAULT);
  });

  it('checks the state main reports', () => {
    const state = {
      enabled: true,
      accelerator: ASK_BAR_ACCELERATOR_DEFAULT,
      registered: false,
      problem: 'taken',
      offer: 'Control+Alt+M',
      point: false,
      pointApps: [],
    };
    expect(askBarStateSchema.safeParse({ ...state, offer: 'Control+Shift+.' }).success).toBe(false);
    expect(askBarStateSchema.safeParse(state).success).toBe(true);
    expect(askBarStateSchema.safeParse({ ...state, problem: 'other' }).success).toBe(false);
    expect(askBarStateSchema.safeParse({ ...state, extra: 1 }).success).toBe(false);
    expect(askBarStateSchema.safeParse({ ...state, point: undefined }).success).toBe(false);
  });
});

describe('ask bar pointing (P12-F1)', () => {
  it('takes pointing settings as optional, and only program files', () => {
    const base = { enabled: true, accelerator: ASK_BAR_ACCELERATOR_DEFAULT };
    expect(parseIpcRequest('askBar.set', base).ok).toBe(true);
    expect(parseIpcRequest('askBar.set', { ...base, point: true, pointApps: ['notepad.exe', 'C:\\Apps\\Excel.EXE'] }).ok).toBe(true);
    expect(parseIpcRequest('askBar.set', { ...base, pointApps: ['not a program'] }).ok).toBe(false);
    expect(parseIpcRequest('askBar.set', { ...base, pointApps: Array.from({ length: 33 }, (_, i) => `a${i}.exe`) }).ok).toBe(false);
    expect(parseIpcRequest('askBar.set', { ...base, point: 'yes' }).ok).toBe(false);
  });

  it('asks for the item with nothing, and submits with or without it', () => {
    expect(parseIpcRequest('askBar.item', {}).ok).toBe(true);
    expect(parseIpcRequest('askBar.item', { exe: 'x' }).ok).toBe(false);
    expect(parseIpcRequest('askBar.submit', { text: 'hi', withItem: false }).ok).toBe(true);
    expect(parseIpcRequest('askBar.submit', { text: 'hi', withItem: 'no' }).ok).toBe(false);
  });

  it('checks the item main sends to the bar', () => {
    const item = { exe: 'notepad.exe', title: 't', kind: 'edit', name: 'n', text: 'x' };
    expect(askBarItemSchema.safeParse(item).success).toBe(true);
    expect(askBarItemSchema.safeParse({ ...item, exe: '' }).success).toBe(false);
    expect(askBarItemSchema.safeParse({ ...item, text: 'x'.repeat(2002) }).success).toBe(false);
    expect(askBarItemSchema.safeParse({ ...item, password: true }).success).toBe(false);
  });

  it('lets a draft carry the quoted item, up to its own limit', () => {
    expect(askBarDraftPayloadSchema.safeParse({ text: 'x'.repeat(ASK_BAR_DRAFT_MAX) }).success).toBe(true);
    expect(askBarDraftPayloadSchema.safeParse({ text: 'x'.repeat(ASK_BAR_DRAFT_MAX + 1) }).success).toBe(false);
  });

  it('asks with or without the item, and opens a chat by its id (P12-B4)', () => {
    const id = '0b6f3c43-1c9e-4b8e-9a52-6f1d2c3b4a59';
    expect(parseIpcRequest('askBar.ask', { text: ' hi ' }).ok).toBe(true);
    expect(parseIpcRequest('askBar.ask', { text: 'hi', withItem: true }).ok).toBe(true);
    expect(parseIpcRequest('askBar.ask', { text: '   ' }).ok).toBe(false);
    expect(parseIpcRequest('askBar.ask', { text: 'hi', withItem: 'yes' }).ok).toBe(false);
    expect(parseIpcRequest('askBar.ask', { text: 'hi', context: 'x' }).ok).toBe(false);
    expect(parseIpcRequest('askBar.ask', { text: 'hi', botId: 'bot-1' }).ok).toBe(true);
    expect(parseIpcRequest('askBar.ask', { text: 'hi', botId: '' }).ok).toBe(false);
    expect(parseIpcRequest('askBar.ask', { text: 'hi', job: true }).ok).toBe(true);
    expect(parseIpcRequest('askBar.ask', { text: 'hi', job: 'yes' }).ok).toBe(false);
    // P12-B6
    expect(parseIpcRequest('askBar.ask', { text: 'hi', factCheck: true }).ok).toBe(true);
    expect(parseIpcRequest('askBar.ask', { text: 'hi', factCheck: 1 }).ok).toBe(false);
    expect(parseIpcRequest('askBar.ask', { text: 'hi', botId: 'x'.repeat(129) }).ok).toBe(false);
    expect(parseIpcRequest('askBar.open', { threadId: id }).ok).toBe(true);
    expect(parseIpcRequest('askBar.open', { threadId: 'not-a-uuid' }).ok).toBe(false);
  });

  it('pushes either a draft or a chat to open, never both', () => {
    const id = '0b6f3c43-1c9e-4b8e-9a52-6f1d2c3b4a59';
    expect(askBarDraftPayloadSchema.safeParse({ threadId: id }).success).toBe(true);
    expect(askBarDraftPayloadSchema.safeParse({ threadId: 'x' }).success).toBe(false);
    expect(askBarDraftPayloadSchema.safeParse({ threadId: id, text: 'hi' }).success).toBe(false);
  });
});

describe('ask bar IPC (P12-B1)', () => {
  it('lists its channels and its push channel', () => {
    expect(IPC_CHANNEL_NAMES).toEqual(expect.arrayContaining(['askBar.get', 'askBar.set', 'askBar.close', 'askBar.submit']));
    expect(IPC_PUSH_CHANNEL_NAMES).toContain(ASK_BAR_DRAFT_CHANNEL);
  });

  it('checks each request', () => {
    expect(parseIpcRequest('askBar.get', {}).ok).toBe(true);
    expect(parseIpcRequest('askBar.close', {}).ok).toBe(true);
    expect(parseIpcRequest('askBar.close', { now: true }).ok).toBe(false);
    expect(parseIpcRequest('askBar.set', { enabled: true, accelerator: 'Control+Alt+K' }).ok).toBe(true);
    expect(parseIpcRequest('askBar.set', { enabled: true, accelerator: 'Shift+K' }).ok).toBe(false);
    expect(parseIpcRequest('askBar.set', { enabled: true, accelerator: 'Control+Shift+.' }).ok).toBe(false);
    expect(parseIpcRequest('askBar.submit', { text: 'What is this?' }).ok).toBe(true);
    expect(parseIpcRequest('askBar.submit', { text: '   ' }).ok).toBe(false);
    expect(parseIpcRequest('askBar.submit', { text: 'a'.repeat(ASK_BAR_TEXT_MAX + 1) }).ok).toBe(false);
  });

  it('checks the draft main pushes to the window', () => {
    expect(askBarDraftPayloadSchema.safeParse({ text: 'hi' }).success).toBe(true);
    expect(askBarDraftPayloadSchema.safeParse({ text: '' }).success).toBe(false);
  });

  it('answers a run to follow or a job, never both (P12-B5)', () => {
    const threadId = '0b6f3c43-1c9e-4b8e-9a52-6f1d2c3b4a59';
    const runId = '1b6f3c43-1c9e-4b8e-9a52-6f1d2c3b4a59';
    const schema = askBarResponseSchemas['askBar.ask'];
    expect(schema.safeParse({ threadId, runId }).success).toBe(true);
    expect(schema.safeParse({ threadId, jobId: 'job-1' }).success).toBe(true);
    expect(schema.safeParse({ threadId, runId, jobId: 'job-1' }).success).toBe(false);
    expect(schema.safeParse({ threadId, jobId: '' }).success).toBe(false);
  });
});
