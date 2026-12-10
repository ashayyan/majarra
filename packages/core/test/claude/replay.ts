import { fileURLToPath } from 'node:url';
import { ClaudeAdapter, type ClaudeAdapterOptions } from '../../src/engines/claude/claude-adapter.js';

/** Node script that replays recorded Claude Code streams over the real stdio protocol. */
export const REPLAY = fileURLToPath(new URL('../fixtures/claude/replay-claude.mjs', import.meta.url));

export const replayAdapter = (options: Partial<ClaudeAdapterOptions> = {}): ClaudeAdapter =>
  new ClaudeAdapter({
    command: process.execPath,
    commandPrefixArgs: [REPLAY],
    mcpConfig: '{"mcpServers":{}}',
    tools: ['Read', 'Bash'],
    ...options,
  });
