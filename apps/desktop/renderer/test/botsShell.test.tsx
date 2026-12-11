import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/App';
import { I18nProvider, type Locale } from '../src/i18n';
import {
  createMockBridge,
  FULL_SKY_BOTS,
  SAMPLE_BOTS,
  SAMPLE_GALAXY,
  SAMPLE_THREADS,
  type MockBridgeOptions,
} from '../src/mockBridge';
import type { BridgeChannel, MajarraBridge } from '../src/bridge';
import type { GalaxyView } from '../src/galaxy/model';

/** P2-F2: the bot editor wired into the shell: rail, palette, new chat with a bot. */

async function renderShell(
  opts: { locale?: Locale; mock?: MockBridgeOptions; galaxy?: GalaxyView } = {},
) {
  const mock = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual', ...opts.mock });
  const invoke = vi.fn((channel: BridgeChannel, payload: unknown) => mock.invoke(channel, payload as never));
  const bridge: MajarraBridge = { ...mock, channels: mock.channels, invoke: invoke as MajarraBridge['invoke'] };
  const user = userEvent.setup();
  render(
    <I18nProvider locale={opts.locale ?? 'en'}>
      <App bridge={bridge} {...(opts.galaxy ? { galaxy: opts.galaxy } : {})} />
    </I18nProvider>,
  );
  const rail = screen.getByRole('navigation', { name: opts.locale === 'ar' ? 'المجرة' : 'Galaxy' });
  return { user, invoke, rail };
}

const botsRegion = (rail: HTMLElement) => within(rail).getByRole('region', { name: /^(Bots|البوتات)$/ });
const ctrlK = () =>
  fireEvent.keyDown(document.activeElement ?? document.body, { key: 'k', code: 'KeyK', ctrlKey: true });

describe('P2-F2 rail shows the bots main has', () => {
  it('lists bot.list bots, not the sample galaxy, with the count', async () => {
    const galaxy: GalaxyView = {
      ...SAMPLE_GALAXY,
      bots: [{ id: 'fixture', name: 'Fixture planet', color: 'gold', state: 'idle' }],
    };
    const { rail } = await renderShell({ galaxy, mock: { bots: SAMPLE_BOTS.slice(0, 2) } });
    const region = botsRegion(rail);
    await within(region).findByRole('button', { name: 'General, Idle: edit' });
    expect(within(region).getByRole('button', { name: 'الباحث, Idle: edit' })).toBeInTheDocument();
    expect(within(region).queryByText('Fixture planet')).toBeNull();
    expect(within(region).getByLabelText('2 of 8 planets in your sky')).toHaveTextContent('2 of 8');
  });

  it('keeps the dev galaxy’s run states on the bots main lists', async () => {
    const { rail } = await renderShell({ galaxy: SAMPLE_GALAXY });
    const region = botsRegion(rail);
    expect(await within(region).findByRole('button', { name: 'الباحث, Working: edit' })).toBeInTheDocument();
  });

  it('with no bots, offers to add the first one', async () => {
    const { rail, user } = await renderShell({ mock: { bots: [] } });
    const add = await within(rail).findByRole('button', { name: 'Add your first bot' });
    await user.click(add);
    expect(screen.getByRole('dialog', { name: 'Name a new planet' })).toBeInTheDocument();
    expect(within(screen.getByRole('dialog')).getByText('0 of 8 planets in your sky')).toBeInTheDocument();
  });
});

