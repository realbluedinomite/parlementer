// Parlementer — tes requestId di badan penolakan middleware API: 429 limiter + 403 banned
// (v8.1.39, poles backend Lane 1; standar yang sama dengan error handler pusat:
// 400/413/404/500 sudah membawa requestId sejak v8.1.10, tapi penolakan limiter
// dbRateLimit (429) dan penjaga akun banned (403) masih membalas { error } polos —
// laporan "saya kena 429/403" tidak bisa dilacak ke baris log server).
// Memverifikasi:
//   [1] daftar + login → 200 (setup akun uji);
//   [2] GET /api/shop sebelum ban → 200 (kontrol: penjaga loloskan akun sehat);
//   [3] GET /api/shop sesudah ban via DB → 403, error menyebut banned;
//   [4] 403 banned membawa requestId di badan = header X-Request-Id;
//   [5] 403 banned membawa header API lengkap (X-Request-Id + no-store +
//       X-Response-Time);
//   [6] login gagal beruntun sampai limiter auth 30/menit/IP habis → 429
//       (2 request auth sebelumnya + 28 login = percobaan ke-29 yang ditolak);
//   [7] 429 membawa pesan Indonesia + requestId badan = X-Request-Id klien;
//   [8] 429 membawa Retry-After 1..60 + X-RateLimit-Limit 30 + Remaining 0
//       + header API auth (X-Request-Id + no-store — TANPA X-Response-Time:
//       /api/auth/* sengaja dikecualikan sejak v8.1.07, Lane 14, supaya
//       waktu proses auth tidak membocorkan sinyal enumerasi akun);
//   [9] regresi: GET /api/world 200 + header lengkap, badan sukses TANPA
//       requestId; 404 API tetap membawa requestId.
// CATATAN: memakai http mentah (node:http) seperti test/api-error-body.js,
// supaya header + set-cookie terlihat apa adanya. Ban/unban langsung ke DB
// (PRAGMA busy_timeout 30000 — server bisa menahan kunci tulis saat tick).
// Jalankan: npm run test:api-error-requestid
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { testPort, testDbPath } from './test-env.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const PORT = testPort(3579);
const DB_PATH = testDbPath('/tmp/parlementer-api-error-requestid.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.1.98';
const RT_RE = /^\d+\.\d{3}ms$/;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

// Request mentah dengan body JSON (objek) atau string apa adanya.
function rawReq(p, method = 'GET', body = null, extraHeaders = {}) {
  return new Promise((resolve, reject) => {
    const rawBody = body === null ? null : (typeof body === 'string' ? body : JSON.stringify(body));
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

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[api-error-requestid] Menyalakan server di port ' + PORT + ' ...');
  let server = null;
  let serverLog = '';
  server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'api-error-requestid-test-secret' },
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
  // Sejajarkan ke jendela limiter yang segar: jendela dbRateLimit dihitung
  // dari epoch (60 dtk, bukan sliding) — bila tes mulai dekat batas
  // jendela, hitungan me-reset di tengah hammering dan 429 tidak pernah
  // muncul (flake 14/7, run 9 Des 08:56 WIB: hanya 21 dari 42 request
  // terhitung karena rollover jendela). Bila sisa jendela < 10 dtk,
  // tunggu sampai jendela berikutnya supaya 2 request setup + 28 login
  // hammering jatuh dalam satu jendela yang sama dan percobaan ke-29
  // deterministik ditolak.
  const __sisaJendela = 60000 - (Date.now() % 60000);
  if (__sisaJendela < 10000) await sleep(__sisaJendela + 50);
  const world = json(await rawReq('/api/world'));
  check('Versi server = ' + EXPECTED_VERSION, world.version === EXPECTED_VERSION, `version=${world.version}`);

  // --- [1] Setup: daftar + login akun uji (2 request /api/auth/) ---
  const reg = await rawReq('/api/auth/register', 'POST', { email: 'reqid-banned@test.local', password: 'rahasia123', username: 'reqid_banned' });
  check('Daftar akun uji → 200', reg.status === 200, `status=${reg.status} ${reg.text.slice(0, 120)}`);
  const login = await rawReq('/api/auth/login', 'POST', { email: 'reqid-banned@test.local', password: 'rahasia123' });
  const loginBody = json(login);
  check('Login akun uji → 200', login.status === 200 && !!loginBody.user, `status=${login.status}`);
  const setCookie = login.headers['set-cookie'];
  const cookie = Array.isArray(setCookie) ? setCookie[0].split(';')[0] : (setCookie || '').split(';')[0];
  check('Login memberi cookie sesi', cookie.length > 0, `cookie=${cookie.slice(0, 30)}...`);
  const userId = loginBody.user?.id;

  // --- [2]–[5] 403 banned: kontrol 200 sebelum ban, 403 + requestId sesudah ban ---
  const shopOk = await rawReq('/api/shop', 'GET', null, { Cookie: cookie });
  check('GET /api/shop sebelum ban → 200 (kontrol)', shopOk.status === 200, `status=${shopOk.status}`);
  const db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA busy_timeout = 30000;');
  db.prepare('UPDATE users SET is_banned = 1 WHERE id = ?').run(userId);
  check('Ban via DB langsung: is_banned=1', db.prepare('SELECT is_banned FROM users WHERE id = ?').get(userId)?.is_banned === 1);
  const banned = await rawReq('/api/shop', 'GET', null, { Cookie: cookie });
  const bannedBody = json(banned);
  check('GET /api/shop sesudah ban → 403', banned.status === 403, `status=${banned.status}`);
  check('Badan 403 menyebut banned', typeof bannedBody.error === 'string' && /banned/i.test(bannedBody.error), `error=${bannedBody.error}`);
  check('requestId 403 di badan = header X-Request-Id', bannedBody.requestId === banned.headers['x-request-id'] && (bannedBody.requestId || '').length > 0, `requestId=${bannedBody.requestId}`);
  check('403 banned membawa header API lengkap', apiHeadersOk(banned), `X-Response-Time=${banned.headers['x-response-time']}`);
  db.prepare('UPDATE users SET is_banned = 0 WHERE id = ?').run(userId);
  db.close();

  // --- [6]–[8] 429 limiter auth: 2 request auth sudah dipakai, 28 login
  // gagal lagi diizinkan, percobaan ke-29 ditolak (30/menit/IP) ---
  let first429 = 0;
  let last429 = null;
  for (let i = 1; i <= 40; i++) {
    const r = await rawReq('/api/auth/login', 'POST', { email: 'tidak-ada@test.local', password: 'rahasia123' }, { 'X-Request-Id': 'uji-reqid-429' });
    if (r.status === 429) { first429 = i; last429 = r; break; }
  }
  check('Limiter auth habis → 429 ditemukan', first429 > 0 && first429 <= 40, `percobaan ke-${first429 || '?'}`);
  check('429 tepat di percobaan ke-29 (2 auth sebelumnya + 28 login)', first429 === 29, `percobaan ke-${first429}`);
  if (last429) {
    const b429 = json(last429);
    check('Badan 429 = pesan Indonesia', b429.error === 'Terlalu banyak percobaan. Tunggu sebentar.', `error=${b429.error}`);
    check('requestId 429 di badan = X-Request-Id klien', b429.requestId === 'uji-reqid-429' && last429.headers['x-request-id'] === 'uji-reqid-429', `requestId=${b429.requestId}`);
    const retryAfter = Number(last429.headers['retry-after']);
    check('429 membawa Retry-After 1..60', Number.isFinite(retryAfter) && retryAfter >= 1 && retryAfter <= 60, `Retry-After=${last429.headers['retry-after']}`);
    check('429 membawa X-RateLimit-Limit 30 + Remaining 0', last429.headers['x-ratelimit-limit'] === '30' && last429.headers['x-ratelimit-remaining'] === '0', `Limit=${last429.headers['x-ratelimit-limit']} Remaining=${last429.headers['x-ratelimit-remaining']}`);
    check('429 membawa header API auth (X-Request-Id + no-store, TANPA X-Response-Time)', (last429.headers['x-request-id'] || '').length > 0 && last429.headers['cache-control'] === 'no-store' && last429.headers['x-response-time'] === undefined, `X-Request-Id=${last429.headers['x-request-id']} X-Response-Time=${last429.headers['x-response-time']}`);
  } else {
    check('Badan 429 = pesan Indonesia', false, 'tidak ada 429');
    check('requestId 429 di badan = X-Request-Id klien', false, 'tidak ada 429');
    check('429 membawa Retry-After 1..60', false, 'tidak ada 429');
    check('429 membawa X-RateLimit-Limit 30 + Remaining 0', false, 'tidak ada 429');
    check('429 membawa header API auth (X-Request-Id + no-store, TANPA X-Response-Time)', false, 'tidak ada 429');
  }

  // --- [9] Regresi: /api/world 200 tanpa requestId di badan + 404 tetap ber-requestId ---
  const w = await rawReq('/api/world');
  check('GET /api/world 200 + header API lengkap', w.status === 200 && apiHeadersOk(w), `status=${w.status}`);
  check('Badan sukses TANPA requestId (hanya error yang membawa)', json(w).requestId === undefined);
  const nf = await rawReq('/api/endpoint-tidak-ada');
  check('404 API tetap membawa requestId di badan = header', json(nf).requestId === nf.headers['x-request-id'], `requestId=${json(nf).requestId}`);

  console.log(`\n[api-error-requestid] ${passed} lolos, ${failed} gagal`);
  stop();
  await sleep(300);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
