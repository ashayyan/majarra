/** P12-B1: the ask bar window, its bridge readers, and the draft it hands to Majarra's window. */
import { describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/App';
import { I18nProvider, LocaleRoot } from '../src/i18n';
import { createMockBridge, type MockBridgeOptions } from '../src/mockBridge';
import { ASK_BAR_DRAFT_MAX, ASK_BAR_TEXT_MAX, type AskBarItem, type BridgeChannel, type MajarraBridge } from '../src/bridge';
import { AskBar, chipApp, chipText } from '../src/askbar/AskBar';
import { AskBarSection } from '../src/askbar/AskBarSection';
import { chordLabel, isAskBarWindow, onAskBarDraft, readAskBarDraft, readAskBarItem, readAskBarView, splitPointApps } from '../src/askbar/api';
import en from '../src/i18n/en.json';
import ar from '../src/i18n/ar.json';

function bridgeWith(opts: MockBridgeOptions = {}, fail = false) {
  const mock = createMockBridge(opts);
  const invoke = vi.fn((channel: BridgeChannel, payload: unknown) =>
    fail && channel === 'askBar.submit'
      ? Promise.resolve({ ok: false, error: { code: 'INTERNAL', message: 'No window took the draft' } })
      : mock.invoke(channel, payload as never),
  );
  const bridge: MajarraBridge = { ...mock, invoke: invoke as MajarraBridge['invoke'] };
  return { bridge, invoke, mock };
}

describe('ask bar readers', () => {
  it('knows its own window by the hash alone', () => {
    expect(isAskBarWindow('#ask-bar')).toBe(true);
    expect(isAskBarWindow('')).toBe(false);
    expect(isAskBarWindow('#ask-bar-x')).toBe(false);
  });

  it('reads a draft of 1 to 8000 characters (the text and a quoted item) and nothing else', () => {
    expect(readAskBarDraft({ text: 'Play my focus playlist' })).toBe('Play my focus playlist');
    expect(readAskBarDraft({ text: '   ' })).toBeNull();
    expect(readAskBarDraft({ text: 'x'.repeat(ASK_BAR_DRAFT_MAX) })).not.toBeNull();
    expect(readAskBarDraft({ text: 'x'.repeat(ASK_BAR_DRAFT_MAX + 1) })).toBeNull();
    expect(readAskBarDraft({ text: 'hi', run: true })).toBeNull();
    expect(readAskBarDraft('hi')).toBeNull();
  });

  it('drops bad pushes and is a no-op on a bridge without the push', () => {
    const { mock } = bridgeWith();
    const seen: string[] = [];
    const stop = onAskBarDraft(mock, (t) => seen.push(t));
    mock.emitAskBarDraft({ text: 7 });
    mock.emitAskBarDraft({ text: 'ok' });
    stop();
    mock.emitAskBarDraft({ text: 'after' });
    expect(seen).toEqual(['ok']);
    const bare: MajarraBridge = { ...mock };
    delete bare.onAskBarDraft;
    expect(() => onAskBarDraft(bare, () => undefined)()).not.toThrow();
  });
});

describe('AskBar', () => {
  const renderBar = (fail = false, locale: 'en' | 'ar' = 'en', opts: MockBridgeOptions = {}) => {
    const b = bridgeWith(opts, fail);
    render(
      <I18nProvider locale={locale}>
        <AskBar bridge={b.bridge} />
      </I18nProvider>,
    );
    return { ...b, user: userEvent.setup() };
  };

  it('opens with the cursor in the box, which follows the text direction', () => {
    renderBar();
    const box = screen.getByRole('textbox', { name: en.askBarLabel });
    expect(box).toHaveFocus();
    expect(box).toHaveAttribute('dir', 'auto');
    expect(box).toHaveAttribute('maxlength', String(ASK_BAR_TEXT_MAX));
    expect(screen.getByText(en.askBarHint)).toBeInTheDocument();
  });

  it('Enter hands the text to Majarra and clears; Shift+Enter adds a line', async () => {
    const { user, mock, invoke } = renderBar();
    const box = screen.getByRole('textbox', { name: en.askBarLabel });
    await user.type(box, 'Book a table{Shift>}{Enter}{/Shift}for two');
    expect(invoke).not.toHaveBeenCalledWith('askBar.submit', expect.anything());
    await user.keyboard('{Enter}');
    await waitFor(() => expect(mock.askBarDrafts()).toEqual(['Book a table\nfor two']));
    expect(box).toHaveValue('');
  });

  it('sends nothing for an empty box', async () => {
    const { user, invoke } = renderBar();
    await user.type(screen.getByRole('textbox', { name: en.askBarLabel }), '   {Enter}');
    expect(invoke).not.toHaveBeenCalledWith('askBar.submit', expect.anything());
  });

  it('keeps the text and says so when the draft did not go', async () => {
    const { user } = renderBar(true);
    const box = screen.getByRole('textbox', { name: en.askBarLabel });
    await user.type(box, 'Open Spotify{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent(en.askBarSendFailed);
    expect(box).toHaveValue('Open Spotify');
  });

  it('Esc hides the bar', async () => {
    const { user, invoke } = renderBar();
    await user.type(screen.getByRole('textbox', { name: en.askBarLabel }), 'x{Escape}');
    expect(invoke).toHaveBeenCalledWith('askBar.close', {});
  });

  it('speaks Arabic', () => {
    renderBar(false, 'ar');
    expect(screen.getByRole('textbox', { name: ar.askBarLabel })).toHaveAttribute('placeholder', ar.askBarPlaceholder);
  });
});

const ITEM: AskBarItem = { exe: 'excel.exe', title: 'Budget.xlsx - Excel', kind: 'cell', name: 'B7', text: 'Total 12,400\nsecond line' };

describe('the item the bar read (P12-F1)', () => {
  const renderBar = (opts: MockBridgeOptions = {}, locale: 'en' | 'ar' = 'en', fail = false) => {
    const b = bridgeWith(opts, fail);
    render(
      <I18nProvider locale={locale}>
        <AskBar bridge={b.bridge} />
      </I18nProvider>,
    );
    return { ...b, user: userEvent.setup() };
  };

  it('reads main’s item field by field', () => {
    expect(readAskBarItem({ item: ITEM })).toEqual(ITEM);
    expect(readAskBarItem({ item: null })).toBeNull();
    expect(readAskBarItem({ item: { ...ITEM, extra: 1 } })).toBeNull();
    expect(readAskBarItem({ item: { ...ITEM, text: 'x'.repeat(2002) } })).toBeNull();
    expect(readAskBarItem({ item: { ...ITEM, exe: '' } })).toBeNull();
    expect(readAskBarItem({ item: ITEM, more: true })).toBeNull();
  });

  it('names the app and shows the first line of what was read', () => {
    expect(chipApp(ITEM)).toBe('excel');
    expect(chipText(ITEM)).toBe('Total 12,400');
    expect(chipText({ ...ITEM, text: '' })).toBe('B7');
    expect(chipText({ ...ITEM, text: '', name: '' })).toBe('Budget.xlsx - Excel');
  });

  it('shows no chip when nothing was read', async () => {
    const { invoke } = renderBar();
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('askBar.item', {}));
    expect(screen.queryByRole('group', { name: en.askBarChipLabel })).not.toBeInTheDocument();
  });

  it('shows the item as a chip and sends it with the question', async () => {
    const { user, mock, invoke } = renderBar({ askBarItem: ITEM, askBarPointApps: ['excel.exe'] });
    const chip = await screen.findByRole('group', { name: en.askBarChipLabel });
    expect(chip).toHaveTextContent('excel');
    expect(chip).toHaveTextContent('Total 12,400');
    await user.type(screen.getByRole('textbox', { name: en.askBarLabel }), 'Is this right?{Enter}');
    await waitFor(() => expect(mock.askBarDrafts()).toHaveLength(1));
    expect(invoke).toHaveBeenCalledWith('askBar.submit', { text: 'Is this right?', withItem: true });
    expect(mock.askBarDrafts()[0]).toContain('> excel.exe');
    expect(screen.queryByRole('group', { name: en.askBarChipLabel })).not.toBeInTheDocument();
  });

  it('the person can take the chip off, and the item stays out of the draft', async () => {
    const { user, mock, invoke } = renderBar({ askBarItem: ITEM, askBarPointApps: ['excel.exe'] });
    await screen.findByRole('group', { name: en.askBarChipLabel });
    await user.click(screen.getByRole('button', { name: 'Remove excel from the question' }));
    expect(screen.queryByRole('group', { name: en.askBarChipLabel })).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: en.askBarLabel })).toHaveFocus();
    await user.keyboard('Just this{Enter}');
    await waitFor(() => expect(mock.askBarDrafts()).toEqual(['Just this']));
    expect(invoke).toHaveBeenCalledWith('askBar.submit', { text: 'Just this', withItem: false });
  });

  it('keeps the chip when the draft did not go', async () => {
    const { user } = renderBar({ askBarItem: ITEM, askBarPointApps: ['excel.exe'] }, 'en', true);
    await screen.findByRole('group', { name: en.askBarChipLabel });
    await user.type(screen.getByRole('textbox', { name: en.askBarLabel }), 'Check{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent(en.askBarSendFailed);
    expect(screen.getByRole('group', { name: en.askBarChipLabel })).toBeInTheDocument();
  });

  it('reads the item again each time the bar comes back', async () => {
    const { invoke } = renderBar();
    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(1));
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    await waitFor(() => expect(invoke.mock.calls.filter(([c]) => c === 'askBar.item')).toHaveLength(2));
  });

  it('keeps Arabic text in its own direction inside the chip', async () => {
    renderBar({ askBarItem: { ...ITEM, exe: 'notepad.exe', text: 'المجموع ١٢٤٠٠' }, askBarPointApps: ['notepad.exe'] }, 'ar');
    const chip = await screen.findByRole('group', { name: ar.askBarChipLabel });
    expect(chip.querySelector('.ask-bar-chip-text')).toHaveAttribute('dir', 'auto');
    expect(screen.getByRole('button', { name: 'أزل notepad من السؤال' })).toBeInTheDocument();
  });
});

