#!/usr/bin/env node
/**
 * P12-B3: prints the exact size and SHA-256 of every speech model file listed in
 * packages/core/src/voice/models.ts, as lines to paste into VOICE_PINS there.
 *
 * Run it on a machine that can reach huggingface.co (the build sandbox cannot):
 *   node scripts/voice/pin-models.mjs
 * Each file is streamed and hashed, never kept. A file that is missing (404) or redirected off
 * Hugging Face stops the script, so a wrong file name cannot be pinned by mistake.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';

const source = readFileSync(fileURLToPath(new URL('../../packages/core/src/voice/models.ts', import.meta.url)), 'utf8');
const files = [...source.matchAll(/file\('(?:encoder|decoder|tokens|data)', '([^']+)', '([^']+)'\)/g)].map((m) => ({
  repo: m[1],
  name: m[2],
}));
if (files.length === 0) {
  process.stderr.write('No model files found in models.ts\n');
  process.exit(1);
}

const allowed = (host) => {
  const h = host.toLowerCase();
  return h === 'huggingface.co' || h.endsWith('.huggingface.co') || h === 'hf.co' || h.endsWith('.hf.co');
};

async function pin({ repo, name }) {
  let url = new URL(`https://huggingface.co/${repo}/resolve/main/${name}`);
  for (let hop = 0; hop <= 3; hop++) {
    const response = await globalThis.fetch(url, { redirect: 'manual' });
    if (response.status >= 300 && response.status < 400) {
      const next = new URL(response.headers.get('location') ?? '', url);
      if (next.protocol !== 'https:' || !allowed(next.hostname)) throw new Error(`${repo}/${name}: redirected off Hugging Face`);
      url = next;
      continue;
    }
    if (!response.ok || response.body === null) throw new Error(`${repo}/${name}: HTTP ${response.status}`);
    const hash = createHash('sha256');
    let bytes = 0;
    for await (const chunk of response.body) {
      hash.update(chunk);
      bytes += chunk.byteLength;
    }
    return { bytes, sha256: hash.digest('hex') };
  }
  throw new Error(`${repo}/${name}: too many redirects`);
}

for (const f of files) {
  const { bytes, sha256 } = await pin(f);
  process.stdout.write(`  '${f.repo}/${f.name}': { bytes: ${bytes}, sha256: '${sha256}' },\n`);
}
