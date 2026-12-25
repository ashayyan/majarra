/** A team that was not saved is still there after the app was closed, and the person can throw it away. */
import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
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
});
