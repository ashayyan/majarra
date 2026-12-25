import {
  OWN_SERVER_ENGINES,
  OWN_SERVER_ROUTINES_MAX,
  type Bot,
  type OwnServerEngine,
  type OwnServerIpcError,
  type OwnServerView,
  type PairingInfo,
  type Routine,
} from '@majarra/shared';
import {
  OwnServerClientError,
  createOwnServerClient,
  generateDeviceKey,
  pairWithOwnServer,
  parsePairingText,
  providerPreset,
  routineSkillName,
  type DeviceKey,
  type OwnServerClient,
  type OwnServerDevice,
} from '@majarra/core';
import path from 'node:path';
import { apiKeyLabel } from './api-providers.js';
import { OwnServerRuleError } from './ipc-router.js';
import { SETTINGS_FILE_NAME, readSettingsFile, writeSettingsKey } from './settings-file.js';

/**
 * Majarra on the person's own server (P10-B5), main's side. The pairing text comes from the
 * clipboard; main makes this PC's Ed25519 device key, pairs, keeps the private key in the vault
 * and the server's address, certificate pin and device id in `settings.json` under "ownServer".
 * An API key leaves this PC only when the person presses Send for that provider. Claude Code and
 * Codex routines stay here (ROADMAP R6): only bots on a model API can be copied to the server.
 */

export const OWN_SERVER_DEVICE_KEY_LABEL = 'own-server.device-key';

const SETTINGS_KEY = 'ownServer';
const STATUS_TIMEOUT_MS = 8000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FINGERPRINT = /^[0-9a-f]{64}$/;

interface OwnServerSaved {
  readonly host: string;
  readonly port: number;
  readonly fingerprint: string;
  readonly deviceId: string;
  readonly version: string;
  readonly pairedAt: string;
}

/** The saved server, or null when missing or broken. */
export function readOwnServerSaved(raw: unknown): OwnServerSaved | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { host, port, fingerprint, deviceId, version, pairedAt } = raw as Record<string, unknown>;
  if (typeof host !== 'string' || host.length === 0 || host.length > 260) return null;
  if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) return null;
  if (typeof fingerprint !== 'string' || !FINGERPRINT.test(fingerprint)) return null;
  if (typeof deviceId !== 'string' || !UUID.test(deviceId)) return null;
  if (typeof version !== 'string' || version.length > 40) return null;
  if (typeof pairedAt !== 'string' || Number.isNaN(Date.parse(pairedAt))) return null;
  return { host, port, fingerprint, deviceId, version, pairedAt };
}

export interface OwnServerVault {
  get(label: string): string | null;
  put(label: string, value: string): Promise<void>;
  has(label: string): boolean;
  delete(label: string): boolean;
}

export interface OwnServerForIpc {
  get(): Promise<OwnServerView>;
  pastePairing(): Promise<OwnServerView>;
  sendKey(engine: OwnServerEngine): Promise<OwnServerView>;
  removeKey(engine: OwnServerEngine): Promise<OwnServerView>;
  pushRoutine(routineId: string): Promise<OwnServerView>;
  removeRoutine(id: string): Promise<OwnServerView>;
  runRoutine(id: string): Promise<OwnServerView>;
  forget(): Promise<OwnServerView>;
}

export interface OwnServerOptions {
  readonly dataDir: string;
  /** Null while the vault cannot open. */
  readonly vault: () => OwnServerVault | null;
  readonly readClipboard: () => Promise<string> | string;
  readonly clearClipboard: () => void;
  readonly routine: (id: string) => Routine | null;
  readonly bot: (id: string) => Bot | null;
  /** The names of a bot's saved skills on this PC; the server has none of them. */
  readonly skillNames?: (botId: string) => readonly string[];
  /** The model this PC uses for a provider, for a bot that names none. */
  readonly defaultModel: (engine: OwnServerEngine) => string;
  /** How the server lists this PC (a bot-name-safe label). */
  readonly deviceName: () => string;
  readonly pair?: typeof pairWithOwnServer;
  readonly connect?: (device: OwnServerDevice) => OwnServerClient;
  readonly generateKey?: () => DeviceKey;
  readonly now?: () => Date;
  readonly log: (entry: { event: string; code?: string }) => void;
  readonly audit?: (kind: 'secret_put' | 'secret_delete', summary: string) => void;
}

const needsKey = (engine: OwnServerEngine): boolean => providerPreset(engine)?.keyShape !== undefined;

