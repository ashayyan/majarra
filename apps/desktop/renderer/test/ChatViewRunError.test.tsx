import { describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ChatView } from '../src/chat/ChatView';
import type { ThreadSummary } from '../src/bridge';
import { createMockBridge, SAMPLE_THREADS, type MockBridge } from '../src/mockBridge';
import en from '../src/i18n/en.json';

// run-error-messages: a chat whose last run failed says why again when it is opened later, in
// the same plain words the chat used when it happened, never the engine's own text.

const THREAD = SAMPLE_THREADS[0] as ThreadSummary;

function open(bridge: MockBridge) {
  return render(
    <ChatView bridge={bridge} threadId={THREAD.id} />,
  );
}

describe('ChatView: a chat whose last run failed (run-error-messages)', () => {
  it('shows the "sign in again" message on opening', async () => {
    const bridge = createMockBridge({
      threads: SAMPLE_THREADS,
      messages: { [THREAD.id]: [{ role: 'user', text: 'Hello' }] },
      runErrors: { [THREAD.id]: { code: 'AUTH_REQUIRED', kept: false } },
      reply: 'manual',
    });
    open(bridge);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(en.runErrAuth);
    expect(alert).not.toHaveTextContent(en.runErrKept);
    expect(document.body).not.toHaveTextContent('OAuth');
  });

  it('says the partial reply is kept when the failed run left text', async () => {
    const bridge = createMockBridge({
      threads: SAMPLE_THREADS,
      messages: { [THREAD.id]: [{ role: 'user', text: 'hello' }, { role: 'assistant', text: 'One moment…' }] },
      runErrors: { [THREAD.id]: { code: 'NETWORK', kept: true } },
      reply: 'manual',
    });
    open(bridge);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(en.runErrNetwork);
    expect(alert).toHaveTextContent(en.runErrKept);
  });

  it('shows nothing for a chat whose last run did not fail', async () => {
    const bridge = createMockBridge({
      threads: SAMPLE_THREADS,
      messages: { [THREAD.id]: [{ role: 'user', text: 'hello' }, { role: 'assistant', text: 'Hello' }] },
      reply: 'manual',
    });
    open(bridge);
    await screen.findByRole('list', { name: en.chatMessages });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('a run that fails shows the same message again after the chat is closed and reopened', async () => {
    const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'demoFail', stepMs: 2 });
    const first = open(bridge);
    const user = userEvent.setup();
    const box = await screen.findByRole('textbox', { name: en.chatPromptLabel });
    await user.click(box);
    await user.keyboard('Read the roadmap{Enter}');
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(en.runErrNetwork));
    first.unmount();

    open(bridge);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(en.runErrNetwork);
    expect(alert).toHaveTextContent(en.runErrKept);
    expect(document.body).not.toHaveTextContent('ECONNRESET');
  });
});
