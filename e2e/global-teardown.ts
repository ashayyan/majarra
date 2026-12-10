import { removeFixtureRenderer } from './renderer-fixture.js';

export default function globalTeardown(): void {
  removeFixtureRenderer();
}
