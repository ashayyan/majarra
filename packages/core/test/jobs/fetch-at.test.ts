import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server as WebServer } from 'node:https';
import { createServer as createTcpServer, type AddressInfo, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { getCACertificates, setDefaultCACertificates } from 'node:tls';
import { brotliCompressSync, gzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fetchAt } from '../../src/jobs/fetch-at.js';

const listen = (server: Server | WebServer): Promise<number> => new Promise((done) => server.listen(0, '127.0.0.1', () => done((server.address() as AddressInfo).port)));

it('connects to the address it was given, under the name of the site', async () => {
  let hello = '';
  const server = createTcpServer((socket) => {
    socket.on('error', () => undefined);
    socket.once('data', (d) => {
      hello = d.toString('latin1');
      socket.destroy();
    });
  });
  const port = await listen(server);
  // No name server knows this name: only the address given can lead to the server.
  await expect(fetchAt(`https://rebind.example:${String(port)}/`, {}, ['127.0.0.1'])).rejects.toThrow();
  expect(hello).toContain('rebind.example');
  server.close();
});

const dir = mkdtempSync(path.join(tmpdir(), 'majarra-fetch-'));
const made = spawnSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '2', '-subj', '/CN=site.example', '-addext', 'subjectAltName=DNS:site.example,IP:127.0.0.1', '-keyout', path.join(dir, 'key'), '-out', path.join(dir, 'cert')]);

describe.skipIf(made.status !== 0)('a page over https', () => {
  let server: WebServer;
  let base: string;
  let closed = 0;
  const before = getCACertificates('default');
  beforeAll(async () => {
    const cert = readFileSync(path.join(dir, 'cert'), 'utf8');
    setDefaultCACertificates([...before, cert]);
    server = createServer({ key: readFileSync(path.join(dir, 'key')), cert }, (req, res) => {
      const body = `<p>${req.headers.host ?? ''} é</p>`;
      if (req.url === '/gzip') res.writeHead(200, { 'content-type': 'text/html', 'content-encoding': 'gzip' }).end(gzipSync(body));
      else if (req.url === '/br') res.writeHead(200, { 'content-encoding': 'br' }).end(brotliCompressSync(body));
      else if (req.url === '/moved') res.writeHead(302, { location: '/gzip' }).end();
      else if (req.url === '/nothing') res.writeHead(204).end();
      else if (req.url === '/slow') return;
      else if (req.url === '/echo') {
        let sent = '';
        req.on('data', (d: Buffer) => (sent += d.toString('utf8')));
        req.on('end', () => res.writeHead(201).end(`${req.method ?? ''} ${req.headers['content-length'] ?? 'none'} ${sent}`));
      }
      else if (req.url === '/endless') {
        const more = setInterval(() => res.write('x'.repeat(10_000)), 1);
        res.on('close', () => ((closed += 1), clearInterval(more)));
      } else res.writeHead(200, { 'content-type': 'text/html' }).end(`${body}${req.headers.accept ?? ''}`);
    });
    base = `https://site.example:${String(await listen(server))}`;
  });
  afterAll(() => {
    setDefaultCACertificates(before);
    server.closeAllConnections();
    server.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const at = (url: string, init: RequestInit = {}) => fetchAt(`${base}${url}`, init, ['127.0.0.1']);

  it('gives the page, its type and what was asked for', async () => {
    const res = await at('/', { headers: { accept: 'text/html' } });
    expect([res.status, res.headers.get('content-type')]).toEqual([200, 'text/html']);
    expect(await res.text()).toBe(`<p>${base.slice(8)} é</p>text/html`);
  });

  it('unpacks a page that was sent packed', async () => {
    expect(await (await at('/gzip')).text()).toContain(' é</p>');
    expect(await (await at('/br')).text()).toContain(' é</p>');
  });

  it('sends what it is given, with the method it is given', async () => {
    const res = await at('/echo', { method: 'POST', body: '{"city":"Riyād"}' });
    expect([res.status, await res.text()]).toEqual([201, 'POST 17 {"city":"Riyād"}']);
    expect(await (await at('/echo', { method: 'DELETE' })).text()).toBe('DELETE none ');
    const head = await at('/gzip', { method: 'HEAD' });
    expect([head.status, await head.text()]).toEqual([200, '']);
  });

  it('gives a redirect back and does not follow it', async () => {
    const res = await at('/moved');
    expect([res.status, res.headers.get('location')]).toEqual([302, '/gzip']);
    await res.body?.cancel();
    expect((await at('/nothing')).status).toBe(204);
  });

  it('stops on cancel, before the answer and in the middle of it', async () => {
    const stop = new AbortController();
    const slow = at('/slow', { signal: stop.signal });
    setTimeout(() => stop.abort(), 50);
    await expect(slow).rejects.toThrow();
    const reader = (await at('/endless')).body?.getReader();
    await reader?.read();
    await reader?.cancel();
    await expect.poll(() => closed).toBe(1);
  });

  it('still checks whose certificate it is', async () => {
    await expect(fetchAt(base.replace('site.example', 'other.example'), {}, ['127.0.0.1'])).rejects.toThrow(/altnames|does not match/i);
  });
});
