import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { API_SPEC_MAX_BYTES, readApiPlugin, type ApiPlugin } from '@majarra/core';

/**
 * P12-K3: plain API plugins, one JSON file each in `dataDir/api-plugins/`:
 * `{ "slug": "weather", "spec": { ...OpenAPI 3... }, "auth": { "kind": "header", "header": "X-Api-Key", "secretLabel": "weather" } }`.
 * Read when the app starts. A file that cannot be used is skipped and logged by name and reason,
 * never by content. The key itself is never in the file: `secretLabel` names a vault item.
 */

export const API_PLUGIN_DIR = 'api-plugins';
export const API_PLUGINS_MAX = 20;

export type PluginSkip = { readonly file: string; readonly reason: string };

export function loadApiPlugins(dataDir: string, onSkip: (skip: PluginSkip) => void = () => undefined): ApiPlugin[] {
  const dir = path.join(dataDir, API_PLUGIN_DIR);
  let names: string[];
  try {
    names = readdirSync(dir).filter((n) => n.endsWith('.json')).sort();
  } catch {
    return [];
  }
  const plugins: ApiPlugin[] = [];
  for (const file of names) {
    if (plugins.length >= API_PLUGINS_MAX) {
      onSkip({ file, reason: 'too-many' });
      continue;
    }
    try {
      const full = path.join(dir, file);
      if (statSync(full).size > API_SPEC_MAX_BYTES) {
        onSkip({ file, reason: 'too-big' });
        continue;
      }
      const raw: unknown = JSON.parse(readFileSync(full, 'utf8'));
      const record = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
      const plugin = readApiPlugin({
        slug: typeof record.slug === 'string' ? record.slug : '',
        spec: record.spec,
        ...(typeof record.auth === 'object' && record.auth !== null && { auth: record.auth as never }),
      });
      if (plugins.some((p) => p.slug === plugin.slug)) {
        onSkip({ file, reason: 'same-name' });
        continue;
      }
      plugins.push(plugin);
    } catch (error) {
      onSkip({ file, reason: error instanceof SyntaxError ? 'not-json' : 'unusable' });
    }
  }
  return plugins;
}
