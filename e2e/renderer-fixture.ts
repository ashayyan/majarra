import { cpSync, existsSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// main.ts loads the renderer from apps/desktop/renderer/dist when unpackaged.
// Until the real shell (P0-F1) is built there, stand in a minimal static page so the
// launch smoke still exercises main, the protocol handler, CSP and the preload bridge.
// When a real build exists it is used untouched.
const here = path.dirname(fileURLToPath(import.meta.url));
const rendererDist = path.resolve(here, '..', 'apps', 'desktop', 'renderer', 'dist');
const marker = path.join(rendererDist, '.e2e-fixture');

export function useRealOrFixtureRenderer(): 'shell' | 'fixture' {
  if (existsSync(path.join(rendererDist, 'index.html')) && !existsSync(marker)) return 'shell';
  cpSync(path.join(here, 'fixtures', 'renderer'), rendererDist, { recursive: true });
  writeFileSync(marker, 'Copied by e2e/renderer-fixture.ts; removed after the run.\n');
  return 'fixture';
}

export function removeFixtureRenderer(): void {
  if (existsSync(marker)) rmSync(rendererDist, { recursive: true, force: true });
}
