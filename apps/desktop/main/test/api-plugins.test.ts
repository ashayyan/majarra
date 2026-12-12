import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { API_PLUGIN_DIR, loadApiPlugins, type PluginSkip } from '../src/api-plugins.js';

const SPEC = {
  openapi: '3.1.0',
  info: { title: 'Weather' },
  servers: [{ url: 'https://api.weather.example' }],
  paths: { '/now': { get: { operationId: 'now' } } },
};

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function dataDir(files: Record<string, string>): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'majarra-api-'));
  dirs.push(dir);
  mkdirSync(path.join(dir, API_PLUGIN_DIR));
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(dir, API_PLUGIN_DIR, name), text);
  return dir;
}

describe('loadApiPlugins (P12-K3)', () => {
  it('reads each usable file and skips the rest with a reason, never their content', () => {
    const skips: PluginSkip[] = [];
    const dir = dataDir({
      'a.json': JSON.stringify({ slug: 'weather', spec: SPEC, auth: { kind: 'bearer', secretLabel: 'weather' } }),
      'b.json': '{ not json',
      'c.json': JSON.stringify({ slug: 'weather', spec: SPEC }),
      'd.json': JSON.stringify({ slug: 'local', spec: { ...SPEC, servers: [{ url: 'https://localhost' }] } }),
      'notes.txt': 'ignored',
    });
    const plugins = loadApiPlugins(dir, (s) => skips.push(s));
    expect(plugins.map((p) => [p.slug, p.operations.map((o) => o.tool), p.auth?.kind])).toEqual([['weather', ['api_plugin__weather__now'], 'bearer']]);
    expect(skips).toEqual([
      { file: 'b.json', reason: 'not-json' },
      { file: 'c.json', reason: 'same-name' },
      { file: 'd.json', reason: 'unusable' },
    ]);
  });

  it('has nothing when the folder is missing', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'majarra-api-'));
    dirs.push(dir);
    expect(loadApiPlugins(dir)).toEqual([]);
  });
});
