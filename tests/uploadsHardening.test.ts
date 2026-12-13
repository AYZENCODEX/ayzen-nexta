import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import * as schema from '../db/schema';
import { seedDemo } from '../db/seed';
import { createApp } from '../server/app';
import { resetStorageForTests } from '../server/lib/storage';

// Regression tests for the PR #1 upload hardening: PDFs must download (not render same-origin) and a single
// account must not be able to upload without bound.

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexta-uploadharden-'));
process.env.UPLOAD_DIR = dir;
process.env.STORAGE_DRIVER = 'local';
resetStorageForTests();

const db = drizzle(new PGlite(), { schema });
let server: Server;
let base = '';
let cookie = '';
const PW = 'Nexta@123';
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('rest-of-png-data')]);
const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF');

function upload(buf: Buffer, name: string) {
  const fd = new FormData();
  fd.append('file', new Blob([new Uint8Array(buf)], { type: 'application/octet-stream' }), name);
  fd.append('kind', 'misc');
  return fetch(base + '/api/uploads', { method: 'POST', headers: { cookie }, body: fd });
}
const idOf = async (res: Response) => ((await res.json()) as { id: string }).id;

before(async () => {
  await migrate(db, { migrationsFolder: new URL('../db/migrations', import.meta.url).pathname });
  await seedDemo(db);
  server = createApp(db, { loginLimit: 1000, uploadLimit: 2 }).listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const res = await fetch(base + '/api/auth/login', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'intern_a1', password: PW }),
  });
  assert.equal(res.status, 200, 'login intern_a1');
  cookie = (res.headers.get('set-cookie') ?? '').split(';')[0]!;
});

after(() => { server.close(); });

test('images render inline, PDFs are served as an attachment', async () => {
  const img = await upload(PNG, 'a.png');
  assert.equal(img.status, 201);
  const gotImg = await fetch(base + `/api/uploads/${await idOf(img)}`, { headers: { cookie } });
  assert.equal(gotImg.status, 200);
  assert.equal(gotImg.headers.get('content-type'), 'image/png');
  assert.equal(gotImg.headers.get('content-disposition'), 'inline');
  assert.equal(gotImg.headers.get('x-content-type-options'), 'nosniff');

  const pdf = await upload(PDF, 'b.pdf');
  assert.equal(pdf.status, 201);
  const gotPdf = await fetch(base + `/api/uploads/${await idOf(pdf)}`, { headers: { cookie } });
  assert.equal(gotPdf.status, 200);
  assert.equal(gotPdf.headers.get('content-type'), 'application/pdf');
  assert.match(gotPdf.headers.get('content-disposition') ?? '', /^attachment; filename="upload-[0-9a-f-]+\.pdf"$/);
});

test('a single account cannot upload without bound', async () => {
  let status = 0;
  let code = '';
  for (let i = 0; i < 3; i++) {
    const res = await upload(PNG, `c${i}.png`);
    status = res.status;
    if (res.status === 429) { code = ((await res.json()) as { error: { code: string } }).error.code; break; }
  }
  assert.equal(status, 429, 'third upload inside the window is refused');
  assert.equal(code, 'too_many_uploads');
});
