import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { BoardStore, BoardTools, withBoardTools } from '../../src/boards/index.js';
import { startMcpBridge, type McpBridge } from '../../src/mcp/mcp-bridge.js';
import { createRedactor } from '../../src/secrets/redact.js';
import { BotStore, ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';

/** The board tools over the real bridge: the token says which chat draws, and so which bot. */
let db: DatabaseSync;
let store: BoardStore;
let bridge: McpBridge;
let threadId: string;
let botId: string;

beforeEach(async () => {
  db = openDatabase(':memory:');
  runMigrations(db);
  const threads = new ThreadStore(db);
  botId = new BotStore(db).create({ name: 'Atlas', avatar: 'sky' }).id;
  threadId = threads.create({ title: 'Numbers', botId }).id;
  store = new BoardStore({ db });
  const tools = new BoardTools({ store, redactor: createRedactor(), botOf: (id) => threads.get(id)?.botId ?? null });
  bridge = await startMcpBridge({
    tools: withBoardTools({ list: () => Promise.resolve([]), call: () => Promise.resolve({ text: 'none', isError: true }) }, tools),
  });
});
afterEach(async () => {
  await bridge.close();
  db.close();
});

async function rpc(method: string, params: unknown): Promise<{ result: { isError?: boolean; tools?: { name: string }[]; content?: { text: string }[] } }> {
  const config = JSON.parse(bridge.mcpConfigFor(threadId)) as { mcpServers: { majarra: { url: string; headers: Record<string, string> } } };
  const { url, headers } = config.mcpServers.majarra;
  const response = await fetch(url, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  expect(response.status).toBe(200);
  return (await response.json()) as Awaited<ReturnType<typeof rpc>>;
}

describe('boards over the bridge', () => {
  it("a draw with one chat's token puts that chat and its bot on the tile", async () => {
    expect((await rpc('tools/list', {})).result.tools?.map((t) => t.name)).toEqual(['boards__look', 'boards__draw']);
    const content = { kind: 'data', columns: ['Month', 'Sales'], rows: [['May', 10]] };
    const drawn = await rpc('tools/call', { name: 'boards__draw', arguments: { board: 'Sales', tile: 'Revenue', content } });
    expect(drawn.result.isError).toBe(false);
    expect(store.find('Sales')?.tiles).toMatchObject([{ name: 'Revenue', content, threadId, botId }]);
    const looked = await rpc('tools/call', { name: 'boards__look', arguments: { board: 'Sales', tile: 'Revenue' } });
    expect(looked.result.content?.[0]?.text).toContain('["May",10]');
  });
});