const isServerEngine = (engine: string): engine is OwnServerEngine => (OWN_SERVER_ENGINES as readonly string[]).includes(engine);

/** A client refusal as the screen's code; never the server's own words. */
export function ownServerCode(error: unknown): OwnServerIpcError {
  if (error instanceof OwnServerRuleError) return error.code;
  if (!(error instanceof OwnServerClientError)) return 'OWN_SERVER_UNREACHABLE';
  switch (error.code) {
    case 'UNREACHABLE':
    case 'TIMEOUT':
    case 'BAD_ANSWER':
      return 'OWN_SERVER_UNREACHABLE';
    case 'WRONG_SERVER':
      return 'OWN_SERVER_WRONG_SERVER';
    case 'PAIRING_CLOSED':
    case 'PAIRING_REFUSED':
      return 'OWN_SERVER_PAIRING_REFUSED';
    case 'UNKNOWN_DEVICE':
      return 'OWN_SERVER_DEVICE_GONE';
    case 'NOT_FOUND':
      return 'OWN_SERVER_REFUSED';
    default:
      return 'OWN_SERVER_REFUSED';
  }
}

export function createOwnServer(options: OwnServerOptions): OwnServerForIpc {
  const file = path.join(options.dataDir, SETTINGS_FILE_NAME);
  let saved: OwnServerSaved | null = readOwnServerSaved(readSettingsFile(file)?.[SETTINGS_KEY]);
  const pair = options.pair ?? pairWithOwnServer;
  const connect = options.connect ?? ((device: OwnServerDevice) => createOwnServerClient(device, { timeoutMs: STATUS_TIMEOUT_MS }));
  const generateKey = options.generateKey ?? generateDeviceKey;
  const now = options.now ?? (() => new Date());

  const save = (next: OwnServerSaved | null) => {
    saved = next;
    writeSettingsKey(options.dataDir, file, SETTINGS_KEY, next);
  };

  const keysHere = (): OwnServerEngine[] => {
    try {
      const vault = options.vault();
      if (!vault) return [];
      return OWN_SERVER_ENGINES.filter((engine) => needsKey(engine) && vault.has(apiKeyLabel(engine)));
    } catch {
      return [];
    }
  };

  const client = (): OwnServerClient => {
    if (saved === null) throw new OwnServerRuleError('OWN_SERVER_NOT_PAIRED');
    const privateKeyPem = options.vault()?.get(OWN_SERVER_DEVICE_KEY_LABEL) ?? null;
    if (privateKeyPem === null) throw new OwnServerRuleError('OWN_SERVER_NOT_PAIRED');
    return connect({ host: saved.host, port: saved.port, fingerprint: saved.fingerprint, deviceId: saved.deviceId, privateKeyPem });
  };

  const view = async (): Promise<OwnServerView> => {
    const here = keysHere();
    if (saved === null) return { server: null, reachable: false, keysHere: here, keysThere: [], routines: [] };
    const server = { host: saved.host, port: saved.port, version: saved.version, pairedAt: saved.pairedAt };
    try {
      const status = await client().status();
      if (status.version !== saved.version) save({ ...saved, version: status.version.slice(0, 40) });
      return {
        server: { ...server, version: status.version.slice(0, 40) },
        reachable: true,
        keysHere: here,
        keysThere: status.keys,
        routines: status.routines.slice(0, OWN_SERVER_ROUTINES_MAX).map((r) => ({
          id: r.id,
          name: r.name,
          engine: r.engine,
          enabled: r.enabled,
          nextRunAt: r.nextRunAt,
          lastStatus: r.lastRun?.status ?? null,
          lastAt: r.lastRun?.endedAt ?? r.lastRun?.startedAt ?? null,
        })),
      };
    } catch (error) {
      options.log({ event: 'own-server-status-failed', code: ownServerCode(error) });
      return { server, reachable: false, keysHere: here, keysThere: [], routines: [] };
    }
  };

  /** Run one call against the server; a refusal becomes the screen's code. */
  const act = async (event: string, call: (c: OwnServerClient) => Promise<unknown>): Promise<OwnServerView> => {
    try {
      await call(client());
    } catch (error) {
      const code = ownServerCode(error);
      options.log({ event: `${event}-failed`, code });
      throw new OwnServerRuleError(code);
    }
    options.log({ event });
    return view();
  };

  return {
    get: view,
    async pastePairing() {
      if (saved !== null) throw new OwnServerRuleError('OWN_SERVER_PAIRED');
      const vault = options.vault();
      if (!vault) throw new OwnServerRuleError('OWN_SERVER_NOT_PAIRED');
      let text: string;
      try {
        text = (await options.readClipboard()).trim();
      } catch {
        text = '';
      }
      if (text.length === 0) throw new OwnServerRuleError('OWN_SERVER_CLIPBOARD_EMPTY');
      // The text carries a one-time code: it is never kept, logged or returned.
      const info: PairingInfo | null = parsePairingText(text);
      if (info === null) throw new OwnServerRuleError('OWN_SERVER_TEXT_SHAPE');
      const key = generateKey();
      let paired: { deviceId: string; version: string };
      try {
        paired = await pair(info, { name: options.deviceName(), publicKey: key.publicKey });
      } catch (error) {
        const code = ownServerCode(error);
        options.log({ event: 'own-server-pair-failed', code });
        throw new OwnServerRuleError(code);
      }
      await vault.put(OWN_SERVER_DEVICE_KEY_LABEL, key.privateKeyPem);
      save({
        host: info.host,
        port: info.port,
        fingerprint: info.fingerprint,
        deviceId: paired.deviceId,
        version: paired.version.slice(0, 40),
        pairedAt: now().toISOString(),
      });
      try {
        options.clearClipboard();
      } catch {
        // Paired either way; the code in it is spent.
      }
      options.audit?.('secret_put', 'Own server device key');
      options.log({ event: 'own-server-paired' });
      return view();
    },
    async sendKey(engine) {
      const key = needsKey(engine) ? (options.vault()?.get(apiKeyLabel(engine)) ?? null) : null;
      if (key === null) throw new OwnServerRuleError('OWN_SERVER_NO_KEY');
      const result = await act('own-server-key-sent', (c) => c.putKey(engine, key));
      options.audit?.('secret_put', `${providerPreset(engine)?.label ?? engine} API key sent to your own server`);
      return result;
    },
    async removeKey(engine) {
      const result = await act('own-server-key-removed', (c) => c.deleteKey(engine));
      options.audit?.('secret_delete', `${providerPreset(engine)?.label ?? engine} API key removed from your own server`);
      return result;
    },
    async pushRoutine(routineId) {
      const routine = options.routine(routineId);
      if (routine === null) throw new OwnServerRuleError('OWN_SERVER_REFUSED');
      const bot = routine.botId === null ? null : options.bot(routine.botId);
      if (bot === null || !isServerEngine(bot.engine)) throw new OwnServerRuleError('OWN_SERVER_ENGINE');
      const schedule = routine.schedule;
      if (schedule.kind === 'event') throw new OwnServerRuleError('OWN_SERVER_EVENT');
      const skill = routineSkillName(routine.prompt);
      if (skill !== null && (options.skillNames?.(bot.id) ?? []).includes(skill)) throw new OwnServerRuleError('OWN_SERVER_SKILL');
      const engine = bot.engine;
      const model = bot.model || options.defaultModel(engine);
      if (model === '') throw new OwnServerRuleError('OWN_SERVER_ENGINE');
      const rolePrompt = bot.rolePrompt.trim() === '' ? undefined : bot.rolePrompt.slice(0, 8000);
      return act('own-server-routine-pushed', (c) =>
        c.pushRoutine({
          bot: { name: bot.name, engine, model, budgetDaily: bot.budgetDaily, ...(rolePrompt !== undefined && { rolePrompt }) },
          routine: {
            name: routine.name,
            prompt: routine.prompt,
            schedule,
            timezone: routine.timezone,
            enabled: routine.enabled,
            capDaily: routine.capDaily,
            catchUp: routine.catchUp,
            threadMode: routine.threadMode,
          },
        }),
      );
    },
    removeRoutine: (id) => act('own-server-routine-removed', (c) => c.deleteRoutine(id)),
    runRoutine: (id) => act('own-server-routine-run', (c) => c.runNow(id)),
    async forget() {
      if (saved !== null) {
        try {
          await client().unpair();
        } catch (error) {
          // The server may be gone for good: this PC forgets it either way.
          options.log({ event: 'own-server-unpair-failed', code: ownServerCode(error) });
        }
      }
      let removed: boolean;
      try {
        removed = options.vault()?.delete(OWN_SERVER_DEVICE_KEY_LABEL) ?? false;
      } catch {
        removed = false;
      }
      save(null);
      if (removed) options.audit?.('secret_delete', 'Own server device key');
      options.log({ event: 'own-server-forgot' });
      return view();
    },
  };
}
