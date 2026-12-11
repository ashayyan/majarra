import { runEngineContract } from './contract/engine-contract.js';
import { fakeCodex } from './codex/harness.js';

// Real child processes: Node playing `codex app-server` over stdio JSON-RPC (test/fixtures/codex),
// with message shapes from the protocol's generated bindings.
runEngineContract('CodexEngine (scripted app-server)', () => fakeCodex().engine, {
  plain: 'plain',
  toolCall: 'tool_call',
  approval: 'approval',
  error: 'error',
  slow: 'slow',
});
