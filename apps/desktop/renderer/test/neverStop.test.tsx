import { describe, expect, it } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/App';
import { createMockBridge, SAMPLE_THREADS } from '../src/mockBridge';
import en from '../src/i18n/en.json';

// A step a Never rule stopped says so where it stands, and leads to the rule: while the bot works,
// after the chat is opened again, and only for as long as the rule is there.

const RULE = 'a0000000-0000-4000-8000-000000000001';
const OTHER = 'a0000000-0000-4000-8000-000000000002';
const rule = (id: string, value: string) => ({ id, botId: '*', scope: { kind: 'command', tool: '*', value }, effect: 'never', createdAt: '2026-12-20T00:00:00.000Z' });
const [chat, other] = SAMPLE_THREADS as readonly unknown[] as [{ id: string }, { id: string }];

const row = (id: string) => waitFor(() => {
  const at = document.querySelector<HTMLElement>(`.thread-pick[data-thread="${id}"]`);
  if (!at) throw new Error('the chat is not in the list yet');
  return at;
});
/** The same words in the reply and in the run panel: the reply's. */
const said = () => within(screen.getByRole('list', { name: en.toolsLabel })).getByText(en.toolNever);
const door = () => screen.queryByRole('button', { name: en.toolNeverOpen });

describe('a step stopped by a Never rule', () => {
  it('says so and opens the rule, live and after the chat is opened again; without the rule only the words stay', async () => {
    const user = userEvent.setup();
    render(<App bridge={createMockBridge({ threads: SAMPLE_THREADS, reply: 'approval', stepMs: 1, allowRules: [rule(OTHER, 'git push'), rule(RULE, 'dir')] })} />);
    await user.click(await row(chat.id));
    await user.type(await screen.findByRole('textbox', { name: en.chatPromptLabel }), 'What is here?{Enter}');

    await waitFor(said);
    expect(await screen.findByText(/The command did not run\./)).toBeInTheDocument();
    expect(screen.queryByText(en.toolDenied)).toBeNull();
    expect(await screen.findByRole('button', { name: en.toolNeverOpen })).toBeInTheDocument();

    await user.click(await row(other.id));
    await waitFor(() => expect(door()).toBeNull());
    await user.click(await row(chat.id));
    await waitFor(said);
    await user.click(await screen.findByRole('button', { name: en.toolNeverOpen }));

    const never = await screen.findByRole('region', { name: en.godNeverTitle });
    const line = await waitFor(() => {
      const at = never.querySelector<HTMLElement>(`[data-rule="${RULE}"]`);
      expect(at).toHaveFocus();
      return at as HTMLElement;
    });
    await user.click(within(line).getByRole('button'));
    await user.keyboard('{Escape}');
    await waitFor(said);
    await waitFor(() => expect(door()).toBeNull());
  });
});
