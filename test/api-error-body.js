// Parlementer — tes badan error API: JSON rusak (400) + body terlalu besar (413)
// (v8.1.10, poles backend Lane 1; error parse body harus berbahasa Indonesia,
// aman (tanpa potongan badan mentah), dan membawa requestId + header API yang
// sama seperti error route biasa).
// Memverifikasi:
//   [1] POST JSON rusak → 400, error 'Badan JSON tidak valid.';
//   [2] badan error JSON rusak TIDAK memuat pesan parser mentah
//       ('Unterminated' / 'position' / potongan body);
//   [3] JSON rusak membawa requestId di badan = header X-Request-Id
//       (ID klien yang dikirim ikut dipakai);
//   [4] JSON rusak membawa header X-Request-Id + Cache-Control: no-store
//       (X-Response-Time TIDAK ada sejak v8.1.34 — PR #142 menghapusnya
//       dari /api/auth/*, dan rute ini /api/auth/login);
//   [5] POST body >3 MB → 413, error 'Badan request terlalu besar (maks 3 MB).';
//   [6] 413 membawa requestId di badan = header X-Request-Id;
//   [7] GET /api/tidak-ada 404 membawa requestId di badan = header;
//   [8] regresi: POST login JSON valid yang gagal tetap 400 dengan pesan
//       Indonesia + requestId di badan = header (sejak v8.1.41, pembungkus
//       res.json di middleware /api/ menyisipkan requestId ke SEMUA badan
//       error — sebelumnya route membalas langsung tanpa requestId di badan,
//       hanya error handler + 404 yang menyertakannya);
//   [9] regresi: GET /api/world 200 + header lengkap + versi 8.1.98.
//   [10] POST register email tidak valid → 400 + requestId di badan;
//   [11] POST forgot-password email tidak valid → 400 + requestId di badan;
//   [12] GET /api/auth/me tanpa token → 401 'Harus login dulu.' +
//       requestId di badan (error dari guard authRequired, bukan handler).
// CATATAN: memakai http mentah (node:http) seperti test/response-time.js,
// supaya header + badan mentah terlihat apa adanya. JSON rusak dikirim
// sebagai string mentah (bukan JSON.stringify).
// Jalankan: npm run test:api-error-body
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPort, testDbPath } from './test-env.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const PORT = testPort(3578);
const DB_PATH = testDbPath('/tmp/parlementer-api-error-body.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.1.98';
const RT_RE = /^\d+\.\d{3}ms$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

// Request mentah dengan body string apa adanya (boleh JSON rusak).
function rawReq(p, method = 'GET', rawBody = null, extraHeaders = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(BASE + p, {
      method,
      headers: {
        ...(rawBody !== null ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(rawBody) } : {}),
        ...extraHeaders,
      },
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({
        status: res.statusCode,
        headers: res.headers,
        text: Buffer.concat(chunks).toString('utf8'),
      }));
      res.on('error', reject);
    });
    req.on('error', reject);
    if (rawBody !== null) req.write(rawBody);
    req.end();
  });
}
const json = (r) => { try { return JSON.parse(r.text); } catch { return {}; } };
const rtValid = (r) => {
  const v = r.headers['x-response-time'] || '';
  if (!RT_RE.test(v)) return false;
  const n = parseFloat(v);
  return Number.isFinite(n) && n >= 0 && n < 10000;
};
const apiHeadersOk = (r) => (
  (r.headers['x-request-id'] || '').length > 0
  && r.headers['cache-control'] === 'no-store'
  && rtValid(r)
);
// v8.1.34 (PR #142): /api/auth/* TIDAK membawa X-Response-Time — header
// API "lengkap" untuk rute auth = X-Request-Id + Cache-Control: no-store
// + X-Response-Time TIDAK ADA.
const apiHeadersOkAuth = (r) => (
  (r.headers['x-request-id'] || '').length > 0
  && r.headers['cache-control'] === 'no-store'
  && r.headers['x-response-time'] === undefined
);

