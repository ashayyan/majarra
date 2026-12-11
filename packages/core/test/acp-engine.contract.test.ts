import { runEngineContract } from './contract/engine-contract.js';
import { fakeAcpEngine } from './acp/fake-acp.js';

// Real child process: a Node script speaking ACP v1 over stdio (test/fixtures/acp/fake-acp-agent.mjs),
// with the same suite the Claude adapter and FakeEngine pass.
runEngineContract('AcpEngine (scripted ACP agent)', () => fakeAcpEngine(), {
  plain: 'plain',
  toolCall: 'tool_call',
  approval: 'approval',
  error: 'error',
  slow: 'slow',
});
