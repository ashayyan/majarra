/** The bridge's tools for a chat that only plans, or that answers a side question. */
import { describe, expect, it } from 'vitest';
import type { BridgeTools } from '../../src/mcp/mcp-bridge.js';
import { withPlanGate } from '../../src/mcp/plan-gate.js';
import type { EngineAccess } from '../../src/engines/types.js';

const NAMES = ['boards__look', 'boards__draw', 'memory'];
const called: string[] = [];
const tools: BridgeTools = {
  list: () => Promise.resolve(NAMES.map((name) => ({ name, description: name, inputSchema: { type: 'object' as const } }))),
  call: (name) => {
    called.push(name);
    return Promise.resolve({ text: 'ran', isError: false });
  },
};
const gate = (accessOf: (id: string) => EngineAccess | undefined) => withPlanGate(tools, { accessOf, readOnly: (name) => name === 'boards__look' });
const signal = new AbortController().signal;
const names = async (g: BridgeTools, threadId?: string) => (await g.list(threadId === undefined ? {} : { threadId })).map((t) => t.name);

describe('withPlanGate', () => {
  it('shows and runs only sure reads while the chat plans, and tells the engine why', async () => {
    called.length = 0;
    const g = gate((id) => (id === 'plan' ? 'read' : id === 'side' ? 'none' : undefined));
    expect(await names(g, 'plan')).toEqual(['boards__look']);
    expect(await names(g, 'side')).toEqual([]);
    expect(await names(g, 'chat')).toEqual(NAMES);
    expect(await names(g)).toEqual(NAMES);
    expect(await g.call('boards__draw', {}, signal, { threadId: 'plan' })).toMatchObject({ isError: true, text: expect.stringContaining('only making a plan') });
    expect((await g.call('boards__look', {}, signal, { threadId: 'side' })).isError).toBe(true);
    expect((await g.call('boards__look', {}, signal, { threadId: 'plan' })).text).toBe('ran');
    expect((await g.call('boards__draw', {}, signal, { threadId: 'chat' })).text).toBe('ran');
    expect(called).toEqual(['boards__look', 'boards__draw']);
  });

  it('opens nothing when it cannot be told what the chat may do', async () => {
    const g = gate(() => {
      throw new Error('store gone');
    });
    expect(await names(g, 'chat')).toEqual([]);
    expect((await g.call('boards__look', {}, signal, { threadId: 'chat' })).isError).toBe(true);
  });
});
