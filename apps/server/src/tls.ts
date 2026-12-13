import { execFileSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { normalizeFingerprint } from '@majarra/shared';

/**
 * The server's own TLS certificate (P10-B5): a P-256 key and a self-signed certificate made once at
 * install with the system's openssl, kept with the data. No CA is involved: the desktop pins its
 * SHA-256, which comes to it inside the pairing text.
 */

export interface TlsFiles {
  readonly key: string;
  readonly cert: string;
}

export function tlsFiles(dataDir: string): TlsFiles {
  return { key: path.join(dataDir, 'tls', 'key.pem'), cert: path.join(dataDir, 'tls', 'cert.pem') };
}

export function ensureCertificate(dataDir: string, openssl = 'openssl'): TlsFiles {
  const files = tlsFiles(dataDir);
  if (existsSync(files.key) && existsSync(files.cert)) return files;
  mkdirSync(path.dirname(files.key), { recursive: true, mode: 0o700 });
  execFileSync(
    openssl,
    [
      'req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes',
      '-days', '3650', '-subj', '/CN=majarra-server', '-keyout', files.key, '-out', files.cert,
    ],
    { stdio: 'ignore' },
  );
  chmodSync(files.key, 0o600);
  return files;
}

export function certificateFingerprint(certPem: string): string {
  const fingerprint = normalizeFingerprint(new X509Certificate(certPem).fingerprint256);
  if (fingerprint === null) throw new Error('No SHA-256 fingerprint');
  return fingerprint;
}

export function readCertificate(files: TlsFiles): { key: Buffer; cert: Buffer; fingerprint: string } {
  const cert = readFileSync(files.cert);
  return { key: readFileSync(files.key), cert, fingerprint: certificateFingerprint(cert.toString('utf8')) };
}
