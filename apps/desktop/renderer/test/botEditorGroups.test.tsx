import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BotEditor } from '../src/bots/BotEditor';
import { createMockBridge, SAMPLE_BOTS } from '../src/mockBridge';
import type { BotSummary } from '../src/bridge';
import en from '../src/i18n/en.json';

// The bot editor is one page: the bot's planet and name, what it does, what it runs on, when to
// ask; then one "More options" fold for the rest (docs/superpowers/specs, Screens).
function open(bot: BotSummary | null = null) {
  render(<BotEditor bridge={createMockBridge()} bots={SAMPLE_BOTS} bot={bot} onClose={vi.fn()} onDone={vi.fn()} onOpenSkills={vi.fn()} />);
  return screen.getByRole('dialog');
}
const parts = (dialog: HTMLElement) => within(dialog).getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
const before = (a: Element, b: Element) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;

describe('the bot editor page', () => {
  it('reads what it does, runs on, when to ask; a new bot can be drafted first', () => {
    expect(parts(open())).toEqual([en.botGroupStart, en.botGroupWhat, en.botGroupRuns, en.botApprovalLabel]);
  });

  it('a bot that exists ends with what can be done with it', () => {
    const dialog = open(SAMPLE_BOTS[0]);
    expect(parts(dialog)).toEqual([en.botGroupWhat, en.botGroupRuns, en.botApprovalLabel, en.botGroupBot]);
    const last = within(dialog).getByRole('region', { name: en.botGroupBot });
    for (const name of [en.skillsOpenPopup, en.botPackCopy, en.botHide, en.botDelete]) expect(within(last).getByRole('button', { name })).toBeInTheDocument();
  });

  it('starts with the planet, large, then its name and the planets to pick from', () => {
    const dialog = open();
    const hero = dialog.querySelector('.bot-hero-planet');
    const name = within(dialog).getByRole('textbox', { name: en.botNameLabel });
    const picker = within(dialog).getByRole('radiogroup', { name: en.botAvatarLabel });
    const role = within(dialog).getByRole('textbox', { name: en.botRoleLabel });
    expect(hero && before(hero, name) && before(name, picker) && before(picker, role)).toBe(true);
    expect(Number.parseInt(hero?.querySelector<HTMLElement>('.planet')?.style.inlineSize ?? '0')).toBeGreaterThanOrEqual(120);
  });

  it('folds the rest once, closed at first', () => {
    const dialog = open();
    // One fold for the engines not signed in, one for everything a bot works without.
    const folds = [...dialog.querySelectorAll('details')];
    expect(folds.map((f) => f.querySelector('summary .row-text > span')?.textContent)).toEqual([en.botEngineMore, en.botMoreOptions]);
    for (const f of folds) expect(f).not.toHaveAttribute('open');
    const fold = folds[1];
    expect(fold).not.toHaveAttribute('open');
    for (const label of [en.botToneLabel, en.botFallbackLabel]) expect(within(dialog).getByRole('group', { name: label }).closest('details')).toBe(fold);
    for (const label of [en.botGroupRuns, en.botApprovalLabel, en.botModelLabel]) expect(within(dialog).getByRole('group', { name: label }).closest('details')).toBeNull();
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
