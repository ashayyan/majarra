import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/App';
import type { MajarraBridge, ThreadSummary } from '../src/bridge';
import { ChatView } from '../src/chat/ChatView';
import { createMockBridge, SAMPLE_THREADS } from '../src/mockBridge';
import en from '../src/i18n/en.json';

vi.mock('../src/chat/ready', () => ({ CHAT_READY: true }));

const THREAD = SAMPLE_THREADS[1] as ThreadSummary;
const ANSWER = 'It keeps the old prices because your notes name them. Nothing in the chat changed.';

function setup(answers: Record<string, () => unknown> = {}) {
  const mock = createMockBridge({ threads: SAMPLE_THREADS.map((t) => ({ ...t })), reply: 'manual' });
  const calls: { channel: string; payload: unknown }[] = [];
  const invoke = ((channel: string, payload: unknown) => {
    calls.push({ channel, payload });
    const own = answers[channel]?.();
    return own === undefined ? mock.invoke(channel as never, payload as never) : Promise.resolve(own);
  }) as MajarraBridge['invoke'];
  return { bridge: { ...mock, invoke } as MajarraBridge, mock, asked: (channel: string) => calls.filter((c) => c.channel === channel).map((c) => c.payload) };
}
async function open(answers?: Record<string, () => unknown>) {
  const at = setup(answers);
  const view = render(<ChatView bridge={at.bridge} threadId={THREAD.id} />);
  const user = userEvent.setup();
  const box = await screen.findByRole('textbox', { name: en.chatPromptLabel });
  return { ...at, ...view, user, box };
}
const question = () => screen.findByRole('textbox', { name: en.chatSideBox });

describe('a question on the side', () => {
  it('opens from /side with its words, answers beside the chat, and leaves the chat alone', async () => {
    const { user, box, asked } = await open();
    await user.type(box, '/side Why these prices?{Enter}');
    expect(await screen.findByText(ANSWER)).toBeInTheDocument();
    expect(asked('side.ask')).toEqual([{ threadId: THREAD.id, sideId: null, text: 'Why these prices?' }]);
    expect(asked('thread.send')).toEqual([]);
    expect(asked('run.cancel')).toEqual([]);
    expect(box).toHaveValue('');
  });

  it('opens from the plus menu with its box ready, and asks more in the same one', async () => {
    const { user, asked } = await open();
    await user.click(screen.getByRole('button', { name: en.chatPlusMenu }));
    await user.click(screen.getByRole('menuitem', { name: new RegExp(en.chatSideOpen) }));
    const box = await question();
    await waitFor(() => expect(box).toHaveFocus());
    await user.type(box, 'One{Enter}');
    await screen.findByText(ANSWER);
    await waitFor(() => expect(screen.getByRole('button', { name: en.chatSideAsk })).toBeInTheDocument());
    await user.type(box, 'Two{Enter}');
    await waitFor(() => expect(asked('side.ask')).toHaveLength(2));
    expect(asked('side.ask')[1]).toMatchObject({ text: 'Two', sideId: expect.any(String) as string });
  });

  it('puts an answer in the message box and sends nothing', async () => {
    const { user, box, asked } = await open();
    await user.type(box, '/side Why?{Enter}');
    const side = await question();
    await waitFor(() => expect(side).toHaveFocus());
    await user.type(box, 'Fix it');
    await user.click(await screen.findByRole('button', { name: en.chatSideAdd }));
    expect(box).toHaveValue(`Fix it\n\n${ANSWER}`);
    expect(asked('thread.send')).toEqual([]);
  });

  it('keeps its answer while another tab, or another chat, is on show', async () => {
    const at = setup();
    const user = userEvent.setup();
    render(<App bridge={at.bridge} />);
    const pick = async (title: string) => user.click((await screen.findAllByText(title)).find((el) => el.closest('.thread-pick')) as HTMLElement);
    await pick(THREAD.title);
    await user.type(await screen.findByRole('textbox', { name: en.chatPromptLabel }), '/side Why?{Enter}');
    await screen.findByText(ANSWER);
    await pick((SAMPLE_THREADS[2] as ThreadSummary).title);
    await waitFor(() => expect(screen.queryByText(ANSWER)).not.toBeInTheDocument());
    await pick(THREAD.title);
    expect(await screen.findByText(ANSWER)).toBeInTheDocument();
    expect(at.asked('side.close')).toEqual([]);
  });

  it.each([
    ['ENGINE', en.chatSideEngine],
    ['CAP', en.chatSideCap],
    ['TWO_OPEN', en.chatSideTwo],
  ])('says why there is no answer (%s), and keeps the question', async (refused, words) => {
    const { user, box } = await open({ 'side.ask': () => ({ ok: true, data: { refused } }) });
    await user.type(box, '/side Why?{Enter}');
    expect(await screen.findByText(words)).toBeInTheDocument();
    expect(await question()).toHaveValue('Why?');
  });

  it('ends for good when it is closed', async () => {
    const { user, box, asked } = await open();
    await user.type(box, '/side Why?{Enter}');
    await screen.findByText(ANSWER);
    await user.click(screen.getByRole('button', { name: en.chatSideClose }));
    expect(screen.queryByText(ANSWER)).not.toBeInTheDocument();
    expect(asked('side.close')).toHaveLength(1);
    await waitFor(() => expect(box).toHaveFocus());
  });
});
