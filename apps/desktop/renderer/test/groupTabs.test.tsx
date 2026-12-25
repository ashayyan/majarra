import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { GroupTabs } from '../src/states/GroupTabs';
import en from '../src/i18n/en.json';

/** Settings has eight groups. Where their list has no room beside a group, one button names the open one and shows the rest. */
const GROUPS = ['general', 'bots', 'machines'] as const;
const NAMES = { general: 'settingsGroupGeneral', bots: 'settingsGroupBots', machines: 'settingsGroupMachines' } as const;

function setup(onEscape = vi.fn()) {
  const { container } = render(
    <div onKeyDown={(e) => e.key === 'Escape' && !e.defaultPrevented && onEscape()}>
      <GroupTabs side groups={GROUPS} names={NAMES} label={en.settingsGroups} panels={{ general: 'One', bots: 'Two', machines: 'Three' }} />
    </div>,
  );
  const menu = container.querySelector<HTMLButtonElement>('.group-menu');
  if (!menu) throw new Error('no menu button');
  return { menu, list: screen.getByRole('tablist'), user: userEvent.setup(), onEscape };
}

describe('a list of groups on a narrow window', () => {
  it('is one button that names the open group and shows the others', async () => {
    const { menu, list, user } = setup();
    expect(menu).toHaveAccessibleName(`${en.settingsGroups}: ${en.settingsGroupGeneral}`);
    expect(menu).toHaveAttribute('aria-expanded', 'false');
    expect(menu).toHaveAttribute('aria-controls', list.id);
    await user.click(menu);
    expect(menu).toHaveAttribute('aria-expanded', 'true');
    expect(list).toHaveAttribute('data-open');
    expect(within(list).getByRole('tab', { name: en.settingsGroupGeneral })).toHaveFocus();
    // The arrows look through the groups and keep the list; a press or Enter picks one and folds it away.
    await user.keyboard('{ArrowDown}');
    expect(list).toHaveAttribute('data-open');
    await user.keyboard('{Enter}');
    expect(menu).toHaveAttribute('aria-expanded', 'false');
    expect(menu).toHaveFocus();
    expect(menu).toHaveAccessibleName(`${en.settingsGroups}: ${en.settingsGroupBots}`);
    expect(screen.getByRole('tabpanel')).toHaveTextContent('Two');
  });

  it('folds on Esc, and only the next Esc leaves the screen', async () => {
    const { menu, user, onEscape } = setup();
    await user.click(menu);
    await user.keyboard('{Escape}');
    expect(menu).toHaveAttribute('aria-expanded', 'false');
    expect(menu).toHaveFocus();
    expect(onEscape).not.toHaveBeenCalled();
    await user.keyboard('{Escape}');
    expect(onEscape).toHaveBeenCalledTimes(1);
  });

  it('beside the list, a press on a name keeps the focus on it', async () => {
    const { list, user } = setup();
    const bots = within(list).getByRole('tab', { name: en.settingsGroupBots });
    await user.click(bots);
    expect(bots).toHaveFocus();
  });
});
