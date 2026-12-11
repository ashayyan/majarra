import { EngineRouter } from '../src/engines/engine-router.js';
import { FakeEngine } from '../src/engines/fake-engine.js';
import { runEngineContract } from './contract/engine-contract.js';

// The router must keep every stream rule of the engine it hands the run to.
runEngineContract('EngineRouter (FakeEngine behind it)', () => new EngineRouter({ defaultEngine: 'fake', engines: { fake: () => new FakeEngine() } }), {
  plain: 'plain',
  toolCall: 'tool_call',
  approval: 'approval',
  error: 'error',
  slow: 'slow',
});
