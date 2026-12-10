import { FakeEngine } from '../src/engines/fake-engine.js';
import { runEngineContract } from './contract/engine-contract.js';

runEngineContract('FakeEngine', () => new FakeEngine(), {
  plain: 'plain',
  toolCall: 'tool_call',
  approval: 'approval',
  error: 'error',
  slow: 'slow',
});
