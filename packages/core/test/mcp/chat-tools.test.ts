import { describe, expect, it } from 'vitest';
import type { ServedTools } from '../../src/browser/browser-tools.js';
import { ChatToolChoices, withChatToolChoices } from '../../src/mcp/chat-tools.js';

const signal = new AbortController().signal;
const apps: ServedTools = {
  list: async () => [
    { name: 'notion__search', description: 'n', inputSchema: {} },
    { name: 'linear__issues', description: 'l', inputSchema: {} },
  ],
  call: async (name) => ({ text: `ran ${name}`, isError: false }),
};
const ownerOf = (name: string) => (name.startsWith('notion') ? 'c-notion' : name.startsWith('linear') ? 'c-linear' : null);

describe('a chat turning connected apps off', () => {
  it('hides and refuses an app this chat turned off, and only for this chat', async () => {
    const choices = new ChatToolChoices();
    choices.set('t1', ['c-notion']);
    const tools = withChatToolChoices(apps, choices, ownerOf);
    expect((await tools.list({ threadId: 't1' })).map((t) => t.name)).toEqual(['linear__issues']);
    expect((await tools.list({ threadId: 't2' })).map((t) => t.name)).toEqual(['notion__search', 'linear__issues']);
    expect(await tools.call('notion__search', {}, signal, { threadId: 't1' })).toMatchObject({ isError: true });
    expect(await tools.call('notion__search', {}, signal, { threadId: 't2' })).toEqual({ text: 'ran notion__search', isError: false });
  });

  it('a call with no chat sees every app; an empty list forgets the chat', async () => {
    const choices = new ChatToolChoices();
    choices.set('t1', ['c-linear']);
    const tools = withChatToolChoices(apps, choices, ownerOf);
    expect(await tools.list({})).toHaveLength(2);
    choices.set('t1', []);
    expect(choices.off('t1').size).toBe(0);
  });

  it('keeps at most the given number of chats, the oldest going first', () => {
    const choices = new ChatToolChoices({ maxChats: 2 });
    choices.set('a', ['x']);
    choices.set('b', ['x']);
    choices.set('c', ['x']);
    expect(choices.off('a').size).toBe(0);
    expect(choices.off('c').has('x')).toBe(true);
  });
});
