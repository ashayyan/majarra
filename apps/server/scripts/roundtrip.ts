// CI round trip against a server the installer set up on this machine (P10-B5): pair with the
// printed text, save a key, push a routine for a model server on that machine (a stand-in for
// Ollama on 127.0.0.1:11434), wait for its scheduled run, run it once more by hand, then unpair.
import http from 'node:http';
import process from 'node:process';
import { createOwnServerClient, generateDeviceKey, pairWithOwnServer, parsePairingText } from '@majarra/core';

const REPLY = 'hello from your own server';
const KEY = process.env['ROUNDTRIP_KEY'] ?? `sk-${'r0undTrip'.repeat(5)}`;

const fail = (message: string): never => {
  process.stderr.write(`roundtrip: ${message}\n`);
  process.exit(1);
};
const step = (message: string): void => {
  process.stdout.write(`roundtrip: ${message}\n`);
};
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function fakeOllama(): Promise<http.Server> {
  const server = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      if (req.method !== 'POST') {
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ object: 'list', data: [] }));
        return;
      }
      const base = { id: 'chatcmpl-ci', object: 'chat.completion.chunk', created: 1765540000, model: 'qwen3:8b' };
      const line = (choices: unknown[], extra: Record<string, unknown> = {}): string => `data: ${JSON.stringify({ ...base, choices, ...extra })}\n\n`;
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(
        line([{ index: 0, delta: { role: 'assistant', content: REPLY }, finish_reason: null }]) +
          line([{ index: 0, delta: {}, finish_reason: 'stop' }]) +
          line([], { usage: { prompt_tokens: 12, completion_tokens: 6, total_tokens: 18 } }) +
          'data: [DONE]\n\n',
      );
    });
  });
  return new Promise((resolve) => server.listen(11434, '127.0.0.1', () => resolve(server)));
}

async function main(): Promise<void> {
  const text = process.argv[2] ?? fail('pass the pairing text');
  const info = parsePairingText(text) ?? fail('not a pairing text');
  const ollama = await fakeOllama();
  const device = generateDeviceKey();
  const { deviceId, version } = await pairWithOwnServer(info, { name: 'CI', publicKey: device.publicKey });
  step(`paired with server ${version}`);
  const client = createOwnServerClient({ ...info, deviceId, privateKeyPem: device.privateKeyPem });

  await client.putKey('openai', KEY);
  if (!(await client.status()).keys.includes('openai')) fail('the key was not kept');
  step('key saved');

  const at = new Date(Math.ceil((Date.now() + 70_000) / 1000) * 1000).toISOString();
  const { id } = await client.pushRoutine({
    bot: { name: 'CI bot', engine: 'ollama', model: 'qwen3:8b' },
    routine: { name: 'CI routine', prompt: 'Say hello', schedule: { kind: 'once', at }, timezone: 'UTC' },
  });
  step(`routine pushed for ${at}`);

  const deadline = Date.now() + 4 * 60_000;
  for (;;) {
    const routine = (await client.status()).routines.find((r) => r.id === id);
    const run = routine?.lastRun;
    if (run && run.status !== 'queued' && run.status !== 'running') {
      if (run.status !== 'done') fail(`scheduled run ended ${run.status} ${run.errorCode ?? ''}`);
      // Status leaves the reply out; the routine's runs carry it.
      const reply = (await client.runs(id)).find((r) => r.id === run.id)?.reply;
      if (reply !== REPLY) fail(`scheduled run replied ${JSON.stringify(reply)}`);
      break;
    }
    if (Date.now() > deadline) fail('the scheduled run never came');
    await sleep(5000);
  }
  step('scheduled run done with the reply');

  const { runId } = await client.runNow(id);
  for (let i = 0; ; i += 1) {
    const run = (await client.runs(id)).find((r) => r.id === runId);
    if (run?.status === 'done') break;
    if (i > 30) fail('the run now never finished');
    await sleep(1000);
  }
  step('run now done');

  await client.unpair();
  try {
    await client.status();
    fail('the server still answers an unpaired device');
  } catch (error) {
    if ((error as { code?: string }).code !== 'UNKNOWN_DEVICE') throw error;
  }
  step('unpaired');
  ollama.close();
}

main().catch((error: unknown) => fail(error instanceof Error ? `${error.name}: ${error.message}` : 'failed'));
