import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import { uploads, users } from '../db/schema';
import { seedDemo } from '../db/seed';
import { createApp } from '../server/app';
import { sniffFile } from '../server/lib/sniff';
import { LocalDriver, getStorage, resetStorageForTests } from '../server/lib/storage';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexta-uploads-'));
process.env.UPLOAD_DIR = dir;
process.env.STORAGE_DRIVER = 'local';
resetStorageForTests();

const db = drizzle(new PGlite(), { schema });
let server: Server;
let base = '';
const PW = 'Nexta@123';
const ck: Record<string, string> = {};

// tiny but real magic bytes
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('rest-of-png-data')]);
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('jfif-data')]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([1, 0, 0, 0]), Buffer.from('WEBPVP8 data')]);
const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF');
const EXE = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(200, 1)]);

async function loginAs(username: string) {
  const res = await fetch(base + '/api/auth/login', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password: PW }),
  });
  assert.equal(res.status, 200, `login ${username}`);
  return (res.headers.get('set-cookie') ?? '').split(';')[0]!;
}

function upload(who: string | null, buf: Buffer, opts: { name?: string; type?: string; kind?: string | null; field?: string } = {}) {
  const fd = new FormData();
  fd.append(opts.field ?? 'file', new Blob([new Uint8Array(buf)], { type: opts.type ?? 'application/octet-stream' }), opts.name ?? 'proof.png');
  if (opts.kind !== null) fd.append('kind', opts.kind ?? 'chat_proof');
  return fetch(base + '/api/uploads', { method: 'POST', headers: who ? { cookie: ck[who]! } : {}, body: fd });
}
const download = (who: string | null, idOrPath: string) =>
  fetch(base + (idOrPath.startsWith('/') ? idOrPath : `/api/uploads/${idOrPath}`), { headers: who ? { cookie: ck[who]! } : {} });
const errCode = async (res: Response) => ((await res.json()) as { error: { code: string } }).error.code;
type Up = { id: string; url: string; mime: string; size: number };

before(async () => {
  await migrate(db, { migrationsFolder: new URL('../db/migrations', import.meta.url).pathname });
  await seedDemo(db);
  server = createApp(db, { loginLimit: 1000 }).listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (const name of ['intern_a1', 'intern_a2', 'intern_b1', 'manager1', 'manager2', 'hr1', 'cm1']) ck[name] = await loginAs(name);
});
after(() => {
  server.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('sniffFile', () => {
  test('recognises png, jpeg, webp, pdf', () => {
    assert.deepEqual(sniffFile(PNG), { mime: 'image/png', ext: 'png' });
    assert.deepEqual(sniffFile(JPG), { mime: 'image/jpeg', ext: 'jpg' });
    assert.deepEqual(sniffFile(WEBP), { mime: 'image/webp', ext: 'webp' });
    assert.deepEqual(sniffFile(PDF), { mime: 'application/pdf', ext: 'pdf' });
  });
  test('rejects exe, html, svg, empty, RIFF-but-not-webp', () => {
    for (const b of [EXE, Buffer.from('<html><script>1</script>'), Buffer.from('<svg xmlns="x"/>'), Buffer.alloc(0), Buffer.from('RIFF\0\0\0\0WAVEfmt ')]) {
      assert.equal(sniffFile(b), null);
    }
  });
});

describe('LocalDriver', () => {
  test('put/stream/remove with random uuid names; refuses path tricks', async () => {
    const d = new LocalDriver(path.join(dir, 'drv'));
    const key = await d.put(Buffer.from('hello'), { ext: 'png' });
    assert.match(key, /^[0-9a-f-]{36}\.png$/);
    const chunks: Buffer[] = [];
    for await (const c of d.stream(key)) chunks.push(c as Buffer);
    assert.equal(Buffer.concat(chunks).toString(), 'hello');
    await d.remove(key);
    assert.equal(fs.existsSync(path.join(d.dir, key)), false);
    assert.throws(() => d.stream('../../etc/passwd'));
    assert.throws(() => d.stream('a/b.png'));
  });
  test('getStorage() uses the local dir and creates it; s3 is not implemented yet', () => {
    assert.equal((getStorage() as LocalDriver).dir, path.resolve(dir));
    assert.ok(fs.existsSync(dir));
    resetStorageForTests();
    process.env.STORAGE_DRIVER = 's3';
    assert.throws(() => getStorage(), /not implemented/);
    process.env.STORAGE_DRIVER = 'local';
    resetStorageForTests();
    getStorage();
  });
});

describe('POST /api/uploads', () => {
  test('ok png -> 201 {id,url,mime,size}; row + random-named file stored; nothing public', async () => {
    const res = await upload('intern_a1', PNG, { name: 'my secret chat.png', type: 'image/png' });
    assert.equal(res.status, 201);
    const body = (await res.json()) as Up;
    assert.equal(body.mime, 'image/png');
    assert.equal(body.size, PNG.length);
    assert.equal(body.url, `/api/uploads/${body.id}`);
    const [row] = await db.select().from(uploads).where(eq(uploads.id, body.id));
    assert.equal(row!.kind, 'chat_proof');
    assert.match(row!.path, /^[0-9a-f-]{36}\.png$/); // never the client's filename
    assert.ok(fs.existsSync(path.join(dir, row!.path)));
    const [owner] = await db.select({ id: users.id }).from(users).where(eq(users.username, 'intern_a1'));
    assert.equal(row!.ownerId, owner!.id);
  });

  test('jpeg, webp and pdf are accepted', async () => {
    for (const [buf, mime] of [[JPG, 'image/jpeg'], [WEBP, 'image/webp'], [PDF, 'application/pdf']] as const) {
      const res = await upload('intern_a1', buf, { name: 'x.bin' });
      assert.equal(res.status, 201, mime);
      assert.equal(((await res.json()) as Up).mime, mime);
    }
  });

  test('exe renamed .png (with a lying image/png mime) -> 422 and nothing written', async () => {
    const before = fs.readdirSync(dir).length;
    const res = await upload('intern_a1', EXE, { name: 'photo.png', type: 'image/png' });
    assert.equal(res.status, 422);
    assert.equal(await errCode(res), 'unprocessable');
    assert.equal(fs.readdirSync(dir).length, before);
  });

  test('png bytes under a .html name + text/html mime are stored as image/png', async () => {
    const res = await upload('intern_a1', PNG, { name: 'x.html', type: 'text/html' });
    assert.equal(res.status, 201);
    const body = (await res.json()) as Up;
    assert.equal(body.mime, 'image/png');
    const dl = await download('intern_a1', body.id);
    assert.equal(dl.headers.get('content-type'), 'image/png');
  });

  test('6 MB -> 413 payload_too_large; exactly 5 MB is fine', async () => {
    const big = Buffer.concat([PNG, Buffer.alloc(6 * 1024 * 1024)]);
    const res = await upload('intern_a1', big, { type: 'image/png' });
    assert.equal(res.status, 413);
    assert.equal(await errCode(res), 'payload_too_large');
    const exact = Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024 - PNG.length)]);
    assert.equal((await upload('intern_a1', exact, { type: 'image/png' })).status, 201);
  });

  test('validation: no file / wrong field / bad kind / empty file -> 4xx', async () => {
    const noFile = await fetch(base + '/api/uploads', { method: 'POST', headers: { cookie: ck.intern_a1! }, body: new FormData() });
    assert.equal(noFile.status, 400);
    assert.equal((await upload('intern_a1', PNG, { field: 'avatar' })).status, 400);
    assert.equal((await upload('intern_a1', PNG, { kind: 'nope' })).status, 400);
    assert.equal((await upload('intern_a1', Buffer.alloc(0))).status, 422);
  });

  test('kind defaults to misc; all four kinds accepted', async () => {
    const def = (await (await upload('intern_a1', PNG, { kind: null })).json()) as Up;
    const [row] = await db.select().from(uploads).where(eq(uploads.id, def.id));
    assert.equal(row!.kind, 'misc');
    for (const kind of ['chat_proof', 'task_proof', 'avatar', 'misc']) {
      assert.equal((await upload('intern_a1', PNG, { kind })).status, 201, kind);
    }
  });

  test('needs a session -> 401', async () => {
    assert.equal((await upload(null, PNG)).status, 401);
  });
});

