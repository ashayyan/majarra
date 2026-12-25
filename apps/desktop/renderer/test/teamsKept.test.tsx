/** A team that was not saved is still there after the app was closed, and the person can throw it away. */
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import en from '../src/i18n/en.json';
import { SAMPLE_TEAM } from '../src/mock/orchestra';
import { createMockBridge, SAMPLE_BOTS } from '../src/mockBridge';
import { TeamScreen } from '../src/teams/TeamScreen';

const fill = (copy: string, name: string) => copy.replace('{name}', name);
/** A window of the app, as it starts: nothing of the last one is in memory. */
function start() {
  const view = render(<TeamScreen bridge={createMockBridge({ bots: SAMPLE_BOTS })} bots={SAMPLE_BOTS} onClose={vi.fn()} onStarted={vi.fn()} />);
  return { user: userEvent.setup(), close: view.unmount };
}
const nameField = () => screen.getByRole('textbox', { name: en.teamName });
const waiting = () => screen.queryByRole('list', { name: en.teamUnsaved });
const goOn = (name: string) => screen.findByRole('button', { name: new RegExp(`^${fill(en.teamGoOn, name)}`) });

async function draftOne(name: string) {
  const app = start();
  await app.user.click(await screen.findByRole('button', { name: en.teamNew }));
  await app.user.type(nameField(), name);
  return app;
}

describe('a team that is not saved yet', () => {
  it('is offered again after a restart, also when the app was closed on its page', async () => {
    const before = await draftOne('Launch crew');
    before.close();
    const { user } = start();
    await user.click(await goOn('Launch crew'));
    expect(nameField()).toHaveValue('Launch crew');
    expect(screen.getByText(en.teamUnsaved)).toBeInTheDocument();
    // One Undo is the way back to where it began.
    await user.click(screen.getByRole('button', { name: en.teamUndo }));
    expect(nameField()).toHaveValue('');
  });

  it('a second new team after the restart does not open the first one', async () => {
    (await draftOne('First')).close();
    const { user } = start();
    await goOn('First');
    await user.click(screen.getByRole('button', { name: en.teamNew }));
    expect(nameField()).toHaveValue('');
  });

  it('the changes to a saved team are kept, and saving them leaves nothing to go on with', async () => {
    const before = start();
    await before.user.click(await screen.findByRole('button', { name: SAMPLE_TEAM.name }));
    await before.user.type(nameField(), ' two');
    before.close();
    const next = start();
    await next.user.click(await goOn(`${SAMPLE_TEAM.name} two`));
    await next.user.click(screen.getByRole('button', { name: en.teamSave }));
    await screen.findByText(en.teamSavedNote);
    next.close();
    start();
    await screen.findByRole('button', { name: SAMPLE_TEAM.name });
    expect(waiting()).toBeNull();
  });

  it('can be thrown away and brought back, and once gone it stays gone', async () => {
    const { user, close } = await draftOne('Launch crew');
    await user.keyboard('{Escape}');
    const row = within(waiting() as HTMLElement);
    await user.click(row.getByRole('button', { name: fill(en.teamDrop, 'Launch crew') }));
    expect(waiting()).toBeNull();
    const undo = screen.getByRole('button', { name: en.teamUndo });
    expect(undo).toHaveFocus();
    await user.click(undo);
    expect(await goOn('Launch crew')).toHaveFocus();
    await user.click(screen.getByRole('button', { name: fill(en.teamDrop, 'Launch crew') }));
    close();
    start();
    await screen.findByRole('button', { name: SAMPLE_TEAM.name });
    expect(waiting()).toBeNull();
  });

  it('what this computer kept is read as data: anything else is left out', async () => {
    localStorage.setItem('majarra.team.drafts', JSON.stringify([{ key: 'x', start: { name: 4 }, now: null }, 'no', null]));
    start();
    await waitFor(() => expect(screen.getByRole('button', { name: SAMPLE_TEAM.name })).toBeInTheDocument());
    expect(waiting()).toBeNull();
  });

  describe('with a key in it', () => {
    const KEY = ['gh', 'p_'].join('') + 'a1B2'.repeat(9);
    const onDisk = () => JSON.stringify(Object.values({ ...localStorage }));
    const settled = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));

    it('is never on the disk, and stays while the app runs', async () => {
      const { user } = await draftOne('Deploy');
      await waitFor(() => expect(onDisk()).toContain('Deploy'));
      await user.click(nameField());
      await user.paste(` ${KEY}`);
      await waitFor(() => expect(onDisk()).not.toContain('Deploy'));
      expect(onDisk()).not.toContain(KEY.slice(0, 12));
      await user.keyboard('{Escape}');
      expect(await goOn(`Deploy ${KEY}`)).toBeInTheDocument();
      await settled();
      expect(onDisk()).not.toContain(KEY.slice(0, 12));
    });

    it('is not taken for the words before it, also when main answers late', async () => {
      const bridge = createMockBridge({ bots: SAMPLE_BOTS, delayMs: { 'team.check': 10 } });
      const user = userEvent.setup();
      render(<TeamScreen bridge={bridge} bots={SAMPLE_BOTS} onClose={vi.fn()} onStarted={vi.fn()} />);
      const setItem = vi.spyOn(Storage.prototype, 'setItem');
      await user.click(await screen.findByRole('button', { name: en.teamNew }));
      fireEvent.change(nameField(), { target: { value: 'Deploy' } });
      fireEvent.change(nameField(), { target: { value: `Deploy ${KEY}` } });
      await settled();
      await settled();
      expect(setItem.mock.calls.filter(([, value]) => value.includes(KEY))).toEqual([]);
      expect(onDisk()).not.toContain(KEY);
      setItem.mockRestore();
    });

    it('is on the disk again once the key is out', async () => {
      const { user } = await draftOne('Deploy');
      fireEvent.change(nameField(), { target: { value: `Deploy ${KEY}` } });
      await waitFor(() => expect(onDisk()).not.toContain('Deploy'));
      await user.clear(nameField());
      await user.type(nameField(), 'Launch');
      await waitFor(() => expect(onDisk()).toContain('Launch'));
    });
  });
});
