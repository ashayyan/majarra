import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { OWN_SERVER_PORT } from '@majarra/shared';
import { formatPairingText } from '@majarra/core';
import { openPairing } from './devices.js';
import { createOwnServer, type ServerLog } from './http-server.js';
import { createKeyFileCipher, ensureKeyFile } from './key-cipher.js';
import { openServerRuntime } from './runtime.js';
import { ensureCertificate, readCertificate, tlsFiles } from './tls.js';

declare const __MAJARRA_SERVER_VERSION__: string | undefined;
const VERSION = typeof __MAJARRA_SERVER_VERSION__ === 'string' ? __MAJARRA_SERVER_VERSION__ : '0.0.0';

const USAGE = `majarra-server ${VERSION}
  init  --data DIR                 make the key, certificate and store (once)
  run   --data DIR [--port N]      serve and run the routines
  pair  --data DIR --host HOST     print a one-time pairing text for the desktop
  version`;

export function parseArgs(argv: readonly string[]): { command: string; flags: Map<string, string> } {
  const [command = 'help', ...rest] = argv;
  const flags = new Map<string, string>();
  for (let i = 0; i < rest.length; i += 1) {
    const name = rest[i] ?? '';
    if (!name.startsWith('--')) throw new Error(`Unexpected "${name}"`);
    const value = rest[i + 1];
    if (value === undefined || value.startsWith('--')) throw new Error(`${name} needs a value`);
    flags.set(name.slice(2), value);
    i += 1;
  }
  return { command, flags };
}

const paths = (dataDir: string) => ({
  key: path.join(dataDir, 'vault.key'),
  db: path.join(dataDir, 'majarra.db'),
});

const port = (flags: Map<string, string>): number => {
  const value = Number(flags.get('port') ?? OWN_SERVER_PORT);
  if (!Number.isInteger(value) || value < 1 || value > 65_535) throw new Error('--port must be 1-65535');
  return value;
};

const stdoutLog: ServerLog = (entry) => process.stdout.write(`${JSON.stringify({ ts: new Date().toISOString(), ...entry })}\n`);

async function main(argv: readonly string[]): Promise<number> {
  const { command, flags } = parseArgs(argv);
  const dataDir = path.resolve(flags.get('data') ?? process.env['MAJARRA_DATA'] ?? '/var/lib/majarra');
  switch (command) {
    case 'version':
      process.stdout.write(`${VERSION}\n`);
      return 0;
    case 'init': {
      mkdirSync(dataDir, { recursive: true, mode: 0o700 });
      ensureKeyFile(paths(dataDir).key);
      ensureCertificate(dataDir);
      const runtime = await openServerRuntime({
        dbFile: paths(dataDir).db,
        cipher: createKeyFileCipher(paths(dataDir).key),
        schedule: false,
      });
      runtime.close();
      process.stdout.write('ready\n');
      return 0;
    }
    case 'pair': {
      const host = flags.get('host');
      if (host === undefined) throw new Error('--host is needed: the address the desktop reaches this server at');
      const { fingerprint } = readCertificate(tlsFiles(dataDir));
      const code = openPairing(dataDir);
      const text = formatPairingText({ host, port: port(flags), fingerprint, code });
      process.stdout.write(`${text}\n`);
      return 0;
    }
    case 'run': {
      const tls = readCertificate(tlsFiles(dataDir));
      readFileSync(paths(dataDir).key);
      const runtime = await openServerRuntime({ dbFile: paths(dataDir).db, cipher: createKeyFileCipher(paths(dataDir).key) });
      const server = createOwnServer({ runtime, dataDir, version: VERSION, tls, log: stdoutLog });
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(port(flags), flags.get('listen') ?? '::', resolve);
      });
      stdoutLog({ event: 'listening', port: port(flags), version: VERSION });
      await new Promise<void>((resolve) => {
        const stop = (): void => resolve();
        process.once('SIGTERM', stop);
        process.once('SIGINT', stop);
      });
      server.close();
      runtime.close();
      stdoutLog({ event: 'stopped' });
      return 0;
    }
    default:
      process.stdout.write(`${USAGE}\n`);
      return command === 'help' ? 0 : 2;
  }
}

if (process.env['VITEST'] === undefined) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (error: unknown) => {
      process.stderr.write(`majarra-server: ${error instanceof Error ? error.message : 'failed'}\n`);
      process.exit(1);
    },
  );
}
