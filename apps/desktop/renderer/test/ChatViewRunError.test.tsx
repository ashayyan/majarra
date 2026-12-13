import { describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ChatView } from '../src/chat/ChatView';
import type { ThreadSummary } from '../src/bridge';
import { I18nProvider, type Locale } from '../src/i18n';
import { createMockBridge, SAMPLE_THREADS, type MockBridge } from '../src/mockBridge';
import ar from '../src/i18n/ar.json';
import en from '../src/i18n/en.json';

// run-error-messages: a chat whose last run failed says why again when it is opened later, in
// the same plain words the chat used when it happened, never the engine's own text.

const THREAD = SAMPLE_THREADS[0] as ThreadSummary;
const STRINGS = { ar, en } as const;

function open(bridge: MockBridge, locale: Locale) {
  return render(
    <I18nProvider locale={locale}>
      <ChatView bridge={bridge} threadId={THREAD.id} />
    </I18nProvider>,
  );
}

describe('ChatView: a chat whose last run failed (run-error-messages)', () => {
  for (const locale of ['ar', 'en'] as const) {
    it(`shows the "sign in again" message on opening, in ${locale}`, async () => {
      const bridge = createMockBridge({
        threads: SAMPLE_THREADS,
        locale,
        messages: { [THREAD.id]: [{ role: 'user', text: 'Hello' }] },
        runErrors: { [THREAD.id]: { code: 'AUTH_REQUIRED', kept: false } },
        reply: 'manual',
      });
      open(bridge, locale);
      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent(STRINGS[locale].runErrAuth);
      expect(alert).not.toHaveTextContent(STRINGS[locale].runErrKept);
      expect(document.body).not.toHaveTextContent('OAuth');
    });
  }

  it('says the partial reply is kept when the failed run left text', async () => {
    const bridge = createMockBridge({
      threads: SAMPLE_THREADS,
      messages: { [THREAD.id]: [{ role: 'user', text: 'مرحبا' }, { role: 'assistant', text: 'لحظة…' }] },
      runErrors: { [THREAD.id]: { code: 'NETWORK', kept: true } },
      reply: 'manual',
    });
    open(bridge, 'ar');
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(ar.runErrNetwork);
    expect(alert).toHaveTextContent(ar.runErrKept);
  });

  it('shows nothing for a chat whose last run did not fail', async () => {
    const bridge = createMockBridge({
      threads: SAMPLE_THREADS,
      messages: { [THREAD.id]: [{ role: 'user', text: 'مرحبا' }, { role: 'assistant', text: 'أهلًا' }] },
      reply: 'manual',
    });
    open(bridge, 'ar');
    await screen.findByRole('list', { name: 'الرسائل' });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('a run that fails shows the same message again after the chat is closed and reopened', async () => {
    const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'demoFail', stepMs: 2 });
    const first = open(bridge, 'en');
    const user = userEvent.setup();
    const box = await screen.findByRole('textbox', { name: en.chatPromptLabel });
    await user.click(box);
    await user.keyboard('Read the roadmap{Enter}');
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(en.runErrNetwork));
    first.unmount();

    open(bridge, 'en');
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(en.runErrNetwork);
    expect(alert).toHaveTextContent(en.runErrKept);
    expect(document.body).not.toHaveTextContent('ECONNRESET');
  });
});
