import { useRealOrFixtureRenderer } from './renderer-fixture.js';

export default function globalSetup(): void {
  const kind = useRealOrFixtureRenderer();
  process.env['MAJARRA_E2E_RENDERER'] = kind;
  process.stdout.write(`[e2e] renderer under test: ${kind}\n`);
}
