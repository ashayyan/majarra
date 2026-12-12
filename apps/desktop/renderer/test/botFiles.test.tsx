/** P12-M1b: files a bot remembers, by name only, picked again when moved. */
import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '../src/i18n';
import { createMockBridge, SAMPLE_BOTS, type MockBridgeOptions } from '../src/mockBridge';
import type { BridgeChannel, MajarraBridge } from '../src/bridge';
import { BotFilesSection } from '../src/bots/BotFilesSection';
import { listBotFiles, readBotFilesAnswer } from '../src/bots/botFiles';
import ar from '../src/i18n/ar.json';
import en from '../src/i18n/en.json';

const BOT = SAMPLE_BOTS[0]?.id ?? '';
const ID = '0f8fad5b-d9cb-469f-a165-70867728950e';

function renderSection(opts: MockBridgeOptions = {}, locale: 'en' | 'ar' = 'en') {
  const mock = createMockBridge({ bots: SAMPLE_BOTS, ...opts });
  const invoke = vi.fn((channel: BridgeChannel, payload: unknown) => mock.invoke(channel, payload as never));
  const bridge: MajarraBridge = { ...mock, channels: mock.channels, invoke: invoke as MajarraBridge['invoke'] };
  render(
    <I18nProvider locale={locale}>
      <form onSubmit={(e) => e.preventDefault()}>
        <BotFilesSection bridge={bridge} botId={BOT} />
      </form>
    </I18nProvider>,
  );
  return { invoke, bridge, user: userEvent.setup() };
}

describe('bot files reader', () => {
  it('takes names and missing marks, and nothing that looks like a place', () => {
    expect(readBotFilesAnswer({ botId: BOT, files: [{ id: ID, name: 'plan.md', missing: false }] }, BOT)).toEqual({ files: [{ id: ID, name: 'plan.md', missing: false }], refused: [] });
    expect(readBotFilesAnswer({ botId: BOT, files: [{ id: ID, name: 'plan.md', missing: false, path: 'C:\\plan.md' }] }, BOT)).toBeNull();
    expect(readBotFilesAnswer({ botId: 'other', files: [] }, BOT)).toBeNull();
    expect(readBotFilesAnswer({ botId: BOT, files: [], refused: 'too_large' }, BOT)).toEqual({ files: [], refused: [{ name: '', reason: 'too_large' }] });
    expect(readBotFilesAnswer({ botId: BOT, files: [], refused: [{ name: 'x', reason: 'virus' }] }, BOT)).toBeNull();
  });

  it('answers NOT_IMPLEMENTED where the bridge has no such channel', async () => {
    const bridge: MajarraBridge = { channels: [], invoke: vi.fn() as unknown as MajarraBridge['invoke'] };
    await expect(listBotFiles(bridge, BOT)).resolves.toEqual({ ok: false, code: 'NOT_IMPLEMENTED' });
  });
});

describe('BotFilesSection', () => {
  it('adds the files picked in the dialog, and says why one was left out', async () => {
    const { user, invoke } = renderSection({ botFilePicks: [['plan.md', 'photo.png']] });
    expect(await screen.findByText(en.botFilesNone)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: en.botFilesAdd }));
    expect(await screen.findByText('plan.md')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent("photo.png can't be read as text.");
    expect(invoke).toHaveBeenCalledWith('botFiles.add', { botId: BOT });
  });

  it('marks a moved file, picks it again, and forgets another', async () => {
    const { user } = renderSection({ botFiles: { [BOT]: [{ name: 'plan.md', missing: true }, { name: 'notes.txt' }] }, botFilePicks: [['plan-v2.md']] });
    const list = await screen.findByRole('list');
    expect(within(list).getAllByRole('listitem')[0]).toHaveTextContent(en.botFilesMissing);
    await user.click(screen.getByRole('button', { name: 'Pick plan.md again' }));
    expect(await screen.findByText('plan-v2.md')).toBeInTheDocument();
    expect(screen.queryByText(en.botFilesMissing)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Forget notes.txt' }));
    expect(screen.queryByText('notes.txt')).not.toBeInTheDocument();
  });

  it('opens no dialog once the bot remembers the most files', async () => {
    const full = Array.from({ length: 10 }, (_, i) => ({ name: `f${String(i)}.md` }));
    const { user, invoke } = renderSection({ botFiles: { [BOT]: full } });
    await screen.findByText('f9.md');
    await user.click(screen.getByRole('button', { name: en.botFilesAdd }));
    expect(screen.getByRole('alert')).toHaveTextContent(en.botFilesAtLimit);
    expect(invoke.mock.calls.some(([c]) => c === 'botFiles.add')).toBe(false);
  });

  it('reads in Arabic', async () => {
    renderSection({}, 'ar');
    expect(await screen.findByText(ar.botFilesLabel)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: ar.botFilesAdd })).toBeInTheDocument();
  });
});
