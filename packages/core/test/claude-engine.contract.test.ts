import { runEngineContract } from './contract/engine-contract.js';
import { replayAdapter } from './claude/replay.js';

// Real child processes: Node replaying recorded Claude Code 2.1.337 streams (test/fixtures/claude).
runEngineContract('ClaudeAdapter (recorded Claude Code streams)', () => replayAdapter(), {
  plain: 'plain',
  toolCall: 'tool_call',
  approval: 'approval',
  error: 'error',
  slow: 'slow',
});

// Same suite with --include-partial-messages streams (P1.5-B2): text arrives as stream_event deltas.
runEngineContract('ClaudeAdapter (partial-message streams)', () => replayAdapter(), {
  plain: 'partial',
  toolCall: 'partial',
  approval: 'approval',
  error: 'error',
  slow: 'slow',
});
