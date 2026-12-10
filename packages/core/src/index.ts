export const PACKAGE_NAME = '@majarra/core';

export { FAKE_SCRIPTS, FakeEngine, type FakeEngineOptions, type FakeScript, type FakeStep } from './engines/fake-engine.js';
export {
  CANCEL_DEADLINE_MS,
  EngineInputError,
  type EngineAdapter,
  type EngineInputErrorCode,
  type EngineRunRequest,
} from './engines/types.js';
export * from './store/index.js';
