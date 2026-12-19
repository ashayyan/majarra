import https from 'node:https';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  OWN_SERVER_BODY_MAX,
  OWN_SERVER_PROTOCOL,
  keyPutSchema,
  ownServerEngineSchema,
  pairRequestSchema,
  phoneSendSchema,
  phoneStartSchema,
  routinePushSchema,
  type OwnServerError,
} from '@majarra/shared';
import { ThreadBusyError } from '@majarra/core';
import { DeviceRegistry, NonceCache, checkSignedRequest, usePairingCode } from './devices.js';
import type { ServerRuntime } from './runtime.js';
import { PHONE_CSP, PHONE_CSS, PHONE_HTML, PHONE_JS } from './phone-page.js';

/**
 * The server's only door (P10-B5): HTTPS on its own certificate, TLS 1.3. Pairing is the one
 * unsigned request and needs the one-time code; everything else must be signed by a paired device.
 * Logs carry the route and status, never a body, a key or a reply.
 */

export type ServerLog = (entry: Readonly<Record<string, unknown>> & { readonly event: string }) => void;

export interface OwnServerOptions {
  readonly runtime: ServerRuntime;
  readonly dataDir: string;
  readonly version: string;
  readonly tls: { readonly key: Buffer; readonly cert: Buffer };
  readonly registry?: DeviceRegistry;
  readonly now?: () => number;
  readonly log?: ServerLog;
}