async function main() {
  try { fs.unlinkSync(DB_PATH); } catch {}
  try { fs.unlinkSync(DB_PATH + '-wal'); } catch {}
  try { fs.unlinkSync(DB_PATH + '-shm'); } catch {}

  console.log('[api-error-body] Menyalakan server di port ' + PORT + ' ...');
  let server = null;
  let serverLog = '';
  server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'api-error-body-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', (d) => { serverLog += d; });
  server.stderr.on('data', (d) => { serverLog += d; });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  process.on('exit', stop);

  let ready = false;
  for (let i = 0; i < 40 && !ready; i++) {
    await sleep(500);
    try { const r = await fetch(BASE + '/api/world'); ready = r.ok; } catch {}
  }
  check('Server menyala & /api/world merespons', ready);
  if (!ready) { console.log(serverLog); process.exit(1); }
  const world = json(await rawReq('/api/world'));
  check('Versi server = ' + EXPECTED_VERSION, world.version === EXPECTED_VERSION, `version=${world.version}`);

  // --- [1]–[4] JSON rusak → 400 Indonesia + requestId + header API ---
  const bad = await rawReq('/api/auth/login', 'POST', '{"email": "x', { 'X-Request-Id': 'uji-api-error.1' });
  const badBody = json(bad);
  check('POST JSON rusak → 400', bad.status === 400, `status=${bad.status}`);
  check('Badan error JSON rusak = "Badan JSON tidak valid."', badBody.error === 'Badan JSON tidak valid.', `error=${badBody.error}`);
  check('Badan error TIDAK memuat pesan parser mentah', !/Unterminated|position|column|{"email"/i.test(bad.text), bad.text);
  check('requestId di badan = X-Request-Id klien', badBody.requestId === 'uji-api-error.1' && bad.headers['x-request-id'] === 'uji-api-error.1', `requestId=${badBody.requestId}`);
  check('JSON rusak membawa header API lengkap (auth: tanpa X-Response-Time)', apiHeadersOkAuth(bad), `X-Request-Id=${bad.headers['x-request-id']} Cache-Control=${bad.headers['cache-control']} X-Response-Time=${bad.headers['x-response-time']}`);

  // Tanpa X-Request-Id klien: server generate UUID + badan ikut UUID itu.
  const bad2 = await rawReq('/api/auth/login', 'POST', '{bukan json');
  const bad2Body = json(bad2);
  check('JSON rusak tanpa ID klien → 400 + UUID server', bad2.status === 400 && UUID_RE.test(bad2.headers['x-request-id'] || ''), `X-Request-Id=${bad2.headers['x-request-id']}`);
  check('requestId badan = UUID header (tanpa ID klien)', bad2Body.requestId === bad2.headers['x-request-id'], `requestId=${bad2Body.requestId}`);

  // --- [5]–[6] Body >3 MB → 413 + requestId ---
  const big = '{"a":"' + 'x'.repeat(4 * 1024 * 1024) + '"}';
  const bigRes = await rawReq('/api/auth/login', 'POST', big, { 'X-Request-Id': 'uji-api-error.besar' });
  const bigBody = json(bigRes);
  check('POST body >3 MB → 413', bigRes.status === 413, `status=${bigRes.status}`);
  check('Badan error 413 = "Badan request terlalu besar (maks 3 MB)."', bigBody.error === 'Badan request terlalu besar (maks 3 MB).', `error=${bigBody.error}`);
  check('requestId 413 di badan = X-Request-Id klien', bigBody.requestId === 'uji-api-error.besar' && bigRes.headers['x-request-id'] === 'uji-api-error.besar', `requestId=${bigBody.requestId}`);
  check('413 membawa header API lengkap (auth: tanpa X-Response-Time)', apiHeadersOkAuth(bigRes), `X-Response-Time=${bigRes.headers['x-response-time']}`);

  // --- [7] 404 API membawa requestId di badan ---
  const nf = await rawReq('/api/endpoint-tidak-ada');
  const nfBody = json(nf);
  check('GET /api/endpoint-tidak-ada 404', nf.status === 404, `status=${nf.status}`);
  check('404 API: error tetap "Endpoint tidak ditemukan."', nfBody.error === 'Endpoint tidak ditemukan.', `error=${nfBody.error}`);
  check('404 API: requestId badan = header X-Request-Id', nfBody.requestId === nf.headers['x-request-id'] && UUID_RE.test(nfBody.requestId || ''), `requestId=${nfBody.requestId}`);

  // --- [8]–[9] Regresi: login JSON valid yang gagal + /api/world ---
  const login = await rawReq('/api/auth/login', 'POST', JSON.stringify({ email: 'tidak-ada@test.local', password: 'rahasia123' }), { 'X-Request-Id': 'uji-api-error.login' });
  const loginBody = json(login);
  check('POST login JSON valid yang gagal → 400 pesan Indonesia', login.status === 400 && loginBody.error === 'Email atau kata sandi salah.', `status=${login.status} error=${loginBody.error}`);
  check('Login gagal: requestId di badan = ID klien (pembungkus res.json)', loginBody.requestId === 'uji-api-error.login' && login.headers['x-request-id'] === 'uji-api-error.login', `requestId=${loginBody.requestId}`);
  check('Login gagal: header API lengkap (auth: tanpa X-Response-Time)', apiHeadersOkAuth(login), `X-Response-Time=${login.headers['x-response-time']}`);
  const w = await rawReq('/api/world');
  check('GET /api/world 200', w.status === 200, `status=${w.status}`);
  check('GET /api/world header API lengkap', apiHeadersOk(w), `X-Request-Id=${w.headers['x-request-id']}`);

  // --- [10]–[12] Badan error route lain ikut membawa requestId ---
  const reg = await rawReq('/api/auth/register', 'POST', JSON.stringify({ email: 'bukan-email', password: 'rahasia123', username: 'wargabaru1' }), { 'X-Request-Id': 'uji-api-error.register' });
  const regBody = json(reg);
  check('POST register email tidak valid → 400', reg.status === 400 && regBody.error === 'Format email tidak valid.', `status=${reg.status} error=${regBody.error}`);
  check('Register gagal: requestId di badan = ID klien', regBody.requestId === 'uji-api-error.register', `requestId=${regBody.requestId}`);
  const forgot = await rawReq('/api/auth/forgot-password', 'POST', JSON.stringify({ email: 'bukan-email' }), { 'X-Request-Id': 'uji-api-error.forgot' });
  const forgotBody = json(forgot);
  check('POST forgot-password email tidak valid → 400', forgot.status === 400 && forgotBody.error === 'Format email tidak valid.', `status=${forgot.status} error=${forgotBody.error}`);
  check('Forgot-password gagal: requestId di badan = ID klien', forgotBody.requestId === 'uji-api-error.forgot', `requestId=${forgotBody.requestId}`);
  const me = await rawReq('/api/auth/me', 'GET', null, { 'X-Request-Id': 'uji-api-error.me' });
  const meBody = json(me);
  check('GET /api/auth/me tanpa token → 401', me.status === 401 && meBody.error === 'Harus login dulu.', `status=${me.status} error=${meBody.error}`);
  check('401 guard auth: requestId di badan = ID klien', meBody.requestId === 'uji-api-error.me', `requestId=${meBody.requestId}`);
  check('401 guard auth: header API lengkap (auth: tanpa X-Response-Time)', apiHeadersOkAuth(me), `X-Response-Time=${me.headers['x-response-time']}`);

  console.log(`\n[api-error-body] ${passed} lolos, ${failed} gagal`);
  stop();
  await sleep(300);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