describe('the draft in Majarra’s window', () => {
  it('opens a new chat with the text in the composer and sends nothing', async () => {
    const { bridge, mock, invoke } = bridgeWith({ onboarding: { done: true, step: 'message' }, locale: 'en' });
    render(
      <LocaleRoot initialLocale="en" bridge={bridge}>
        <App bridge={bridge} />
      </LocaleRoot>,
    );
    await screen.findByRole('navigation', { name: 'Galaxy' });
    act(() => mock.emitAskBarDraft({ text: 'Summarise my unread mail' }));
    const box = await screen.findByRole('textbox', { name: /message/i });
    await waitFor(() => expect(box).toHaveValue('Summarise my unread mail'));
    await waitFor(() => expect(box).toHaveFocus());
    expect(invoke).not.toHaveBeenCalledWith('thread.send', expect.anything());
  });
});

describe('Ask bar settings', () => {
  const renderSection = (opts: MockBridgeOptions = {}, locale: 'en' | 'ar' = 'en') => {
    const b = bridgeWith(opts);
    render(
      <I18nProvider locale={locale}>
        <AskBarSection bridge={b.bridge} />
      </I18nProvider>,
    );
    return { ...b, user: userEvent.setup() };
  };

  it('reads main’s answer field by field and writes chords as a Windows keyboard does', () => {
    const view = { enabled: true, accelerator: 'Control+Alt+Space', registered: true, problem: null, offer: null, point: false, pointApps: [] };
    expect(readAskBarView(view)).toEqual(view);
    expect(readAskBarView({ ...view, point: 'yes' })).toBeNull();
    expect(readAskBarView({ ...view, pointApps: [7] })).toBeNull();
    expect(readAskBarView({ ...view, pointApps: Array.from({ length: 33 }, (_, i) => `a${i}.exe`) })).toBeNull();
    expect(readAskBarView({ ...view, problem: 'busy' })).toBeNull();
    expect(readAskBarView({ ...view, extra: 1 })).toBeNull();
    expect(readAskBarView({ ...view, offer: '' })).toBeNull();
    expect(chordLabel('Control+Alt+Super+K')).toBe('Ctrl+Alt+Win+K');
  });

  it('shows the keys and that the bar is ready', async () => {
    renderSection();
    expect(await screen.findByRole('checkbox', { name: en.askBarEnabled })).toBeChecked();
    expect(screen.getByRole('textbox', { name: en.askBarChordLabel })).toHaveValue('Ctrl+Alt+Space');
    expect(screen.getByText(/in any app to open the bar/)).toHaveTextContent('Press Ctrl+Alt+Space in any app to open the bar.');
  });

  it('saves new keys', async () => {
    const { user, invoke } = renderSection();
    const field = await screen.findByRole('textbox', { name: en.askBarChordLabel });
    await user.clear(field);
    await user.type(field, 'Control+Alt+K');
    await user.click(screen.getByRole('button', { name: en.askBarSave }));
    expect(invoke).toHaveBeenCalledWith('askBar.set', { enabled: true, accelerator: 'Control+Alt+K' });
    expect(await screen.findByRole('status')).toHaveTextContent(en.askBarSaved);
  });

  it('says when another app holds the keys and uses the free ones offered in one press', async () => {
    const { user, invoke } = renderSection();
    const field = await screen.findByRole('textbox', { name: en.askBarChordLabel });
    await user.clear(field);
    await user.type(field, 'Control+Shift+Q');
    await user.click(screen.getByRole('button', { name: en.askBarSave }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Another app already uses Ctrl+Shift+Q.');
    expect(alert).toHaveTextContent('Ctrl+Alt+M is free on this PC.');
    // The old keys stay until the person picks.
    expect(field).toHaveValue('Ctrl+Alt+Space');
    await user.click(screen.getByRole('button', { name: 'Use Ctrl+Alt+M' }));
    expect(invoke).toHaveBeenLastCalledWith('askBar.set', { enabled: true, accelerator: 'Control+Alt+M' });
    await waitFor(() => expect(field).toHaveValue('Ctrl+Alt+M'));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('offers free keys when another app held them at start', async () => {
    renderSection({ askBarTaken: true });
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Another app already uses Ctrl+Alt+Space.');
    expect(screen.getByRole('button', { name: 'Use Ctrl+Alt+M' })).toBeInTheDocument();
  });

  it('turns the hotkey off', async () => {
    const { user, invoke } = renderSection();
    await user.click(await screen.findByRole('checkbox', { name: en.askBarEnabled }));
    expect(invoke).toHaveBeenCalledWith('askBar.set', { enabled: false, accelerator: 'Control+Alt+Space' });
    await waitFor(() => expect(screen.getByRole('checkbox', { name: en.askBarEnabled })).not.toBeChecked());
  });

  it('says plainly when main refuses the keys', async () => {
    const { user } = renderSection();
    const field = await screen.findByRole('textbox', { name: en.askBarChordLabel });
    await user.clear(field);
    await user.click(screen.getByRole('button', { name: en.askBarSave }));
    expect(await screen.findByRole('alert')).toHaveTextContent(en.askBarChordInvalid);
  });

  it('speaks Arabic and keeps the keys left to right', async () => {
    renderSection({}, 'ar');
    expect(await screen.findByRole('checkbox', { name: ar.askBarEnabled })).toBeChecked();
    expect(document.querySelector('bdi[dir="ltr"]')).toHaveTextContent('Ctrl+Alt+Space');
  });
});

describe('Ask bar pointing settings (P12-F1)', () => {
  const renderSection = (opts: MockBridgeOptions = {}, locale: 'en' | 'ar' = 'en') => {
    const b = bridgeWith(opts);
    render(
      <I18nProvider locale={locale}>
        <AskBarSection bridge={b.bridge} />
      </I18nProvider>,
    );
    return { ...b, user: userEvent.setup() };
  };

  it('is off by default and says what is never read', async () => {
    renderSection();
    expect(await screen.findByRole('checkbox', { name: en.askBarPointEnabled })).not.toBeChecked();
    expect(screen.getByText(en.askBarPointHint)).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: en.askBarPointAppsLabel })).not.toBeInTheDocument();
  });

  it('turning it on asks for apps first', async () => {
    const { user, invoke } = renderSection();
    await user.click(await screen.findByRole('checkbox', { name: en.askBarPointEnabled }));
    expect(invoke).toHaveBeenCalledWith('askBar.set', { enabled: true, accelerator: 'Control+Alt+Space', point: true });
    expect(await screen.findByRole('textbox', { name: en.askBarPointAppsLabel })).toHaveValue('');
    expect(screen.getByText(en.askBarPointNoApps)).toBeInTheDocument();
  });

  it('saves the apps as program files', async () => {
    const { user, invoke } = renderSection({ askBarPointApps: [] });
    const apps = await screen.findByRole('textbox', { name: en.askBarPointAppsLabel });
    const save = screen.getByRole('button', { name: en.askBarPointAppsSave });
    expect(save).toBeDisabled();
    await user.type(apps, 'Excel.exe{Enter}C:\\Windows\\notepad.exe');
    await user.click(save);
    expect(invoke).toHaveBeenCalledWith('askBar.set', {
      enabled: true,
      accelerator: 'Control+Alt+Space',
      pointApps: ['Excel.exe', 'C:\\Windows\\notepad.exe'],
    });
    await waitFor(() => expect(apps).toHaveValue('excel.exe\nnotepad.exe'));
    expect(screen.getByText(en.askBarPointAppsHint)).toBeInTheDocument();
    expect(await screen.findByRole('status')).toHaveTextContent(en.askBarSaved);
  });

  it('splits apps on lines and commas, Arabic ones too', () => {
    expect(splitPointApps(' a.exe \n\nb.exe, c.exe،d.exe')).toEqual(['a.exe', 'b.exe', 'c.exe', 'd.exe']);
  });

  it('speaks Arabic', async () => {
    renderSection({ askBarPointApps: ['notepad.exe'] }, 'ar');
    expect(await screen.findByRole('checkbox', { name: ar.askBarPointEnabled })).toBeChecked();
    expect(screen.getByRole('textbox', { name: ar.askBarPointAppsLabel })).toHaveAttribute('dir', 'ltr');
  });
});

describe('Ask bar settings without the ask bar', () => {
  it('stays out of the way when main has no ask bar', async () => {
    const mock = createMockBridge();
    const bridge: MajarraBridge = {
      ...mock,
      invoke: (async (channel: BridgeChannel, payload: unknown) =>
        channel === 'askBar.get' ? { ok: false, error: { code: 'NOT_IMPLEMENTED', message: 'x' } } : mock.invoke(channel, payload as never)) as MajarraBridge['invoke'],
    };
    const { container } = render(
      <I18nProvider locale="en">
        <AskBarSection bridge={bridge} />
      </I18nProvider>,
    );
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  it('offers a retry when the settings could not be read', async () => {
    const mock = createMockBridge();
    let calls = 0;
    const bridge: MajarraBridge = {
      ...mock,
      invoke: (async (channel: BridgeChannel, payload: unknown) =>
        channel === 'askBar.get' && ++calls === 1 ? { ok: false, error: { code: 'INTERNAL', message: 'x' } } : mock.invoke(channel, payload as never)) as MajarraBridge['invoke'],
    };
    render(
      <I18nProvider locale="en">
        <AskBarSection bridge={bridge} />
      </I18nProvider>,
    );
    expect(await screen.findByText(en.askBarSettingsLoadFailed)).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: en.connRetry }));
    expect(await screen.findByRole('checkbox', { name: en.askBarEnabled })).toBeChecked();
  });
});
