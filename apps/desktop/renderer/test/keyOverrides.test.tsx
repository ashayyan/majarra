import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { resolveKey, SHORTCUTS, type KeyLike } from '../src/keymap/keymap';
import { checkKey, readOverrides, saveOverride } from '../src/keymap/overrides';
import { ShortcutsSheet } from '../src/keymap/ShortcutsSheet';
import { KeysSection } from '../src/settings/KeysSection';
import en from '../src/i18n/en.json';

const STORE = 'majarra.keys';
const OUTSIDE = { modalOpen: false, inThread: false };
const key = (code: string, init: Partial<KeyLike> = {}): KeyLike => ({ code, key: '', ctrlKey: true, shiftKey: false, altKey: false, metaKey: false, isComposing: false, ...init });
const fill = (template: string, values: Record<string, string>) => Object.entries(values).reduce((s, [k, v]) => s.replace(`{${k}}`, v), template);

beforeEach(() => localStorage.clear());

describe('a shortcut of the person’s own', () => {
  it('takes the place of the one it was, and is kept', () => {
    saveOverride('palette', { code: 'KeyP', shift: true });
    expect(readOverrides().palette?.keys).toEqual(['Ctrl', 'Shift', 'P']);
    expect(resolveKey(key('KeyP', { shiftKey: true }), OUTSIDE, readOverrides())).toEqual({ type: 'palette' });
    expect(resolveKey(key('KeyK'), OUTSIDE, readOverrides())).toBeNull();
    saveOverride('palette', null);
    expect(resolveKey(key('KeyK'), OUTSIDE, readOverrides())).toEqual({ type: 'palette' });
  });

  it('for Stop all is a second key: Ctrl+Shift+. always works', () => {
    saveOverride('stopAll', { code: 'F9', shift: false });
    expect(resolveKey(key('F9'), { ...OUTSIDE, modalOpen: true }, readOverrides())).toEqual({ type: 'stopAll' });
    expect(resolveKey(key('Period', { shiftKey: true }), { ...OUTSIDE, modalOpen: true }, readOverrides())).toEqual({ type: 'stopAll' });
  });

  it.each([
    [key('KeyN'), { refused: 'taken', by: 'chatNew' }],
    [key('Digit3'), { refused: 'taken', by: 'keyThreadJump' }],
    [key('Period', { shiftKey: true }), { refused: 'taken', by: 'stopAll' }],
    [key('KeyC'), { refused: 'editing' }],
    [key('KeyZ', { shiftKey: true }), { refused: 'editing' }],
    [key('KeyW'), { refused: 'window' }],
    [key('Enter'), { refused: 'answer' }],
    [key('ArrowUp'), { refused: 'other' }],
    [key('KeyP', { ctrlKey: false }), { refused: 'plain' }],
    [key('KeyP', { altKey: true }), { refused: 'plain' }],
    [key('ControlLeft'), null],
    [key('KeyP'), { key: { code: 'KeyP', shift: false } }],
    // Its own keys are not taken from it.
    [key('KeyK'), { key: { code: 'KeyK', shift: false } }],
  ])('is checked against what has the keys now (%#)', (e, answer) => {
    expect(checkKey(e, 'palette', {})).toEqual(answer);
  });

  it('may take keys another action gave up, and an action cannot have them back while they are used', () => {
    saveOverride('newChat', { code: 'KeyJ', shift: false });
    expect(checkKey(key('KeyN'), 'palette', readOverrides())).toEqual({ key: { code: 'KeyN', shift: false } });
    saveOverride('palette', { code: 'KeyN', shift: false });
    saveOverride('newChat', null);
    expect(readOverrides().newChat?.keys).toEqual(['Ctrl', 'J']);
  });

  it.each([
    'not json',
    '[]',
    '{"palette":"KeyP"}',
    '{"palette":{"code":7,"shift":false}}',
    '{"palette":{"code":"KeyC","shift":false}}',
    '{"palette":{"code":"Enter","shift":false}}',
    '{"palette":{"code":"KeyN","shift":false}}',
    '{"cancelRun":{"code":"KeyP","shift":false}}',
  ])('that is broken in the store falls back to the default (%s)', (stored) => {
    localStorage.setItem(STORE, stored);
    expect(readOverrides()).toEqual({});
  });
});

