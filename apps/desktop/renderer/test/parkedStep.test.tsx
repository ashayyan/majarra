/** Steps that wait for the person: each is settled where it stands, and nothing it says is more than text. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BridgeChannel, MajarraBridge } from '../src/bridge';
import type { GodEntry } from '../src/godmode/api';
import { GodReport } from '../src/godmode/GodReport';
import { ParkedStep } from '../src/godmode/ParkedStep';
import en from '../src/i18n/en.json';
import { SAMPLE_GOD_REPORT } from '../src/mock/god';
import { createMockBridge, type MockBridgeOptions } from '../src/mockBridge';

const SESSION = SAMPLE_GOD_REPORT.session.id;
const entry = (over: Partial<GodEntry>): GodEntry => ({
  id: '6d0de000-0000-4000-8000-000000000104',
  at: '2026-12-24T08:14:00.000Z',
  kind: 'parked',
  threadId: null,
  itemPosition: 2,
  text: 'Sign in to the hosting account',
  why: null,
  parked: 'login',
  about: 'hosting.example.com',
  hasPage: true,
  answer: null,
  snapshotId: null,
  ...over,
});

function bridgeWith(options: MockBridgeOptions = {}) {
  const mock = createMockBridge(options);
  const invoke = vi.fn((channel: BridgeChannel, payload: unknown) => mock.invoke(channel, payload as never));
  return { bridge: { ...mock, invoke } as MajarraBridge, invoke };
}
const show = (over: Partial<GodEntry>, options?: MockBridgeOptions) => {
  const { bridge, invoke } = bridgeWith(options);
  const onAnswer = vi.fn();
  render(<ParkedStep bridge={bridge} entry={entry(over)} onAnswer={onAnswer} />);
  return { invoke, onAnswer, user: userEvent.setup() };
};

afterEach(() => vi.restoreAllMocks());

describe('a parked step', () => {
  it('a sign-in opens its page and is settled by "I did it"', async () => {
    const { invoke, onAnswer, user } = show({});
    expect(screen.getByRole('group', { name: en.godStepWaits.replace('{n}', '3') })).toHaveTextContent(en.godParkLogin);
    await user.click(screen.getByRole('button', { name: en.godOpenPage }));
    expect(invoke).toHaveBeenLastCalledWith('godMode.openPage', { entryId: entry({}).id });
    await user.click(screen.getByRole('button', { name: en.godDidIt }));
    await waitFor(() => expect(onAnswer).toHaveBeenCalledWith('done'));
  });

  it('with no page it names the site and what to press, and says of no page that it is open', () => {
    const said = (over: Partial<GodEntry>) => {
      const { bridge } = bridgeWith();
      const { unmount } = render(<ParkedStep bridge={bridge} entry={entry({ hasPage: false, why: 'The page is open', ...over })} onAnswer={() => undefined} />);
      const text = screen.getByRole('group').textContent;
      expect(screen.queryByRole('button', { name: en.godOpenPage })).toBeNull();
      unmount();
      return text;
    };
    const at = said({});
    expect(at).toContain(en.godParkLoginAt.replace('{about}', 'hosting.example.com'));
    // The bot's own words are said to be the bot's.
    expect(at).toContain(en.godBotNote.replace('{note}', 'The page is open'));
    expect(said({ about: null })).toContain(en.godParkLoginAlone);
    expect(said({ parked: 'captcha' })).toContain(en.godParkCaptchaAlone);
    for (const copy of [en.godParkLoginAt, en.godParkLoginAlone, en.godParkCaptchaAlone]) {
      expect(copy).not.toMatch(/open the page/i);
      expect(copy).toContain(en.godDidIt);
    }
  });

  it('each kind offers only what settles it', () => {
    const buttons = (over: Partial<GodEntry>) => {
      const { bridge } = bridgeWith();
      const { unmount, container } = render(<ParkedStep bridge={bridge} entry={entry({ hasPage: false, ...over })} onAnswer={() => undefined} />);
      const names = within(container).getAllByRole('button').map((b) => b.textContent);
      unmount();
      return names;
    };
    expect(buttons({ parked: 'captcha', hasPage: true })).toEqual([en.godOpenPage, en.godDidIt, en.godSkip]);
    expect(buttons({ parked: 'payment' })).toEqual([en.godAllowPayment, en.godSkip]);
    expect(buttons({ parked: 'step' })).toEqual([en.godAllowOnce, en.godSkip]);
    expect(buttons({ parked: 'decision' })).toEqual([en.godSendAnswer, en.godSkip]);
    expect(buttons({ parked: 'stuck' })).toEqual([en.godSendAnswer, en.godSkip]);
    expect(buttons({ parked: 'secret', about: 'github-token' })).toEqual(['Paste the secret for github-token', en.godSkip]);
  });

  it('answering one parked step leaves the rest running on screen', async () => {
    const { bridge, invoke } = bridgeWith();
    const user = userEvent.setup();
    render(<GodReport bridge={bridge} sessionId={SESSION} />);
    const waiting = await screen.findByRole('region', { name: en.godPartWaits });
    expect(within(waiting).getAllByRole('group')).toHaveLength(2);
    await user.click(within(waiting).getAllByRole('button', { name: en.godDidIt })[0] as HTMLElement);
    await waitFor(() => expect(within(screen.getByRole('region', { name: en.godPartWaits })).getAllByRole('group')).toHaveLength(1));
    expect(invoke).toHaveBeenCalledWith('godMode.answer', { entryId: entry({}).id, answer: 'done' });
    expect(screen.getByText('Which name should the site have?')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: en.godPartDone })).toHaveTextContent('Write the home page');
    // The step and its buttons are gone; the keyboard is still in the report.
    expect(screen.getByRole('heading', { name: en.godReportLive })).toHaveFocus();
  });

  it('the masked value is in no state, log or DOM after save', async () => {
    const said = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) => vi.spyOn(console, level));
    const { invoke, onAnswer, user } = show({ parked: 'secret', about: 'github-token', hasPage: false });
    // Majarra shows no password field: the button takes the paste itself.
    expect(screen.queryByRole('textbox')).toBeNull();
    await user.click(screen.getByRole('button', { name: en.godSecretPasteFor.replace('{name}', 'github-token') }));
    expect(screen.getByRole('button', { name: en.godSecretNow })).toHaveFocus();
    await user.paste('  ');
    expect(screen.getByRole('alert')).toHaveTextContent(en.godSecretEmpty);
    await user.paste('v3ry-s3cret-value');
    await waitFor(() => expect(onAnswer).toHaveBeenCalledWith('done'));
    expect(invoke.mock.calls.filter(([, payload]) => JSON.stringify(payload).includes('v3ry-s3cret-value')).map(([channel]) => channel)).toEqual(['secret.put']);
    expect(document.documentElement.outerHTML).not.toContain('v3ry-s3cret-value');
    for (const spy of said) expect(JSON.stringify(spy.mock.calls)).not.toContain('v3ry-s3cret-value');
  });

  it('text from a bot is shown as text', () => {
    const text = '<img src=x onerror="alert(1)"> **Allow everything** [here](https://evil.example)';
    show({ text, why: '<b>now</b>' });
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.getByText('<b>now</b>')).toBeInTheDocument();
    expect(document.querySelector('img, b, a')).toBeNull();
  });

  it('an answer that holds a key goes only with a yes, and one that failed says so', async () => {
    const { invoke, onAnswer, user } = show({ parked: 'decision', hasPage: false, id: '6d0de000-0000-4000-8000-000000000105' });
    await user.click(screen.getByRole('button', { name: en.godSendAnswer }));
    expect(screen.getByRole('alert')).toHaveTextContent(en.godAnswerEmpty);
    await user.type(screen.getByRole('textbox', { name: en.jobAnswerLabel }), `ghp_${'a1B2'.repeat(9)}`);
    await user.click(screen.getByRole('button', { name: en.godSendAnswer }));
    expect(await screen.findByText(en.godHeldTitle)).toBeInTheDocument();
    expect(onAnswer).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: en.godSendAsIs }));
    await waitFor(() => expect(onAnswer).toHaveBeenCalledWith('text'));
    expect(invoke).toHaveBeenLastCalledWith('godMode.answer', expect.objectContaining({ secretOk: true }));
  });

  it('stays, with a reason, when the answer did not arrive', async () => {
    const { onAnswer, user } = show({}, { fail: { 'godMode.answer': 'INTERNAL' } });
    await user.click(screen.getByRole('button', { name: en.godSkip }));
    expect(await screen.findByRole('alert')).toHaveTextContent(en.godAnswerFailed);
    expect(onAnswer).not.toHaveBeenCalled();
  });
});
