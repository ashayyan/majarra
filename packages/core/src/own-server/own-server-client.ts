import { createHash, createPrivateKey, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import http from 'node:http';
import { isIP } from 'node:net';
import tls from 'node:tls';
import type { z } from 'zod';
import {
  OWN_SERVER_ERRORS,
  OWN_SERVER_HEADERS,
  PAIRING_PREFIX,
  normalizeFingerprint,
  ownServerRunSchema,
  ownServerSigningText,
  ownServerStatusSchema,
  pairResponseSchema,
  pairingInfoSchema,
  routinePushResponseSchema,
  runNowResponseSchema,
  type OwnServerEngine,
  type OwnServerError,
  type OwnServerRun,
  type OwnServerStatus,
  type PairingInfo,
  type RoutinePush,
} from '@majarra/shared';

/**
 * The desktop's side of the person's own server (P10-B5 / P10-B2). Every connection is TLS 1.3 to
 * the one certificate whose SHA-256 came in the pairing text, checked before a byte of the request
 * is sent; every request after pairing is signed with this device's Ed25519 key. Nothing here
 * writes a key or a reply to a log.
 */

export type OwnServerClientErrorCode = OwnServerError | 'UNREACHABLE' | 'WRONG_SERVER' | 'BAD_ANSWER' | 'TIMEOUT';

export class OwnServerClientError extends Error {
  override readonly name = 'OwnServerClientError';
  constructor(readonly code: OwnServerClientErrorCode) {
    super(`Own server: ${code}`);
  }
}

export function formatPairingText(info: PairingInfo): string {
  const json = JSON.stringify({ h: info.host, p: info.port, f: info.fingerprint, c: info.code });
  return PAIRING_PREFIX + Buffer.from(json, 'utf8').toString('base64url');
}

/** The pairing text the server printed, or null for anything else (a copy that lost a character). */
export function parsePairingText(text: string): PairingInfo | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith(PAIRING_PREFIX) || trimmed.length > 600) return null;
  try {
    const raw: unknown = JSON.parse(Buffer.from(trimmed.slice(PAIRING_PREFIX.length), 'base64url').toString('utf8'));
    if (typeof raw !== 'object' || raw === null) return null;
    const r = raw as Record<string, unknown>;
    const parsed = pairingInfoSchema.safeParse({ host: r['h'], port: r['p'], fingerprint: r['f'], code: r['c'] });
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export interface DeviceKey {
  /** Base64 SPKI DER, sent to the server once at pairing. */
  readonly publicKey: string;
  /** PKCS#8 PEM; belongs in the vault, never in a log or over IPC. */
  readonly privateKeyPem: string;
}

export function generateDeviceKey(): DeviceKey {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return {
    publicKey: publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
    privateKeyPem: privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
  };
}

export interface OwnServerAddress {
  readonly host: string;
  readonly port: number;
  readonly fingerprint: string;
}

export interface OwnServerDevice extends OwnServerAddress {
  readonly deviceId: string;
  readonly privateKeyPem: string;
}

const ANSWER_MAX = 512 * 1024;
const DEFAULT_TIMEOUT_MS = 15_000;

interface Answer {
  readonly status: number;
  readonly body: unknown;
}

function connectPinned(address: OwnServerAddress, timeoutMs: number): Promise<tls.TLSSocket> {
  const host = address.host.startsWith('[') ? address.host.slice(1, -1) : address.host;
  return new Promise((resolve, reject) => {
    const socket = tls.connect({
      host,
      port: address.port,
      ...(isIP(host) === 0 && { servername: host }),
      // The pin below is the check: the certificate is the server's own, made at install.
      rejectUnauthorized: false,
      minVersion: 'TLSv1.3',
      ALPNProtocols: ['http/1.1'],
    });
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new OwnServerClientError('TIMEOUT'));
    }, timeoutMs);
    socket.once('error', () => {
      clearTimeout(timer);
      reject(new OwnServerClientError('UNREACHABLE'));
    });
    socket.once('secureConnect', () => {
      clearTimeout(timer);
      const seen = normalizeFingerprint(socket.getPeerCertificate().fingerprint256 ?? '');
      if (seen === null || seen !== address.fingerprint) {
        socket.destroy();
        reject(new OwnServerClientError('WRONG_SERVER'));
        return;
      }
      resolve(socket);
    });
  });
}

