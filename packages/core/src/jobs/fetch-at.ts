import { request } from 'node:https';
import { isIP } from 'node:net';
import { Readable } from 'node:stream';
import { constants, createBrotliDecompress, createGunzip } from 'node:zlib';

const NO_BODY = new Set([204, 205, 304]);

/**
 * Asks over https at addresses that were already checked. The built-in `fetch` looks a name up
 * itself, so a name server could give it another address than the one that was checked. Here the
 * name is only used for the certificate and the `host` line. A redirect is given back, not followed.
 * A body is text; the method is GET when none is named.
 */
export function fetchAt(url: string, init: RequestInit, addresses: readonly string[]): Promise<Response> {
  const found = addresses.map((address) => ({ address, family: isIP(address) }));
  const { body } = init;
  if (body !== undefined && body !== null && typeof body !== 'string') return Promise.reject(new TypeError('The body is not text'));
  return new Promise((resolve, reject) => {
    const asked = request(url, {
      method: init.method ?? 'GET',
      // A connection of its own: a shared one could lead to an address nobody checked.
      agent: false,
      headers: { 'accept-encoding': 'gzip, br', ...Object.fromEntries(new Headers(init.headers)), ...(body && { 'content-length': Buffer.byteLength(body) }) },
      ...(init.signal && { signal: init.signal }),
      lookup: (_name, options, done) => {
        const [first] = found;
        if (first === undefined) done(new Error('No address was given'), []);
        else if (options.all === true) done(null, found);
        else done(null, first.address, first.family);
      },
    });
    asked.on('error', reject);
    asked.on('response', (res) => {
      const headers = new Headers();
      for (const [name, values] of Object.entries(res.headersDistinct)) for (const value of values ?? []) headers.append(name, value);
      const status = res.statusCode ?? 0;
      const empty = NO_BODY.has(status) || asked.method === 'HEAD';
      const packed = headers.get('content-encoding')?.trim().toLowerCase();
      // Like a browser, a packed page that was cut off gives what there is of it.
      const unpack = empty
        ? null
        : packed === 'gzip' || packed === 'x-gzip'
          ? createGunzip({ flush: constants.Z_SYNC_FLUSH, finishFlush: constants.Z_SYNC_FLUSH })
          : packed === 'br'
            ? createBrotliDecompress({ flush: constants.BROTLI_OPERATION_FLUSH, finishFlush: constants.BROTLI_OPERATION_FLUSH })
            : null;
      if (unpack) {
        res.on('error', (error) => unpack.destroy(error));
        unpack.on('close', () => res.destroy());
        res.pipe(unpack);
      }
      if (empty) res.resume();
      try {
        resolve(new Response(empty ? null : (Readable.toWeb(unpack ?? res) as ReadableStream<Uint8Array>), { status, headers }));
      } catch (error) {
        res.destroy();
        reject(error instanceof Error ? error : new Error('The answer could not be read'));
      }
    });
    asked.end(body ?? undefined);
  });
}