describe('P2-F2 create, edit and delete from the rail', () => {
  it('creates a bot from New bot, the rail updates, and says so', async () => {
    const { rail, user, invoke } = await renderShell();
    const add = await within(rail).findByRole('button', { name: 'New bot' });
    expect(add).toHaveAttribute('aria-haspopup', 'dialog');
    await user.click(add);
    expect(add).toHaveAttribute('aria-expanded', 'true');
    await user.keyboard('Writer{Enter}');
    expect(invoke).toHaveBeenCalledWith('bot.create', expect.objectContaining({ name: 'Writer', avatar: 'gold' }));
    const region = botsRegion(rail);
    expect(await within(region).findByRole('button', { name: 'Writer, Idle: edit' })).toBeInTheDocument();
    expect(within(region).getByText('4 of 8')).toBeInTheDocument();
    expect(within(region).getByRole('status')).toHaveTextContent("Created Writer. It's a planet in your sky now.");
    expect(add).toHaveFocus();
  });

  it('edits a bot from its row; the new name shows in the rail', async () => {
    const { rail, user } = await renderShell();
    const row = await within(rail).findByRole('button', { name: 'General, Idle: edit' });
    await user.click(row);
    const dialog = screen.getByRole('dialog', { name: 'Edit General' });
    const name = within(dialog).getByRole('textbox', { name: 'Name' });
    await user.clear(name);
    await user.type(name, 'العام{Enter}');
    expect(await within(rail).findByRole('button', { name: 'العام, Idle: edit' })).toBeInTheDocument();
    expect(within(botsRegion(rail)).getByRole('status')).toHaveTextContent('Saved changes to العام.');
  });

  it('deletes a bot with chats: it is archived, its chats stay, and focus lands on New bot', async () => {
    const researcher = SAMPLE_BOTS[1];
    if (!researcher) throw new Error('missing bot');
    const threads = [{ ...SAMPLE_THREADS[0], id: 't-bot', title: 'Research notes', botId: researcher.id }] as typeof SAMPLE_THREADS[number][];
    const { rail, user } = await renderShell({ mock: { threads } });
    await user.click(await within(rail).findByRole('button', { name: 'الباحث, Idle: edit' }));
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Delete bot' }));
    await user.click(within(dialog).getByRole('button', { name: 'Delete it' }));
    await waitFor(() => expect(within(rail).queryByRole('button', { name: /^الباحث/ })).toBeNull());
    expect(within(botsRegion(rail)).getByRole('status')).toHaveTextContent(
      'الباحث is gone from your sky. Its chats stay in your list.',
    );
    expect(within(rail).getByRole('button', { name: /Research notes/ })).toBeInTheDocument();
    expect(within(rail).getByRole('button', { name: 'New bot' })).toHaveFocus();
  });

  it('deleting the last bot (no chats) removes it and focus moves to Add your first bot', async () => {
    const { rail, user } = await renderShell({ mock: { bots: SAMPLE_BOTS.slice(0, 1) } });
    await user.click(await within(rail).findByRole('button', { name: 'General, Idle: edit' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete bot' }));
    await user.keyboard('{Tab}{Enter}');
    const first = await within(rail).findByRole('button', { name: 'Add your first bot' });
    await waitFor(() => expect(first).toHaveFocus());
    expect(within(botsRegion(rail)).getByRole('status')).toHaveTextContent('General is gone from your sky.');
  });

  it('at 8 bots New bot is disabled and says why', async () => {
    const { rail, user } = await renderShell({ mock: { bots: FULL_SKY_BOTS } });
    const add = await within(rail).findByRole('button', { name: 'New bot' });
    expect(add).toHaveAttribute('aria-disabled', 'true');
    expect(add).toHaveAccessibleDescription(
      'Your sky holds 8 planets, the most it can. Delete a bot to make room for another.',
    );
    await user.click(add);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(within(rail).getByText('8 of 8')).toBeInTheDocument();
  });
});

describe('P2-F2 new chat with a bot', () => {
  it('from the rail: the chat is named for the bot and its first message creates thread.create {botId}', async () => {
    const { rail, user, invoke } = await renderShell();
    const researcher = SAMPLE_BOTS[1];
    if (!researcher) throw new Error('missing bot');
    await user.click(await within(rail).findByRole('button', { name: 'New chat with الباحث' }));
    const main = screen.getByRole('main');
    const heading = within(main).getByRole('heading', { level: 2 });
    expect(heading).toHaveTextContent('New chat with الباحث');
    expect(heading.querySelector('bdi')).toHaveTextContent('الباحث');
    const box = within(main).getByRole('textbox', { name: 'Your message' });
    await waitFor(() => expect(box).toHaveFocus());
    await user.type(box, 'ابحث عن أفضل خطة{Enter}');
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('thread.create', { title: 'ابحث عن أفضل خطة', botId: researcher.id }),
    );
  });

  it('a plain new chat sends no botId', async () => {
    const { user, invoke } = await renderShell();
    const box = within(screen.getByRole('main')).getByRole('textbox', { name: 'Your message' });
    await user.type(box, 'hello{Enter}');
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('thread.create', { title: 'hello' }));
  });
});

describe('P2-F2 palette rows', () => {
  it('New bot opens the editor; Edit <name> opens that bot; New chat with <name> starts one', async () => {
    const { rail, user } = await renderShell();
    await within(rail).findByRole('button', { name: 'General, Idle: edit' });
    ctrlK();
    const bots = within(screen.getByRole('group', { name: 'Bots' })).getAllByRole('option');
    expect(bots.map((o) => o.textContent)).toEqual(
      SAMPLE_BOTS.flatMap((b) => [`Edit ${b.name}`, `New chat with ${b.name}`]),
    );
    await user.type(within(screen.getByRole('dialog')).getByRole('combobox'), 'new bot{Enter}');
    expect(screen.getByRole('dialog', { name: 'Name a new planet' })).toBeInTheDocument();
    await user.keyboard('{Escape}');

    ctrlK();
    await user.type(within(screen.getByRole('dialog')).getByRole('combobox'), 'edit computer{Enter}');
    expect(screen.getByRole('dialog', { name: 'Edit Computer operator' })).toBeInTheDocument();
    await user.keyboard('{Escape}');

    ctrlK();
    await user.type(within(screen.getByRole('dialog')).getByRole('combobox'), 'chat general{Enter}');
    expect(within(screen.getByRole('main')).getByRole('heading', { level: 2 })).toHaveTextContent(
      'New chat with General',
    );
  });

  it('finds bot rows by the other language’s words', async () => {
    const { rail, user } = await renderShell({ locale: 'ar' });
    await within(rail).findByRole('button', { name: 'بوت جديد' });
    ctrlK();
    await user.type(within(screen.getByRole('dialog')).getByRole('combobox'), 'new bot{Enter}');
    expect(screen.getByRole('dialog', { name: 'سمِّ كوكبًا جديدًا' })).toBeInTheDocument();
  });
});
