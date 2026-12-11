import { fileURLToPath } from 'node:url';
import { ClaudeAdapter, type ClaudeAdapterOptions } from '../../src/engines/claude/claude-adapter.js';

/** Node script that replays recorded Claude Code streams over the real stdio protocol. */
export const REPLAY = fileURLToPath(new URL('../fixtures/claude/replay-claude.mjs', import.meta.url));

const made = new Set<ClaudeAdapter>();

export const replayAdapter = (options: Partial<ClaudeAdapterOptions> = {}): ClaudeAdapter => {
  const adapter = new ClaudeAdapter({
    command: process.execPath,
    commandPrefixArgs: [REPLAY],
    mcpConfig: '{"mcpServers":{}}',
    tools: ['Read', 'Bash'],
    ...options,
  });
  made.add(adapter);
  return adapter;
};

/** Sessions stay warm after a turn; tests close every replay process they started. */
export async function closeReplayAdapters(): Promise<void> {
  const adapters = [...made];
  made.clear();
  await Promise.all(adapters.map((a) => a.closeAll()));
}
