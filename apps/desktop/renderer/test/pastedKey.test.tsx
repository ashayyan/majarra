/** Words held back for a key: moved to the vault by name, taken out, or sent as they are. */
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BridgeChannel, MajarraBridge } from '../src/bridge';
import { keyWords } from '../src/godmode/keyWords';
import { PastedKeyNotice } from '../src/godmode/PastedKeyNotice';
import en from '../src/i18n/en.json';
import { createMockBridge, type MockBridgeOptions } from '../src/mockBridge';

const KEY = `ghp_${'a1B2'.repeat(9)}`;

function Composer({ bridge, words, onSendAsIs }: { bridge: MajarraBridge; words: string; onSendAsIs: () => void }) {
  const [draft, setDraft] = useState(words);
  return (
    <>
      <PastedKeyNotice bridge={bridge} draft={draft} setDraft={setDraft} refused onSendAsIs={onSendAsIs} />
      <textarea aria-label="message" value={draft} onChange={(e) => setDraft(e.target.value)} />
    </>
  );
}
function show(words: string, options: MockBridgeOptions = {}) {
  const mock = createMockBridge(options);
  const invoke = vi.fn((channel: BridgeChannel, payload: unknown) => mock.invoke(channel, payload as never));
  const onSendAsIs = vi.fn();
  render(<Composer bridge={{ ...mock, invoke } as MajarraBridge} words={words} onSendAsIs={onSendAsIs} />);
  return { invoke, onSendAsIs, user: userEvent.setup(), box: screen.getByRole('textbox', { name: 'message' }) };
}
const name = () => screen.getByRole('textbox', { name: en.godKeyName });

describe('the notice over the composer', () => {
  it('moving a key puts the name in the draft, not the value', async () => {
    const { invoke, user, box } = show(`Push with GITHUB_TOKEN=${KEY} please`);
    expect(name()).toHaveValue('github-token');
    await user.click(screen.getByRole('button', { name: en.godKeyMove }));
    await waitFor(() => expect(box).toHaveValue('Push with GITHUB_TOKEN=the secret saved as "github-token" please'));
    expect(invoke).toHaveBeenCalledWith('secret.put', { label: 'github-token', value: KEY });
    expect(screen.getByRole('status')).toHaveTextContent('github-token');
    expect(document.body.innerHTML).not.toContain(KEY);
  });

  it('never replaces a secret that is there already', async () => {
    const { invoke, user } = show(`token: ${KEY}`);
    await invoke('secret.put', { label: 'token', value: 'x' });
    await user.click(screen.getByRole('button', { name: en.godKeyMove }));
    expect(await screen.findByText(en.godSecretTaken)).toBeInTheDocument();
    expect(invoke.mock.calls.filter(([channel]) => channel === 'secret.put')).toHaveLength(1);
    await user.clear(name());
    await user.type(name(), 'second-token{Enter}');
    expect(await screen.findByRole('status')).toHaveTextContent('second-token');
  });

  it('sends the words as they are only when the person says so, and goes when the key is taken out', async () => {
    const { user, onSendAsIs, box } = show(`Use ${KEY}`);
    await user.click(screen.getByRole('button', { name: en.godSendAsIs }));
    expect(onSendAsIs).toHaveBeenCalledTimes(1);
    await user.clear(box);
    await user.type(box, 'Use the usual one');
    expect(screen.queryByText(en.godHeldTitle)).toBeNull();
  });
});

describe('which words are the key', () => {
  it('finds a whole private key, a named value and the longest word', () => {
    const pem = '-----BEGIN PRIVATE KEY-----\nMIIB\n-----END PRIVATE KEY-----';
    expect(keyWords(`here:\n${pem}`)).toEqual([{ value: pem, name: 'private-key' }]);
    expect(keyWords(`API_KEY="${KEY}",`)).toEqual([{ value: KEY, name: 'api-key' }]);
    expect(keyWords('postgres://app:hunter2hunter@db.example.com/app')[0]?.value).toBe('postgres://app:hunter2hunter@db.example.com/app');
    expect(keyWords('just a few short words')).toEqual([]);
  });
});