class TooLarge extends Error {}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > OWN_SERVER_BODY_MAX) {
        reject(new TooLarge());
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

const STATUS: Record<OwnServerError, number> = {
  BAD_REQUEST: 400,
  NOT_FOUND: 404,
  TOO_LARGE: 413,
  PAIRING_CLOSED: 403,
  PAIRING_REFUSED: 403,
  UNSIGNED: 401,
  BAD_SIGNATURE: 401,
  STALE: 401,
  REPLAYED: 401,
  UNKNOWN_DEVICE: 401,
  KEY_SHAPE: 400,
  NO_KEY_NEEDED: 400,
  BUSY: 409,
  REFUSED: 400,
};

class Refusal extends Error {
  constructor(readonly code: OwnServerError) {
    super(code);
  }
}

const parseJson = (body: Buffer): unknown => {
  if (body.length === 0) return undefined;
  try {
    return JSON.parse(body.toString('utf8'));
  } catch {
    throw new Refusal('BAD_REQUEST');
  }
};

const ROUTINE = /^\/v1\/routines\/([0-9a-f-]{36})(\/run|\/runs)?$/;
const CHAT = /^\/v1\/chats\/([0-9a-f-]{36})(\/messages)?$/;

/** The phone page's files (2026-12-19): no data in them, so they need no signature. */
const STATIC: Readonly<Record<string, { type: string; body: string }>> = {
  '/': { type: 'text/html; charset=utf-8', body: PHONE_HTML },
  '/phone.js': { type: 'text/javascript; charset=utf-8', body: PHONE_JS },
  '/phone.css': { type: 'text/css; charset=utf-8', body: PHONE_CSS },
};
const KEY = /^\/v1\/keys\/([a-z]{2,20})$/;

export function createOwnServer(options: OwnServerOptions): https.Server {
  const registry = options.registry ?? new DeviceRegistry(options.dataDir);
  const nonces = new NonceCache();
  const now = options.now ?? Date.now;
  const log = options.log ?? (() => {});
  const { runtime } = options;

  const route = async (method: string, path: string, body: Buffer, req: IncomingMessage): Promise<{ status: number; body: unknown }> => {
    if (method === 'POST' && path === '/v1/pair') {
      const parsed = pairRequestSchema.safeParse(parseJson(body));
      if (!parsed.success) throw new Refusal('BAD_REQUEST');
      const used = usePairingCode(options.dataDir, parsed.data.code, now());
      if (used === 'closed') throw new Refusal('PAIRING_CLOSED');
      if (used === 'refused') throw new Refusal('PAIRING_REFUSED');
      const device = registry.add({ name: parsed.data.name, publicKey: parsed.data.publicKey }, new Date(now()));
      log({ event: 'device-paired', device: device.id });
      return { status: 200, body: { deviceId: device.id, version: options.version, protocol: OWN_SERVER_PROTOCOL } };
    }
    const signed = checkSignedRequest({ registry, nonces, method, path, headers: req.headers, body, now: now() });
    if (!signed.ok) throw new Refusal(signed.error);

    if (method === 'GET' && path === '/v1/status') return { status: 200, body: runtime.status(options.version) };
    // Phone chats (2026-12-19): signed by the phone's own key, like every request after pairing.
    if (method === 'GET' && path === '/v1/bots') return { status: 200, body: { bots: runtime.bots() } };
    if (method === 'GET' && path === '/v1/chats') return { status: 200, body: { chats: runtime.chats() } };
    if (method === 'POST' && path === '/v1/chats') {
      const parsed = phoneStartSchema.safeParse(parseJson(body));
      if (!parsed.success) throw new Refusal('BAD_REQUEST');
      const started = runtime.startChat(parsed.data.botId, parsed.data.text);
      if (started === null) throw new Refusal('NOT_FOUND');
      return { status: 201, body: started };
    }
    const chat = CHAT.exec(path);
    if (chat) {
      const id = chat[1] ?? '';
      if (method === 'GET' && chat[2] === undefined) {
        const found = runtime.chat(id);
        if (found === null) throw new Refusal('NOT_FOUND');
        return { status: 200, body: found };
      }
      if (method === 'POST' && chat[2] === '/messages') {
        const parsed = phoneSendSchema.safeParse(parseJson(body));
        if (!parsed.success) throw new Refusal('BAD_REQUEST');
        let sent: { runId: string } | null;
        try {
          sent = runtime.sendChat(id, parsed.data.text);
        } catch (error) {
          throw new Refusal(error instanceof ThreadBusyError ? 'BUSY' : 'REFUSED');
        }
        if (sent === null) throw new Refusal('NOT_FOUND');
        return { status: 202, body: sent };
      }
    }
    if (method === 'DELETE' && path === '/v1/devices/self') {
      registry.remove(signed.device.id);
      log({ event: 'device-unpaired', device: signed.device.id });
      return { status: 200, body: {} };
    }
    if (method === 'POST' && path === '/v1/routines') {
      const parsed = routinePushSchema.safeParse(parseJson(body));
      if (!parsed.success) throw new Refusal('BAD_REQUEST');
      try {
        return { status: 201, body: runtime.pushRoutine(parsed.data) };
      } catch {
        throw new Refusal('REFUSED');
      }
    }
    const key = KEY.exec(path);
    if (key) {
      const engine = ownServerEngineSchema.safeParse(key[1]);
      if (!engine.success) throw new Refusal('NOT_FOUND');
      if (method === 'PUT') {
        const parsed = keyPutSchema.safeParse(parseJson(body));
        if (!parsed.success) throw new Refusal('BAD_REQUEST');
        const saved = await runtime.putKey(engine.data, parsed.data.key);
        if (saved !== 'ok') throw new Refusal(saved);
        log({ event: 'key-saved', engine: engine.data });
        return { status: 200, body: {} };
      }
      if (method === 'DELETE') {
        runtime.deleteKey(engine.data);
        return { status: 200, body: {} };
      }
    }
    const routine = ROUTINE.exec(path);
    if (routine) {
      const id = routine[1] ?? '';
      const rest = routine[2];
      if (method === 'DELETE' && rest === undefined) {
        if (!runtime.deleteRoutine(id)) throw new Refusal('NOT_FOUND');
        return { status: 200, body: {} };
      }
      if (method === 'POST' && rest === '/run') {
        let started: { runId: string } | null;
        try {
          started = runtime.runNow(id);
        } catch (error) {
          throw new Refusal(error instanceof ThreadBusyError ? 'BUSY' : 'REFUSED');
        }
        if (started === null) throw new Refusal('NOT_FOUND');
        return { status: 202, body: started };
      }
      if (method === 'GET' && rest === '/runs') {
        const runs = runtime.runs(id);
        if (runs === null) throw new Refusal('NOT_FOUND');
        return { status: 200, body: runs };
      }
    }
    throw new Refusal('NOT_FOUND');
  };

  const send = (res: ServerResponse, status: number, body: unknown): void => {
    const text = JSON.stringify(body);
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'content-length': Buffer.byteLength(text),
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    });
    res.end(text);
  };

  const server = https.createServer({ key: options.tls.key, cert: options.tls.cert, minVersion: 'TLSv1.3' }, (req, res) => {
    const method = req.method ?? 'GET';
    const path = req.url ?? '/';
    const page = method === 'GET' ? STATIC[path] : undefined;
    if (page !== undefined) {
      res.writeHead(200, {
        'content-type': page.type,
        'content-length': Buffer.byteLength(page.body),
        'cache-control': 'no-store',
        'content-security-policy': PHONE_CSP,
        'x-content-type-options': 'nosniff',
        'x-frame-options': 'DENY',
        'referrer-policy': 'no-referrer',
        'cross-origin-opener-policy': 'same-origin',
        'cross-origin-resource-policy': 'same-origin',
        'permissions-policy': 'camera=(), microphone=(), geolocation=()',
      });
      res.end(page.body);
      req.resume();
      log({ event: 'request', method, route: path, status: 200 });
      return;
    }
    void (async () => {
      let status: number;
      try {
        const body = await readBody(req);
        const answer = await route(method, path, body, req);
        status = answer.status;
        send(res, status, answer.body);
      } catch (error) {
        const code: OwnServerError | null = error instanceof TooLarge ? 'TOO_LARGE' : error instanceof Refusal ? error.code : null;
        status = code === null ? 500 : STATUS[code];
        if (!res.headersSent && !res.destroyed) send(res, status, { error: code ?? 'REFUSED' });
      }
      log({ event: 'request', method, route: path.replace(/[0-9a-f-]{36}/g, ':id'), status });
    })();
  });
  server.headersTimeout = 10_000;
  server.requestTimeout = 30_000;
  return server;
}
