import { describe, expect, it } from 'vitest';
import {
  ASK_BAR_ACCELERATOR_DEFAULT,
  ASK_BAR_OFFERS,
  ASK_BAR_TEXT_MAX,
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
    const state = { enabled: true, accelerator: ASK_BAR_ACCELERATOR_DEFAULT, registered: false, problem: 'taken', offer: 'Control+Alt+M' };
    expect(askBarStateSchema.safeParse({ ...state, offer: 'Control+Shift+.' }).success).toBe(false);
    expect(askBarStateSchema.safeParse(state).success).toBe(true);
    expect(askBarStateSchema.safeParse({ ...state, problem: 'other' }).success).toBe(false);
    expect(askBarStateSchema.safeParse({ ...state, extra: 1 }).success).toBe(false);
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
});