async function request(
  address: OwnServerAddress,
  input: { method: string; path: string; body?: unknown; headers?: (body: string) => Record<string, string>; timeoutMs?: number },
): Promise<Answer> {
  const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const body = input.body === undefined ? '' : JSON.stringify(input.body);
  const socket = await connectPinned(address, timeoutMs);
  return new Promise<Answer>((resolve, reject) => {
    const req = http.request({
      method: input.method,
      path: input.path,
      host: address.host,
      port: address.port,
      createConnection: () => socket,
      headers: {
        ...(body !== '' && { 'content-type': 'application/json' }),
        'content-length': String(Buffer.byteLength(body)),
        ...input.headers?.(body),
      },
      timeout: timeoutMs,
    });
    req.on('timeout', () => req.destroy(new OwnServerClientError('TIMEOUT')));
    req.on('error', (error) => reject(error instanceof OwnServerClientError ? error : new OwnServerClientError('UNREACHABLE')));
    req.on('response', (res) => {
      const chunks: Buffer[] = [];
      let size = 0;
      res.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > ANSWER_MAX) {
          req.destroy(new OwnServerClientError('BAD_ANSWER'));
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let parsed: unknown = null;
        if (text !== '') {
          try {
            parsed = JSON.parse(text);
          } catch {
            reject(new OwnServerClientError('BAD_ANSWER'));
            return;
          }
        }
        resolve({ status: res.statusCode ?? 0, body: parsed });
      });
      res.on('error', () => reject(new OwnServerClientError('UNREACHABLE')));
    });
    req.end(body);
  });
}

function read<T extends z.ZodType>(answer: Answer, schema: T): z.output<T> {
  if (answer.status >= 400) {
    const code = (answer.body as { error?: unknown } | null)?.error;
    throw new OwnServerClientError((OWN_SERVER_ERRORS as readonly string[]).includes(code as string) ? (code as OwnServerError) : 'BAD_ANSWER');
  }
  const parsed = schema.safeParse(answer.body);
  if (!parsed.success) throw new OwnServerClientError('BAD_ANSWER');
  return parsed.data;
}

/** Sends the one-time code and this device's public key; answers the server's id for this device. */
export async function pairWithOwnServer(
  info: PairingInfo,
  input: { readonly name: string; readonly publicKey: string },
  options: { timeoutMs?: number } = {},
): Promise<{ deviceId: string; version: string }> {
  const answer = await request(info, {
    method: 'POST',
    path: '/v1/pair',
    body: { code: info.code, publicKey: input.publicKey, name: input.name },
    ...(options.timeoutMs !== undefined && { timeoutMs: options.timeoutMs }),
  });
  const { deviceId, version } = read(answer, pairResponseSchema);
  return { deviceId, version };
}

export interface OwnServerClient {
  status(): Promise<OwnServerStatus>;
  putKey(engine: OwnServerEngine, key: string): Promise<void>;
  deleteKey(engine: OwnServerEngine): Promise<void>;
  pushRoutine(push: RoutinePush): Promise<{ id: string }>;
  deleteRoutine(id: string): Promise<void>;
  runNow(id: string): Promise<{ runId: string }>;
  runs(id: string): Promise<OwnServerRun[]>;
  /** Forgets this device on the server; its key no longer opens anything there. */
  unpair(): Promise<void>;
}

const okSchema = { safeParse: (v: unknown) => ({ success: true as const, data: v }) } as unknown as z.ZodType<unknown>;

export function createOwnServerClient(device: OwnServerDevice, options: { timeoutMs?: number; now?: () => number } = {}): OwnServerClient {
  const key = createPrivateKey(device.privateKeyPem);
  const now = options.now ?? Date.now;
  const signed = (method: string, path: string, body?: unknown): Promise<Answer> =>
    request(device, {
      method,
      path,
      body,
      ...(options.timeoutMs !== undefined && { timeoutMs: options.timeoutMs }),
      headers: (text) => {
        const time = String(now());
        const nonce = randomBytes(18).toString('base64url');
        const bodySha256 = createHash('sha256').update(text).digest('hex');
        const signature = sign(null, Buffer.from(ownServerSigningText({ method, path, time, nonce, bodySha256 })), key).toString('base64');
        return {
          [OWN_SERVER_HEADERS.device]: device.deviceId,
          [OWN_SERVER_HEADERS.time]: time,
          [OWN_SERVER_HEADERS.nonce]: nonce,
          [OWN_SERVER_HEADERS.signature]: signature,
        };
      },
    });
  const routinePath = (id: string, rest = ''): string => `/v1/routines/${encodeURIComponent(id)}${rest}`;
  return {
    status: async () => read(await signed('GET', '/v1/status'), ownServerStatusSchema),
    putKey: async (engine, value) => void read(await signed('PUT', `/v1/keys/${engine}`, { key: value }), okSchema),
    deleteKey: async (engine) => void read(await signed('DELETE', `/v1/keys/${engine}`), okSchema),
    pushRoutine: async (push) => read(await signed('POST', '/v1/routines', push), routinePushResponseSchema),
    deleteRoutine: async (id) => void read(await signed('DELETE', routinePath(id)), okSchema),
    runNow: async (id) => read(await signed('POST', routinePath(id, '/run')), runNowResponseSchema),
    runs: async (id) => read(await signed('GET', routinePath(id, '/runs')), ownServerRunSchema.array().max(50)),
    unpair: async () => void read(await signed('DELETE', '/v1/devices/self'), okSchema),
  };
}