describe('GET /api/uploads/:id', () => {
  let up: Up;
  before(async () => {
    up = (await (await upload('intern_a1', PNG, { name: 'shot.png', type: 'image/png' })).json()) as Up;
  });

  test('owner -> 200 with the exact bytes and the security headers', async () => {
    const res = await download('intern_a1', up.url);
    assert.equal(res.status, 200);
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), PNG);
    assert.equal(res.headers.get('content-type'), 'image/png');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('cache-control'), 'private, max-age=0');
    assert.equal(res.headers.get('content-disposition'), 'inline');
    assert.equal(res.headers.get('content-length'), String(PNG.length));
  });

  test('in-scope manager (manager1) and HR -> 200', async () => {
    assert.equal((await download('manager1', up.id)).status, 200);
    assert.equal((await download('hr1', up.id)).status, 200);
  });

  test('other manager (manager2) and other interns -> 404 not_found (never 403)', async () => {
    for (const who of ['manager2', 'intern_a2', 'intern_b1']) {
      const res = await download(who, up.id);
      assert.equal(res.status, 404, who);
      assert.equal(await errCode(res), 'not_found');
    }
  });

  test('pdf is served as application/pdf as an attachment', async () => {
    const pdf = (await (await upload('intern_a1', PDF)).json()) as Up;
    const res = await download('manager1', pdf.id);
    assert.equal(res.headers.get('content-type'), 'application/pdf');
    // a PDF is active content: it downloads instead of rendering on the app origin
    assert.match(res.headers.get('content-disposition') ?? '', /^attachment; filename="upload-[0-9a-f-]+\.pdf"$/);
  });

  test('not logged in -> 401; bad uuid -> 404; row whose file vanished -> 404', async () => {
    assert.equal((await download(null, up.id)).status, 401);
    assert.equal((await download('intern_a1', 'not-a-uuid')).status, 404);
    const gone = (await (await upload('intern_a1', PNG)).json()) as Up;
    const [row] = await db.select().from(uploads).where(eq(uploads.id, gone.id));
    fs.rmSync(path.join(dir, row!.path));
    assert.equal((await download('intern_a1', gone.id)).status, 404);
  });

  test('files are not reachable through any static path', async () => {
    const [row] = await db.select().from(uploads).where(eq(uploads.id, up.id));
    for (const p of [`/uploads/${row!.path}`, `/api/uploads/${row!.path}`]) {
      assert.notEqual((await fetch(base + p, { headers: { cookie: ck.manager1! } })).status, 200, p);
    }
  });
});
