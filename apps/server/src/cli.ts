import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { OWN_SERVER_ENGINES, OWN_SERVER_PORT } from '@majarra/shared';
import { SchemaTooNewError, formatPairingText, type Paused } from '@majarra/core';
import { openPairing } from './devices.js';
import { createOwnServer, type ServerLog } from './http-server.js';
import { createKeyFileCipher, ensureKeyFile } from './key-cipher.js';
import { SERVER_CLI_ENGINES, openServerRuntime, type ServerRuntime, type ServerRuntimeOptions } from './runtime.js';
import { ensureCertificate, readCertificate, tlsFiles } from './tls.js';

declare const __MAJARRA_SERVER_VERSION__: string | undefined;
const VERSION = typeof __MAJARRA_SERVER_VERSION__ === 'string' ? __MAJARRA_SERVER_VERSION__ : '0.0.0';

const USAGE = `majarra-server ${VERSION}
  init  --data DIR                 make the key, certificate and store (once)
  run   --data DIR [--port N]      serve and run the routines
  pair  --data DIR --host HOST     print a one-time pairing text for the desktop
  phone --data DIR --host HOST     print the address and a one-time code for your phone's browser
  bot   --data DIR --name NAME --engine ENGINE [--model MODEL]
                                   add a bot for chats from the phone (claude, codex or a model API)
  bots  --data DIR                 list the bots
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
  // Where the server's Claude Code and Codex work (2026-12-19).
  workspace: path.join(dataDir, 'workspace'),
});

/** Engines a bot made on the server may use: its own signed-in CLIs, or a model API. */
export const SERVER_BOT_ENGINES: readonly string[] = [...SERVER_CLI_ENGINES, ...OWN_SERVER_ENGINES];

const port = (flags: Map<string, string>): number => {
  const value = Number(flags.get('port') ?? OWN_SERVER_PORT);
  if (!Number.isInteger(value) || value < 1 || value > 65_535) throw new Error('--port must be 1-65535');
  return value;
};

const stdoutLog: ServerLog = (entry) => process.stdout.write(`${JSON.stringify({ ts: new Date().toISOString(), ...entry })}\n`);

/** What to tell the person after the data was put back from a copy, or null. */
export const pausedNote = (paused: Paused | null): string | null =>
  paused === null || paused.routines === 0
    ? null
    : 'Your data was put back from an older copy, so its routines are paused and nothing runs twice. To let one go on, remove it from the server in Majarra on your PC and copy it there again.';

/** Opens the data for any command: the first one after the copy was put back is the one that says so. */
async function open(options: ServerRuntimeOptions): Promise<ServerRuntime> {
  const runtime = await openServerRuntime(options);
  const note = pausedNote(runtime.paused);
  // Not on stdout: the installer throws away what `init` prints there.
  if (note !== null) process.stderr.write(`majarra-server: ${note}\n`);
  return runtime;
}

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
      const runtime = await open({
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
    case 'phone': {
      const host = flags.get('host');
      if (host === undefined) throw new Error('--host is needed: the address your phone reaches this server at');
      const { fingerprint } = readCertificate(tlsFiles(dataDir));
      const code = openPairing(dataDir);
      const where = host.includes(':') ? `[${host}]` : host;
      process.stdout.write(
        [
          `Open https://${where}:${String(port(flags))}/ on your phone.`,
          'Your browser warns that the certificate is not trusted: it is this server\'s own. Before you go on,',
          `check that its SHA-256 fingerprint is ${fingerprint}`,
          `Then type this one-time code (10 minutes): ${code}`,
        ].join('\n') + '\n',
      );
      return 0;
    }
    case 'bot':
    case 'bots': {
      const runtime = await open({ dbFile: paths(dataDir).db, cipher: createKeyFileCipher(paths(dataDir).key), schedule: false });
      try {
        if (command === 'bot') {
          const name = flags.get('name');
          const engine = flags.get('engine');
          if (name === undefined || engine === undefined) throw new Error('--name and --engine are needed');
          if (!SERVER_BOT_ENGINES.includes(engine)) throw new Error(`--engine is one of: ${SERVER_BOT_ENGINES.join(', ')}`);
          const model = flags.get('model');
          const bot = runtime.addBot({ name, engine, ...(model !== undefined && { model }) });
          process.stdout.write(`${bot.id} ${bot.name} (${bot.engine})\n`);
        } else {
          for (const bot of runtime.bots()) process.stdout.write(`${bot.id} ${bot.name} (${bot.engine})\n`);
        }
      } finally {
        runtime.close();
      }
      return 0;
    }
    case 'run': {
      const tls = readCertificate(tlsFiles(dataDir));
      readFileSync(paths(dataDir).key);
      const runtime = await open({
        dbFile: paths(dataDir).db,
        cipher: createKeyFileCipher(paths(dataDir).key),
        // Claude Code and Codex run here only as the person installed and signed in to them on this server.
        cliWorkDir: paths(dataDir).workspace,
      });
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

/** What the log says when a command cannot go on. */
export function startProblem(error: unknown): string {
  if (error instanceof SchemaTooNewError) {
    return 'Your data was last used by a newer Majarra. Install the newer Majarra again, or go back to the copy from before that update: the steps are in docs/BACKUP.md.';
  }
  return error instanceof Error ? error.message : 'failed';
}

if (process.env['VITEST'] === undefined) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (error: unknown) => {
      process.stderr.write(`majarra-server: ${startProblem(error)}\n`);
      process.exit(1);
    },
  );
}
