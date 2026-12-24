/** What a goal's own turns look like in its chat: main writes them for the bot, so the person reads less. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ChatView } from '../src/chat/ChatView';
import { goalTurn, withoutGoalBlocks } from '../src/chat/goalTurns';
import en from '../src/i18n/en.json';
import { createMockBridge, SAMPLE_THREADS } from '../src/mockBridge';

const THREAD = SAMPLE_THREADS[0] as (typeof SAMPLE_THREADS)[number];
const PLAN = 'Goal: Put Northlight online\nwith a contact page\n\nWork this goal to the end. First, break it into at most 12 steps in order. Each step needs evidence.\nReply with the plan only.';
const STEP = 'Goal: Put Northlight online\nStep 2 of 6: Build the pages\nIt counts as done when site/index.html is there; I check that myself.\n\nDo the work now.';

describe("a goal's turns", () => {
  it('are told apart by the words main writes them with', () => {
    expect(goalTurn(PLAN)).toEqual({ kind: 'plan', goal: 'Put Northlight online\nwith a contact page' });
    expect(goalTurn(STEP)).toEqual({ kind: 'step', n: '2', total: '6', title: 'Build the pages' });
    for (const mine of ['Goal: sell more', 'Goal: x\nStep one is easy', 'Work this goal to the end.', '']) expect(goalTurn(mine)).toBeNull();
    // Main's words, held to: if they change there, this must follow.
    const protocol = readFileSync(join(process.cwd(), '../../../packages/core/src/jobs/job-protocol.ts'), 'utf8');
    for (const words of ['`Goal: ${goal}`', '`Goal: ${input.goal}`', '`Work this goal to the end. ', '`Step ${input.position + 1} of ${input.total}: ${input.title}`', '`It counts as done when ', '```majarra-plan', '```majarra-done', 'majarra-blocked']) {
      expect(protocol, words).toContain(words);
    }
  });

  it("leave out the bot's note to Majarra, while it streams too", () => {
    expect(withoutGoalBlocks('The pages are up.\n\n```majarra-done\n{}\n```')).toBe('The pages are up.');
    expect(withoutGoalBlocks('Here is the plan.\n```majarra-plan\n[{"title": "Desi')).toBe('Here is the plan.');
    expect(withoutGoalBlocks('```majarra-blocked\n{}\n```')).toBe('');
    expect(withoutGoalBlocks('```js\nmajarra-done\n```')).toBe('```js\nmajarra-done\n```');
  });

  it('show as the goal in a bubble and each step as a quiet line', async () => {
    const bridge = createMockBridge({
      threads: SAMPLE_THREADS,
      messages: {
        [THREAD.id]: [
          { role: 'user', text: PLAN },
          { role: 'assistant', text: 'Six steps.\n\n```majarra-plan\n[]\n```' },
          { role: 'user', text: PLAN },
          { role: 'assistant', text: '```majarra-plan\n[]\n```' },
          { role: 'user', text: STEP },
          { role: 'assistant', text: 'The pages are up.\n\n```majarra-done\n{}\n```' },
        ],
      },
    });
    render(<ChatView bridge={bridge} threadId={THREAD.id} />);
    const log = await screen.findByRole('list', { name: en.chatMessages });
    await within(log).findByText('The pages are up.');
    expect(within(log).getAllByRole('article').map((a) => a.textContent?.replace(/\s+/g, ' ').trim())).toEqual([
      expect.stringMatching(/Put Northlight online\s?with a contact page$/),
      expect.stringMatching(/Six steps\.$/),
      expect.stringMatching(/The pages are up\.$/),
    ]);
    expect(log).toHaveTextContent('Step 2 of 6: Build the pages');
    expect(log).not.toHaveTextContent(/majarra-|Work this goal|It counts as done/);
    // Nothing here is a message to say again in other words: main wrote it.
    expect(within(log).queryByRole('button', { name: en.chatEditOne })).toBeNull();
  });
});

describe('a goal from a new chat', () => {
  it('starts the chat and the goal in one Send, and the starters give way to the goal', async () => {
    const mock = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' });
    const invoke = vi.fn(mock.invoke);
    const onThreadCreated = vi.fn();
    const user = userEvent.setup();
    render(<ChatView bridge={{ ...mock, invoke }} threadId={null} onThreadCreated={onThreadCreated} />);
    await user.click(await screen.findByRole('button', { name: en.agentsGoalMode }));
    const box = screen.getByRole('textbox', { name: en.chatPromptLabel });
    await user.type(box, 'Put Northlight online');
    await user.click(screen.getByRole('button', { name: en.agentsGoalSend }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('job.start', { threadId: expect.any(String), goal: 'Put Northlight online', persist: true }));
    const started = invoke.mock.calls.find(([c]) => c === 'job.start')?.[1] as { threadId: string };
    expect(onThreadCreated).toHaveBeenCalledWith(started.threadId);
    expect(invoke.mock.calls.filter(([c]) => c === 'thread.send')).toHaveLength(0);
    await waitFor(() => expect(box).toHaveValue(''));
    expect(await screen.findByText('Put Northlight online', { selector: '.msg *, .msg' })).toBeInTheDocument();
    expect(document.querySelector('.chat-empty')).toBeNull();
  });
});
