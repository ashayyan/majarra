import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '../src/i18n';
import { BotEditor } from '../src/bots/BotEditor';
import { createMockBridge, SAMPLE_BOTS } from '../src/mockBridge';
import en from '../src/i18n/en.json';

// UX-13 (DESIGN.md §5): the bot editor in three short groups, then one "More options" fold.
function open() {
  const bridge = createMockBridge();
  render(
    <I18nProvider locale="en">
      <BotEditor bridge={bridge} bots={SAMPLE_BOTS} bot={null} onClose={vi.fn()} onDone={vi.fn()} />
    </I18nProvider>,
  );
  return screen.getByRole('dialog');
}

describe('UX-13 bot editor groups', () => {
  it('shows Name and planet, What it does and Runs on, in that order, then one fold', () => {
    const dialog = open();
    expect(within(dialog).getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
      en.botGroupName,
      en.botGroupWhat,
      en.botGroupRuns,
    ]);
    const folds = dialog.querySelectorAll('details');
    expect(folds).toHaveLength(1);
    const fold = folds[0];
    expect(fold).not.toHaveAttribute('open');
    for (const label of [en.botBudgetLabel, en.botToneLabel, en.botFallbackLabel]) {
      expect(within(dialog).getByRole('group', { name: label }).closest('details')).toBe(fold);
    }
    for (const label of [en.botEngineLabel, en.botApprovalLabel]) {
      expect(within(dialog).getByRole('group', { name: label }).closest('details')).toBeNull();
    }
  });

  it('keeps a choice made inside the fold when it closes and opens again', async () => {
    const user = userEvent.setup();
    const dialog = open();
    const summary = within(dialog).getByText(en.botMoreOptions);
    await user.click(summary);
    await user.click(within(dialog).getByRole('radio', { name: en.toneBrief }));
    await user.click(summary);
    await user.click(summary);
    expect(within(dialog).getByRole('radio', { name: en.toneBrief })).toBeChecked();
  });
});
