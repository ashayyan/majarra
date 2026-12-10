import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { engineDetectSchema } from '@majarra/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { detectInstalledClaude } from '../../src/engines/claude/detect-claude.js';

const FAKE = fileURLToPath(new URL('../fixtures/claude/fake-claude.mjs', import.meta.url));
const isWin = process.platform === 'win32';

let bin = '';
let home = '';
beforeEach(() => {
  bin = mkdtempSync(path.join(tmpdir(), 'majarra-bin-'));
  home = mkdtempSync(path.join(tmpdir(), 'majarra-home-'));
});
afterEach(() => {
  rmSync(bin, { recursive: true, force: true });
  rmSync(home, { recursive: true, force: true });
});

/** Install the fake CLI the way npm does on this OS: a claude.cmd shim on Windows, an executable elsewhere. */
function installFake(): void {
  if (isWin) {
    writeFileSync(path.join(bin, 'fake-claude.mjs'), `import(${JSON.stringify(`file:///${FAKE.replace(/\\/g, '/')}`)});\n`);
    writeFileSync(
      path.join(bin, 'claude.cmd'),
      ['@ECHO off', 'SETLOCAL', 'SET dp0=%~dp0', '"node"  "%dp0%\\fake-claude.mjs" %*'].join('\r\n'),
    );
  } else {
    const file = path.join(bin, 'claude');
    writeFileSync(file, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(FAKE)} "$@"\n`);
    chmodSync(file, 0o755);
  }
}

function env(extra: Record<string, string> = {}): Record<string, string> {
  // Only our bin dir and node's dir, so a real claude on the runner is never found.
  const PATH = [bin, path.dirname(process.execPath)].join(path.delimiter);
  return { PATH, HOME: home, USERPROFILE: home, SystemRoot: process.env.SystemRoot ?? '', ...extra };
}

describe('detectInstalledClaude (fake PATH)', () => {
  it('not_installed when claude is on neither PATH nor ~/.local/bin', async () => {
    await expect(detectInstalledClaude({ env: env(), homedir: home })).resolves.toEqual({ state: 'not_installed' });
  });

  it('ready with the version when the CLI reports loggedIn', async () => {
    installFake();
    await expect(detectInstalledClaude({ env: env({ FAKE_CLAUDE_AUTH: 'in' }), homedir: home })).resolves.toEqual({
      state: 'ready',
      version: '2.1.337',
    });
  });

  it('signed_out when the CLI reports loggedIn false', async () => {
    installFake();
    await expect(detectInstalledClaude({ env: env({ FAKE_CLAUDE_AUTH: 'out' }), homedir: home })).resolves.toEqual({
      state: 'signed_out',
      version: '2.1.337',
    });
  });

  it('unsupported_version when the CLI has no auth status command', async () => {
    installFake();
    await expect(detectInstalledClaude({ env: env({ FAKE_CLAUDE_AUTH: 'unknown' }), homedir: home })).resolves.toEqual({
      state: 'unsupported_version',
      version: '2.1.337',
    });
  });

  it('returns only state and version, never account details from the CLI', async () => {
    installFake();
    const result = await detectInstalledClaude({ env: env({ FAKE_CLAUDE_AUTH: 'in' }), homedir: home });
    expect(engineDetectSchema.safeParse(result).success).toBe(true);
    expect(JSON.stringify(result)).not.toMatch(/example\.com|\.claude|claude\.ai/);
  });
});
