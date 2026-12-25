import { expect, it } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/App';
import { fillTemplate } from '../src/galaxy/model';
import { createMockBridge, SAMPLE_THREADS } from '../src/mockBridge';
import en from '../src/i18n/en.json';

const CHAT = SAMPLE_THREADS[1] as (typeof SAMPLE_THREADS)[number];

it('a message in an archived chat brings it back while its run still waits: the notice goes, and Needs you says its name', async () => {
  const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' });
  render(<App bridge={bridge} />);
  const user = userEvent.setup();
  const row = () => document.querySelector<HTMLElement>(`.thread-pick[data-thread="${CHAT.id}"]`);
  await waitFor(() => expect(row()).not.toBeNull());
  await user.click(row() as HTMLElement);
  await screen.findByRole('heading', { level: 2, name: CHAT.title });
  await user.click(screen.getByRole('button', { name: fillTemplate(en.chatRowMore, { name: CHAT.title }) }));
  await user.click(screen.getByRole('menuitem', { name: en.chatArchive }));
  await screen.findByRole('region', { name: en.chatGoneLabel });
  await waitFor(() => expect(row()).toBeNull());

  // An archived chat is still found by its name.
  await user.keyboard('{Control>}k{/Control}');
  await user.type(screen.getByRole('combobox'), CHAT.title);
  await user.click(await screen.findByRole('option', { name: new RegExp(CHAT.title) }));
  await screen.findByRole('heading', { level: 2, name: CHAT.title });
  await user.type(screen.getByRole('textbox', { name: en.chatPromptLabel }), 'Look again{Enter}');
  await waitFor(() => expect(bridge.sent).toMatchObject([{ threadId: CHAT.id }]));
  bridge.emit({ threadId: CHAT.id, event: { type: 'approval_request', runId: 'run-1', seq: 1, approvalId: 'a-1', toolCallId: 'tc-1', tool: 'Bash', summary: 'dir', risk: 'high' } });

  const needs = await screen.findByRole('list', { name: en.sideNeedsYou });
  await waitFor(() => expect(within(needs).getByText(CHAT.title)).toBeInTheDocument());
  expect(row()).not.toBeNull();
  await waitFor(() => expect(screen.queryByRole('region', { name: en.chatGoneLabel })).toBeNull());
});
