import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RowMenu } from '../src/states/RowMenu';

// A row shows at most one action; the rest is in this menu.
function setup() {
  const edit = vi.fn();
  const remove = vi.fn();
  const outer = vi.fn();
  render(
    <div onKeyDown={(e) => outer(e.key)}>
      <RowMenu
        label="More for Notion"
        items={[
          { id: 'edit', label: 'Edit', run: edit },
          { id: 'off', label: 'Turn off', disabled: true, run: vi.fn() },
          { id: 'remove', label: 'Remove', bad: true, run: remove },
        ]}
      />
      <button type="button">Next</button>
    </div>,
  );
  return { user: userEvent.setup(), edit, remove, outer, button: screen.getByRole('button', { name: 'More for Notion' }) };
}

describe('row menu', () => {
  it('opens from the keyboard, moves with arrows past what is off, and gives the focus back on Escape', async () => {
    const { user, button, outer } = setup();
    expect(button).toHaveAttribute('aria-haspopup', 'menu');
    expect(button).toHaveAttribute('aria-expanded', 'false');
    button.focus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('menu', { name: 'More for Notion' })).toBeInTheDocument();
    expect(button).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('menuitem', { name: 'Edit' })).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: 'Remove' })).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: 'Edit' })).toHaveFocus();
    await user.keyboard('{End}');
    expect(screen.getByRole('menuitem', { name: 'Remove' })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(button).toHaveFocus();
    // The screen around it never hears that Escape.
    expect(outer).not.toHaveBeenCalledWith('Escape');
  });

  it('runs an item after closing, and closes on Tab and on a press outside', async () => {
    const { user, button, remove } = setup();
    await user.click(button);
    expect(screen.getByRole('menuitem', { name: 'Remove' })).toHaveAttribute('data-bad', 'true');
    await user.click(screen.getByRole('menuitem', { name: 'Remove' }));
    expect(remove).toHaveBeenCalledOnce();
    expect(screen.queryByRole('menu')).toBeNull();
    expect(button).toHaveFocus();
    await user.click(button);
    await user.tab();
    expect(screen.queryByRole('menu')).toBeNull();
    await user.click(button);
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.queryByRole('menu')).toBeNull();
  });
});
