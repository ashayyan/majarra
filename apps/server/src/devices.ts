import { createHash, createPublicKey, randomInt, randomUUID, timingSafeEqual, verify } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { moveIntoNow } from '@majarra/core';
import {
  OWN_SERVER_HEADERS,
  PAIRING_CODE_ALPHABET,
  PAIRING_CODE_LENGTH,
  PAIRING_CODE_TRIES,
  PAIRING_CODE_TTL_MS,
  SIGNATURE_WINDOW_MS,
  devicePublicKeySchema,
  ownServerSigningText,
  type OwnServerError,
} from '@majarra/shared';

/**
 * Paired devices and the one-time pairing code (P10-B2 slice for P10-B5). `majarra-server pair`
 * writes the code's hash to pairing.json; the running server reads it at each attempt, so the code
 * works once, for 10 minutes, and is burned after 5 wrong tries. A paired device is only its public
 * key: every later request must carry a fresh signature from it.
 */

export interface Device {
  readonly id: string;
  readonly name: string;
  readonly publicKey: string;
  readonly pairedAt: string;
}

const writeAtomic = (file: string, value: unknown): void => {
  const tmp = `${file}.${String(process.pid)}.tmp`;
  writeFileSync(tmp, JSON.stringify(value), { mode: 0o600 });
  moveIntoNow(tmp, file);
};

const readJson = (file: string): unknown => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
};

const hash = (code: string): Buffer => createHash('sha256').update(code).digest();

export function newPairingCode(): string {
  let code = '';
  for (let i = 0; i < PAIRING_CODE_LENGTH; i += 1) code += PAIRING_CODE_ALPHABET[randomInt(PAIRING_CODE_ALPHABET.length)];
  return code;
}

export function pairingFile(dataDir: string): string {
  return path.join(dataDir, 'pairing.json');
}

/** Opens pairing with a new code (replacing any earlier one) and returns it to print. */
export function openPairing(dataDir: string, now = Date.now()): string {
  const code = newPairingCode();
  writeAtomic(pairingFile(dataDir), { codeHash: hash(code).toString('hex'), expiresAt: now + PAIRING_CODE_TTL_MS, tries: 0 });
  return code;
}

/** 'ok' uses the code up; 'refused' counts a try; 'closed': no code open, used up or expired. */
export function usePairingCode(dataDir: string, code: string, now = Date.now()): 'ok' | 'refused' | 'closed' {
  const file = pairingFile(dataDir);
  const raw = readJson(file) as { codeHash?: unknown; expiresAt?: unknown; tries?: unknown } | null;
  if (raw === null || typeof raw.codeHash !== 'string' || typeof raw.expiresAt !== 'number' || typeof raw.tries !== 'number') {
    if (existsSync(file)) rmSync(file, { force: true });
    return 'closed';
  }
  if (now > raw.expiresAt || raw.tries >= PAIRING_CODE_TRIES) {
    rmSync(file, { force: true });
    return 'closed';
  }
  const want = Buffer.from(raw.codeHash, 'hex');
  const got = hash(code);
  if (want.length === got.length && timingSafeEqual(want, got)) {
    rmSync(file, { force: true });
    return 'ok';
  }
  const tries = raw.tries + 1;
  if (tries >= PAIRING_CODE_TRIES) rmSync(file, { force: true });
  else writeAtomic(file, { ...raw, tries });
  return 'refused';
}

export class DeviceRegistry {
  readonly #file: string;
  #devices: Device[];

  constructor(dataDir: string) {
    this.#file = path.join(dataDir, 'devices.json');
    const raw = readJson(this.#file);
    this.#devices = Array.isArray(raw) ? raw.filter(isDevice) : [];
  }

  list(): readonly Device[] {
    return this.#devices;
  }

  get(id: string): Device | undefined {
    return this.#devices.find((d) => d.id === id);
  }

  add(input: { name: string; publicKey: string }, now = new Date()): Device {
    const device: Device = { id: randomUUID(), name: input.name, publicKey: input.publicKey, pairedAt: now.toISOString() };
    this.#devices = [...this.#devices, device];
    writeAtomic(this.#file, this.#devices);
    return device;
  }

  remove(id: string): boolean {
    const before = this.#devices.length;
    this.#devices = this.#devices.filter((d) => d.id !== id);
    if (this.#devices.length === before) return false;
    writeAtomic(this.#file, this.#devices);
    return true;
  }
}

function isDevice(value: unknown): value is Device {
  if (typeof value !== 'object' || value === null) return false;
  const d = value as Record<string, unknown>;
  return (
    typeof d['id'] === 'string' &&
    typeof d['name'] === 'string' &&
    typeof d['pairedAt'] === 'string' &&
    typeof d['publicKey'] === 'string' &&
    devicePublicKeySchema.safeParse(d['publicKey']).success
  );
}

/** Nonces seen inside the signature window, so a captured request cannot be sent twice. */
export class NonceCache {
  readonly #seen = new Map<string, number>();

  /** False when the nonce was already used. */
  use(nonce: string, now: number): boolean {
    for (const [key, until] of this.#seen) if (until < now) this.#seen.delete(key);
    if (this.#seen.has(nonce)) return false;
    this.#seen.set(nonce, now + 2 * SIGNATURE_WINDOW_MS);
    return true;
  }
}

const NONCE = /^[A-Za-z0-9_-]{16,64}$/;
const TIME = /^[0-9]{10,16}$/;

export function checkSignedRequest(input: {
  readonly registry: DeviceRegistry;
  readonly nonces: NonceCache;
  readonly method: string;
  readonly path: string;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  readonly body: Buffer;
  readonly now: number;
}): { ok: true; device: Device } | { ok: false; error: OwnServerError } {
  const header = (name: string): string | undefined => {
    const value = input.headers[name];
    return typeof value === 'string' ? value : undefined;
  };
  const deviceId = header(OWN_SERVER_HEADERS.device);
  const time = header(OWN_SERVER_HEADERS.time);
  const nonce = header(OWN_SERVER_HEADERS.nonce);
  const signature = header(OWN_SERVER_HEADERS.signature);
  if (deviceId === undefined || time === undefined || nonce === undefined || signature === undefined) return { ok: false, error: 'UNSIGNED' };
  if (!TIME.test(time) || !NONCE.test(nonce) || signature.length > 200) return { ok: false, error: 'UNSIGNED' };
  const device = input.registry.get(deviceId);
  if (!device) return { ok: false, error: 'UNKNOWN_DEVICE' };
  if (Math.abs(input.now - Number(time)) > SIGNATURE_WINDOW_MS) return { ok: false, error: 'STALE' };
  const bodySha256 = createHash('sha256').update(input.body).digest('hex');
  const text = ownServerSigningText({ method: input.method, path: input.path, time, nonce, bodySha256 });
  let good: boolean;
  try {
    const key = createPublicKey({ key: Buffer.from(device.publicKey, 'base64'), format: 'der', type: 'spki' });
    good = key.asymmetricKeyType === 'ed25519' && verify(null, Buffer.from(text), key, Buffer.from(signature, 'base64'));
  } catch {
    good = false;
  }
  if (!good) return { ok: false, error: 'BAD_SIGNATURE' };
  // Counted only once the signature is good, so nobody can burn a device's nonces.
  if (!input.nonces.use(`${device.id}:${nonce}`, input.now)) return { ok: false, error: 'REPLAYED' };
  return { ok: true, device };
}
