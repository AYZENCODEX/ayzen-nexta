import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer, request, type Server } from 'node:http';
import { promisify } from 'node:util';
import { gzip, gunzip } from 'node:zlib';
import { createApp } from '../server/app';
import { mountStatic } from '../server/lib/static';

const gzipAsync = promisify(gzip);
const gunzipAsync = promisify(gunzip);

/**
 * Transport-level performance contract.
 *
 * The API was sending every JSON payload raw and the built SPA with
 * `Cache-Control: public, max-age=0`, so a view waited on bytes that gzip
 * shrinks ~80% and a returning visitor revalidated each hashed bundle. Both are
 * asserted here against a real listening server over a raw HTTP client (fetch's
 * transparent decompression would hide the headers being tested).
 */

type Db = Parameters<typeof createApp>[0];

/** A payload shaped like the big reads (a lead page / a month of logs). */
const bigRows = Array.from({ length: 200 }, (_, i) => ({
  id: i + 1,
  name: `intern ${i}`,
  stage: 'interested',
  note: 'a fairly long text field that compresses very well when repeated',
}));

type RawResponse = { status: number; headers: Record<string, string | string[] | undefined>; body: Buffer };

function rawGet(base: string, path: string, headers: Record<string, string> = {}): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const req = request(
      `${base}${path}`,
      { method: 'GET', headers: { connection: 'close', ...headers } },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
      },
    );
    req.on('error', reject);
    req.end();
  });
}

async function listen(app: any): Promise<{ server: Server; base: string }> {
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  return { server, base: `http://127.0.0.1:${port}` };
}

const header = (r: RawResponse, name: string): string =>
  String(Array.isArray(r.headers[name]) ? (r.headers[name] as string[])[0] : (r.headers[name] ?? ''));

test('JSON above the threshold is gzipped and decodes back to the same payload', async () => {
  const app = createApp({} as Db);
  app.get('/big', (_req, res) => res.json({ rows: bigRows }));
  app.get('/small', (_req, res) => res.json({ ok: true }));
  const { server, base } = await listen(app);
  try {
    const raw = await rawGet(base, '/big', { 'accept-encoding': 'identity' });
    assert.equal(raw.status, 200);
    assert.equal(header(raw, 'content-encoding'), '', 'no gzip asked for, none sent');

    const zipped = await rawGet(base, '/big', { 'accept-encoding': 'gzip' });
    assert.equal(header(zipped, 'content-encoding'), 'gzip');
    assert.match(header(zipped, 'vary'), /accept-encoding/i);
    const decoded = JSON.parse((await gunzipAsync(zipped.body)).toString('utf8'));
    assert.deepEqual(decoded, JSON.parse(raw.body.toString('utf8')));
    assert.ok(zipped.body.byteLength < raw.body.byteLength / 3, 'gzip must actually shrink a repetitive JSON body');

    const tiny = await rawGet(base, '/small', { 'accept-encoding': 'gzip' });
    assert.equal(header(tiny, 'content-encoding'), '', 'a 12-byte body must not pay for gzip');
    assert.deepEqual(JSON.parse(tiny.body.toString('utf8')), { ok: true });
  } finally {
    server.close();
  }
});

test('a body with an upstream Content-Encoding is passed through, not double-encoded', async () => {
  const precompressed = await gzipAsync(Buffer.from(JSON.stringify({ ok: true, rows: bigRows })));
  const app = createApp({} as Db);
  app.get('/already', (_req, res) => {
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Content-Type', 'application/json');
    res.send(precompressed);
  });
  const { server, base } = await listen(app);
  try {
    const r = await rawGet(base, '/already', { 'accept-encoding': 'gzip' });
    assert.equal(header(r, 'content-encoding'), 'gzip');
    // Exactly one layer of gzip: decompressing once yields JSON, not gzip bytes.
    const body = JSON.parse((await gunzipAsync(r.body)).toString('utf8'));
    assert.equal(body.ok, true);
    assert.equal(body.rows.length, 200);
  } finally {
    server.close();
  }
});

test('compress is a no-op when the client cannot expand gzip', async () => {
  const app = createApp({} as Db);
  app.get('/big', (_req, res) => res.json({ rows: bigRows }));
  const { server, base } = await listen(app);
  try {
    const r = await rawGet(base, '/big', { 'accept-encoding': 'identity' });
    assert.equal(header(r, 'content-encoding'), '');
    assert.equal(JSON.parse(r.body.toString('utf8')).rows.length, 200);
  } finally {
    server.close();
  }
});

test('compress keeps a non-compressible type untouched', async () => {
  const app = createApp({} as Db);
  app.get('/img', (_req, res) => {
    res.setHeader('Content-Type', 'image/png');
    res.send(Buffer.alloc(4096, 7));
  });
  const { server, base } = await listen(app);
  try {
    const r = await rawGet(base, '/img', { 'accept-encoding': 'gzip' });
    assert.equal(header(r, 'content-encoding'), '');
    assert.equal(r.body.byteLength, 4096);
  } finally {
    server.close();
  }
});

test('the built SPA is served with an immutable cache for hashed assets and no-cache for index.html', async () => {
  const dist = mkdtempSync(join(tmpdir(), 'nexta-dist-'));
  mkdirSync(join(dist, 'assets'), { recursive: true });
  writeFileSync(join(dist, 'assets', 'index-4f9a2c7b1e.js'), 'console.log("nexta");');
  writeFileSync(join(dist, 'index.html'), '<!doctype html><div id="root"></div>');

  const app = createApp({} as Db);
  assert.equal(mountStatic(app, dist), true);
  const { server, base } = await listen(app);
  try {
    const js = await rawGet(base, '/assets/index-4f9a2c7b1e.js');
    assert.equal(js.status, 200);
    assert.match(header(js, 'cache-control'), /immutable/);
    assert.match(header(js, 'cache-control'), /max-age=31536000/);

    const html = await rawGet(base, '/');
    assert.equal(html.status, 200);
    assert.equal(header(html, 'cache-control'), 'no-cache');

    // SPA routing still resolves deep links to the shell, uncached.
    const deep = await rawGet(base, '/nexta/leads');
    assert.equal(deep.status, 200);
    assert.equal(header(deep, 'cache-control'), 'no-cache');
    assert.match(deep.body.toString('utf8'), /id="root"/);

    // An unmapped API path must stay a JSON 404, not the HTML shell.
    const api = await rawGet(base, '/api/does-not-exist');
    assert.equal(api.status, 404);
    assert.doesNotMatch(api.body.toString('utf8'), /id="root"/);
  } finally {
    server.close();
  }
});

test('mountStatic is a no-op without a build, so the API still boots', () => {
  const app = createApp({} as Db);
  assert.equal(mountStatic(app, join(tmpdir(), 'nexta-no-such-dist-dir')), false);
});