describe('Settings, Keyboard shortcuts', () => {
  const row = (name: string) => screen.getByText(name).closest('li') as HTMLElement;
  const change = (name: string) => screen.getByRole('button', { name: fill(en.keysChange, { action: name }) });

  it('takes the next keys pressed, says so, and the sheet shows them', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<KeysSection />);
    await user.click(change(en.paletteTitle));
    expect(row(en.paletteTitle)).toHaveTextContent(en.keysPress);
    fireEvent.keyDown(document.activeElement as Element, { code: 'KeyP', key: 'P', ctrlKey: true, shiftKey: true });
    expect(row(en.paletteTitle).querySelector('.keys')).toHaveTextContent('CtrlShiftP');
    expect(screen.getByRole('status')).toHaveTextContent('Ctrl+Shift+P');
    expect(change(en.paletteTitle)).toHaveFocus();
    unmount();
    render(<ShortcutsSheet onClose={() => undefined} />);
    expect(row(en.paletteTitle).querySelector('.keys')).toHaveTextContent('CtrlShiftP');
  });

  it('refuses keys another action has, names it, and goes on listening', async () => {
    const user = userEvent.setup();
    render(<KeysSection />);
    await user.click(change(en.paletteTitle));
    fireEvent.keyDown(document.activeElement as Element, { code: 'KeyN', key: 'n', ctrlKey: true });
    expect(screen.getByRole('alert')).toHaveTextContent(fill(en.keysTaken, { keys: 'Ctrl+N', action: en.chatNew }));
    expect(row(en.paletteTitle)).toHaveTextContent(en.keysPress);
    fireEvent.keyDown(document.activeElement as Element, { code: 'Escape', key: 'Escape' });
    expect(row(en.paletteTitle).querySelector('.keys')).toHaveTextContent('CtrlK');
    expect(readOverrides()).toEqual({});
  });

  it('never holds back Stop all while it listens', async () => {
    const heard = vi.fn();
    window.addEventListener('keydown', heard);
    const user = userEvent.setup();
    render(<KeysSection />);
    await user.click(change(en.paletteTitle));
    heard.mockClear();
    fireEvent.keyDown(document.activeElement as Element, { code: 'Period', key: '>', ctrlKey: true, shiftKey: true });
    expect(heard).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document.activeElement as Element, { code: 'KeyN', key: 'n', ctrlKey: true });
    expect(heard).toHaveBeenCalledTimes(1);
    window.removeEventListener('keydown', heard);
  });

  it('puts one back, or all of them', async () => {
    saveOverride('palette', { code: 'KeyP', shift: true });
    saveOverride('newChat', { code: 'KeyJ', shift: false });
    const user = userEvent.setup();
    render(<KeysSection />);
    await user.click(screen.getByRole('button', { name: fill(en.keysReset, { action: en.paletteTitle }) }));
    expect(row(en.paletteTitle).querySelector('.keys')).toHaveTextContent('CtrlK');
    expect(row(en.chatNew).querySelector('.keys')).toHaveTextContent('CtrlJ');
    await user.click(screen.getByRole('button', { name: en.keysResetAll }));
    expect(readOverrides()).toEqual({});
    expect(screen.queryByRole('button', { name: en.keysResetAll })).not.toBeInTheDocument();
  });

  it('adds and removes a second key for Stop all, and shows both', async () => {
    const user = userEvent.setup();
    render(<KeysSection />);
    await user.click(screen.getByRole('button', { name: en.keysAdd }));
    fireEvent.keyDown(document.activeElement as Element, { code: 'F9', key: 'F9', ctrlKey: true });
    const caps = [...row(en.stopAll).querySelectorAll('.keys')].map((k) => k.textContent);
    expect(caps).toEqual(['CtrlShift.', 'CtrlF9']);
    const sheet = render(<ShortcutsSheet onClose={() => undefined} />);
    const inSheet = within(screen.getByRole('dialog')).getByText(en.stopAll).closest('li') as HTMLElement;
    expect([...inSheet.querySelectorAll('.keys')].map((k) => k.textContent)).toEqual(['CtrlShift.', 'CtrlF9']);
    sheet.unmount();
    await user.click(within(row(en.stopAll)).getByRole('button', { name: en.keysRemove }));
    expect(readOverrides()).toEqual({});
  });

  it('offers no key for the actions that approve or send', () => {
    render(<KeysSection />);
    expect(screen.queryByText(en.keyAllowOnce)).not.toBeInTheDocument();
    expect(Object.keys(SHORTCUTS)).not.toContain('send');
  });
});
