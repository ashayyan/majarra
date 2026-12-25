/** Never holds for every bot: the card says so before the press, and right after it one press takes the rule back. */
import { describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ThreadSummary } from '../src/bridge';
import { removeAllowRule } from '../src/approval/alwaysAllow';
import { ChatView } from '../src/chat/ChatView';
import en from '../src/i18n/en.json';
import { createMockBridge, SAMPLE_THREADS, type MockBridge, type MockBridgeOptions } from '../src/mockBridge';
import { askOf, one } from './helpers';

vi.mock('../src/godmode/ready', () => ({ GOD_READY: true }));

const [FIRST, SECOND] = SAMPLE_THREADS as [ThreadSummary, ThreadSummary];
const SCOPE = { kind: 'command', tool: 'shell', value: 'dir' } as const;
const MADE = en.godNeverMadeCommand.replace('{value}', 'dir');

const ask = (bridge: MockBridge, approvalId = 'ap-shell', seq = 0) =>
  act(() => bridge.emit({ threadId: FIRST.id, event: { runId: 'run-1', type: 'approval_request', seq, approvalId, toolCallId: `tc-${approvalId}`, tool: 'shell', summary: 'dir', risk: 'high' } }));

async function never(options: MockBridgeOptions = {}) {
  const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual', alwaysOffer: SCOPE, ...options });
  const chat = (threadId: string) => <ChatView key={threadId} bridge={bridge} threadId={threadId} />;
  const { rerender } = render(chat(FIRST.id));
  const user = userEvent.setup();
  const box = await screen.findByRole('textbox', { name: en.chatPromptLabel });
  await waitFor(() => expect(screen.getByRole('status')).not.toHaveTextContent(en.chatLoading));
  await user.click(box);
  await user.keyboard('run the command dir{Enter}');
  await waitFor(() => expect(bridge.sent).toHaveLength(1));
  ask(bridge);
  const button = await within(screen.getByRole('region', { name: askOf('shell') })).findByRole('button', { name: en.godNever });
  return { bridge, user, box, button, open: (threadId: string) => rerender(chat(threadId)) };
}
const rules = async (bridge: MockBridge) => ((await bridge.invoke('settings.listAllowRules', {})) as { data: { rules: unknown[] } }).data.rules;

const standing = () => one<HTMLElement>(document, '.chat-head-state');

describe('Never on the card', () => {
  it('says what it stops, and that it is for every bot', async () => {
    const { button } = await never();
    const words = en.godNeverStopsCommand.replace('{value}', 'dir');
    expect(button).toHaveAccessibleDescription(words);
    expect(screen.getByText(words)).toBeVisible();
    expect(words).toMatch(/every bot/);
  });

  it('says what it did, and Undo takes the rule back; the step stays denied', async () => {
    const { bridge, user, box, button } = await never();
    await user.click(button);
    const note = (await screen.findByText(MADE)).closest('.never-note') as HTMLElement;
    expect(bridge.decisions).toEqual([{ approvalId: 'ap-shell', decision: 'deny' }]);
    expect(await rules(bridge)).toHaveLength(1);
    await user.click(within(note).getByRole('button', { name: en.godUndo }));
    expect(await screen.findByText(en.godNeverUndone)).toBeVisible();
    expect(await rules(bridge)).toHaveLength(0);
    expect(screen.queryByText(MADE)).toBeNull();
    expect(box).toHaveFocus();
  });

  it('a rule that could not be taken back says so, and Undo is still there', async () => {
    const { user, button } = await never({ fail: { 'settings.removeAllowRule': 'INTERNAL' } });
    await user.click(button);
    await user.click(await screen.findByRole('button', { name: en.godUndo }));
    expect(await screen.findByText(en.yesRulesSaveFailed)).toBeVisible();
    expect(screen.getByRole('button', { name: en.godUndo })).toBeVisible();
  });

  it('makes room for the next question, and does not come back after it', async () => {
    const { bridge, user, button } = await never();
    await user.click(button);
    await screen.findByText(MADE);
    ask(bridge, 'ap-next', 1);
    const next = await screen.findByRole('region', { name: askOf('shell') });
    expect(screen.queryByText(MADE)).toBeNull();
    await user.click(within(next).getByRole('button', { name: en.approvalDeny }));
    await waitFor(() => expect(bridge.decisions).toHaveLength(2));
    await waitFor(() => expect(screen.queryByRole('region', { name: askOf('shell') })).toBeNull());
    expect(screen.queryByText(MADE)).toBeNull();
  });

  it('is not there in another chat, nor when the person comes back', async () => {
    const { user, button, open } = await never();
    await user.click(button);
    await screen.findByText(MADE);
    open(SECOND.id);
    expect(screen.queryByText(MADE)).toBeNull();
    open(FIRST.id);
    await screen.findByRole('textbox', { name: en.chatPromptLabel });
    expect(screen.queryByText(MADE)).toBeNull();
  });

  it('closes', async () => {
    const { user, box, button } = await never();
    await user.click(button);
    const note = (await screen.findByText(MADE)).closest('.never-note') as HTMLElement;
    await user.click(within(note).getByRole('button', { name: en.memoryClose }));
    expect(screen.queryByText(MADE)).toBeNull();
    expect(box).toHaveFocus();
  });

  it('is no question: the chat does not say it needs you while the note is there', async () => {
    const { bridge, user, button } = await never();
    // The sample chat has a plan to read, which is a question of its own.
    const { data } = (await bridge.invoke('plan.get', { threadId: FIRST.id })) as { data: { plan: { id: string } } };
    await act(async () => void (await bridge.invoke('plan.dismiss', { threadId: FIRST.id, planId: data.plan.id })));
    expect(standing()).toHaveTextContent(en.botStateWaiting);
    await user.click(button);
    await screen.findByText(MADE);
    await waitFor(() => expect(standing()).toHaveTextContent(en.botStateThinking));
    expect(screen.getByText(MADE)).toBeVisible();
    await user.click(screen.getByRole('button', { name: en.godUndo }));
    await screen.findByText(en.godNeverUndone);
    expect(standing()).toHaveTextContent(en.botStateThinking);
  });

  it('goes when the rule is taken away in Settings, and stays when another one is', async () => {
    const { bridge, user, button } = await never();
    await user.click(button);
    await screen.findByText(MADE);
    const [rule] = (await rules(bridge)) as [{ id: string }];
    await act(async () => void (await removeAllowRule(bridge, 'another')));
    expect(screen.getByText(MADE)).toBeVisible();
    await act(async () => void (await removeAllowRule(bridge, rule.id)));
    expect(screen.queryByText(MADE)).toBeNull();
    expect(screen.queryByText(en.godNeverUndone)).toBeNull();
  });
});
