import { createHash } from 'node:crypto';

/** How long a person's yes covers the same call again in the same job (P12-L5). */
export const EARLIER_YES_MS = 30 * 60_000;
/** Most remembered yeses per job; the oldest is dropped first. */
export const EARLIER_YES_MAX = 200;

/**
 * The exact call: the tool and its whole input, keys sorted. Any change to an amount, a
 * recipient, a path or any other field gives a different fingerprint, so it asks again.
 * Only the hash is kept, never the input.
 */
export function callFingerprint(tool: string, input: unknown): string | null {
  let json: string;
  try {
    json = stableJson(input);
  } catch {
    return null;
  }
  return createHash('sha256').update(tool).update('\u0000').update(json).digest('hex');
}

function stableJson(value: unknown): string {
  if (value === undefined) return 'null';
  if (value === null || typeof value !== 'object') {
    const json = JSON.stringify(value);
    if (json === undefined) throw new TypeError('not JSON');
    return json;
  }
  if (Array.isArray(value)) return `[${value.map((v) => stableJson(v)).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableJson((value as Record<string, unknown>)[k])}`).join(',')}}`;
}

interface Remembered {
  readonly expiresAt: number;
  /** How many outside reads the job had made once this call ran (its own read counted). */
  reads: number;
}

/**
 * The person's own yeses, per job, in memory only (P12-L5). A restart forgets them, which only
 * asks more. A no to the same call forgets its yes.
 */
export class EarlierYes {
  readonly #jobs = new Map<string, Map<string, Remembered>>();
  readonly #ttlMs: number;

  constructor(ttlMs: number = EARLIER_YES_MS) {
    this.#ttlMs = ttlMs;
  }

  remember(job: string, fingerprint: string, now: number, reads: number): void {
    let calls = this.#jobs.get(job);
    if (!calls) {
      calls = new Map();
      this.#jobs.set(job, calls);
    }
    calls.delete(fingerprint);
    calls.set(fingerprint, { expiresAt: now + this.#ttlMs, reads });
    while (calls.size > EARLIER_YES_MAX) {
      const oldest = calls.keys().next().value;
      if (oldest === undefined) break;
      calls.delete(oldest);
    }
  }

  /**
   * True when the person said yes to this exact call in this job, the yes has not expired, and
   * the job read no other outside text since: what it read after the yes may be what repeats it.
   */
  covers(job: string, fingerprint: string, now: number, readsNow: number): boolean {
    const calls = this.#jobs.get(job);
    const seen = calls?.get(fingerprint);
    if (!calls || !seen) return false;
    if (seen.expiresAt <= now) {
      calls.delete(fingerprint);
      return false;
    }
    return readsNow === seen.reads;
  }

  /** A covered call ran again: its own read does not end the cover. The expiry stays. */
  ranAgain(job: string, fingerprint: string, reads: number): void {
    const seen = this.#jobs.get(job)?.get(fingerprint);
    if (seen) seen.reads = reads;
  }

  forget(job: string, fingerprint: string): void {
    this.#jobs.get(job)?.delete(fingerprint);
  }

  /** Forget every yes of a job, or of every job. */
  clear(job?: string): void {
    if (job === undefined) this.#jobs.clear();
    else this.#jobs.delete(job);
  }
}
