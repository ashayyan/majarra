/** Saved keys in Settings: names only, a clear question before one goes, and plain words on a PC with no safe store. */
import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BridgeChannel, MajarraBridge } from '../src/bridge';
import { SAMPLE_GOD_REPORT } from '../src/mock/god';
import { PastedKeyNotice } from '../src/godmode/PastedKeyNotice';
import { ParkedStep } from '../src/godmode/ParkedStep';
import type { GodEntry } from '../src/godmode/api';
import en from '../src/i18n/en.json';
import { createMockBridge, type MockBridgeOptions } from '../src/mockBridge';
import { SavedKeysSection } from '../src/settings/SavedKeysSection';

const KEY = `ghp_${'a1B2'.repeat(9)}`;

async function bridgeWith(labels: readonly string[], options: MockBridgeOptions = {}) {
  const mock = createMockBridge(options);
  for (const label of labels) await mock.invoke('secret.put', { label, value: KEY });
  const invoke = vi.fn((channel: BridgeChannel, payload: unknown) => mock.invoke(channel, payload as never));
  return { bridge: { ...mock, invoke } as MajarraBridge, invoke };
}
const section = () => screen.findByRole('region', { name: en.savedKeysTitle });

describe('Saved keys', () => {
  it('lists the names and never a value', async () => {
    const { bridge } = await bridgeWith(['github-token', 'deploy-key']);
    render(<SavedKeysSection bridge={bridge} />);
    const names = (await within(await section()).findAllByRole('listitem')).map((li) => li.querySelector('bdi')?.textContent);
    expect(names).toEqual(['deploy-key', 'github-token']);
    expect(document.body.innerHTML).not.toContain(KEY);
  });

  it('asks before one goes, and Keep it keeps it', async () => {
    const { bridge, invoke } = await bridgeWith(['github-token', 'deploy-key']);
    const user = userEvent.setup();
    render(<SavedKeysSection bridge={bridge} />);
    const open = await screen.findByRole('button', { name: en.savedKeysDeleteOne.replace('{name}', 'github-token') });
    await user.click(open);
    const asked = screen.getByRole('group', { name: en.savedKeysAsk.replace('{name}', 'github-token') });
    expect(asked).toHaveTextContent(en.savedKeysAskBody);
    expect(within(asked).getByRole('button', { name: en.savedKeysKeep })).toHaveFocus();
    await user.click(within(asked).getByRole('button', { name: en.savedKeysKeep }));
    expect(invoke).not.toHaveBeenCalledWith('secret.delete', expect.anything());
    expect(screen.getByRole('button', { name: en.savedKeysDeleteOne.replace('{name}', 'github-token') })).toHaveFocus();
  });

  it('deletes the one that was asked about, says so, and the keyboard stays in the section', async () => {
    const { bridge, invoke } = await bridgeWith(['github-token', 'deploy-key']);
    const user = userEvent.setup();
    render(<SavedKeysSection bridge={bridge} />);
    await user.click(await screen.findByRole('button', { name: en.savedKeysDeleteOne.replace('{name}', 'github-token') }));
    await user.click(screen.getByRole('button', { name: en.savedKeysDelete }));
    await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(1));
    expect(invoke).toHaveBeenCalledWith('secret.delete', { label: 'github-token' });
    expect(within(await section()).getByRole('status')).toHaveTextContent(en.savedKeysGone.replace('{name}', 'github-token'));
    expect(screen.getByRole('heading', { name: en.savedKeysTitle })).toHaveFocus();
  });

  it('one that could not be deleted is still there, with a reason', async () => {
    const { bridge } = await bridgeWith(['github-token'], { fail: { 'secret.delete': 'INTERNAL' } });
    const user = userEvent.setup();
    render(<SavedKeysSection bridge={bridge} />);
    await user.click(await screen.findByRole('button', { name: en.savedKeysDeleteOne.replace('{name}', 'github-token') }));
    await user.click(screen.getByRole('button', { name: en.savedKeysDelete }));
    expect(await screen.findByRole('alert')).toHaveTextContent(en.savedKeysNotDeleted);
    expect(screen.getByText('github-token')).toBeInTheDocument();
  });

  it('says when there are none, when they could not be read, and when this PC has no safe store', async () => {
    const words = async (options: MockBridgeOptions) => {
      const { bridge } = await bridgeWith([], options);
      const { unmount } = render(<SavedKeysSection bridge={bridge} />);
      const text = async (copy: string) => expect(await screen.findByText(copy)).toBeInTheDocument();
      return { text, unmount };
    };
    const none = await words({});
    await none.text(en.savedKeysEmpty);
    none.unmount();
    const failed = await words({ fail: { 'secret.list': 'INTERNAL' } });
    await failed.text(en.savedKeysLoadFailed);
    failed.unmount();
    const closed = await words({ fail: { 'secret.list': 'SECRET_STORE_UNAVAILABLE' } });
    await closed.text(en.connErrNoVault);
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('a PC with no safe store', () => {
  it('a pasted key says so and does not call the name wrong', async () => {
    const { bridge } = await bridgeWith([], { fail: { 'secret.has': 'SECRET_STORE_UNAVAILABLE' } });
    const user = userEvent.setup();
    render(<PastedKeyNotice bridge={bridge} draft={`token: ${KEY}`} setDraft={() => undefined} refused onSendAsIs={() => undefined} />);
    await user.click(screen.getByRole('button', { name: en.godKeyMove }));
    expect(await screen.findByText(en.connErrNoVault)).toBeInTheDocument();
    expect(screen.queryByText(en.godSecretFailed)).toBeNull();
    const name = screen.getByRole('textbox', { name: en.godKeyName });
    expect(name).not.toBeInvalid();
    await user.clear(name);
    await user.type(name, 'No Good{Enter}');
    expect(name).toBeInvalid();
  });

  it('a pasted secret for a parked step says so', async () => {
    const { bridge } = await bridgeWith([], { fail: { 'secret.put': 'SECRET_STORE_UNAVAILABLE' } });
    const user = userEvent.setup();
    const parked = SAMPLE_GOD_REPORT.entries.find((e) => e.kind === 'parked') as GodEntry;
    render(<ParkedStep bridge={bridge} entry={{ ...parked, parked: 'secret', about: 'github-token', hasPage: false }} onAnswer={() => undefined} />);
    await user.click(screen.getByRole('button', { name: en.godSecretPasteFor.replace('{name}', 'github-token') }));
    await user.paste('v3ry-s3cret-value');
    expect(await screen.findByRole('alert')).toHaveTextContent(en.connErrNoVault);
  });
});
