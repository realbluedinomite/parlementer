// Parlementer — tes header X-RateLimit-* di rute yang dibatasi
// (v8.1.08, poles backend Lane 1; draft IETF rate-limit — klien tahu
// sisa jatah + kapan jendela reset tanpa menunggu 429).
// Memverifikasi:
//   [1] POST /api/auth/login (gagal, tanpa akun) membawa ketiga header:
//       Limit=30, Remaining 0..29, Reset detik epoch dalam 60 detik ke
//       depan;
//   [2] login kedua: Remaining turun TEPAT 1 + Reset sama (satu jendela);
//   [3] GET /api/world (tanpa limiter) TIDAK membawa header X-RateLimit-*;
//   [4] login beruntun sampai 429: 429 membawa Limit=30, Remaining=0,
//       Reset + Retry-After 1..60 tetap ada (regresi v8.0.44);
//   [5] regresi: X-Request-Id v8.0.59 + Cache-Control: no-store v8.0.60
//       tetap ada di respons login; X-Response-Time v8.0.91 TIDAK LAGI
//       ada sejak v8.1.34 (PR #142: dihapus dari /api/auth/* supaya
//       waktu respons login tidak bisa ditebak).
// CATATAN: memakai http mentah (node:http) seperti
// test/rate-limit-retry-after.js, supaya header terlihat apa adanya.
// Jalankan: npm run test:rate-limit-headers
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPort, testDbPath } from './test-env.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const PORT = testPort(3576);
const DB_PATH = testDbPath('/tmp/parlementer-rate-limit-headers.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.1.98';
const AUTH_LIMIT = 30;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

// Request mentah (JSON) — header terlihat apa adanya.
function rawReq(p, method = 'GET', body = null) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const req = http.request(BASE + p, {
      method,
      headers: {
        ...(data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}),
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
    if (data) req.write(data);
    req.end();
  });
}
const json = (r) => { try { return JSON.parse(r.text); } catch { return {}; } };
const loginFail = () => rawReq('/api/auth/login', 'POST', { email: 'tidak-ada@test.local', password: 'rahasia123' });
// Nilai ketiga header valid: Limit = 30, Remaining bilangan bulat
// 0..30, Reset detik epoch (di masa depan, paling jauh 60 detik —
/// jendela auth 1 menit).
function rlHeaders(r) {
  return {
    limit: r.headers['x-ratelimit-limit'],
    remaining: r.headers['x-ratelimit-remaining'],
    reset: r.headers['x-ratelimit-reset'],
  };
}
function rlValid(r, detailLabel = '') {
  const h = rlHeaders(r);
  if (h.limit === undefined || h.remaining === undefined || h.reset === undefined) {
    return { ok: false, detail: `${detailLabel} header hilang: limit=${h.limit} remaining=${h.remaining} reset=${h.reset}` };
  }
  if (Number(h.limit) !== AUTH_LIMIT) return { ok: false, detail: `${detailLabel} Limit=${h.limit}, harap ${AUTH_LIMIT}` };
  const rem = Number(h.remaining);
  if (!Number.isInteger(rem) || rem < 0 || rem > AUTH_LIMIT) {
    return { ok: false, detail: `${detailLabel} Remaining bukan 0..${AUTH_LIMIT}: ${h.remaining}` };
  }
  const reset = Number(h.reset);
  const nowSec = Math.floor(Date.now() / 1000);
  if (!Number.isInteger(reset) || reset <= nowSec || reset > nowSec + 60) {
    return { ok: false, detail: `${detailLabel} Reset di luar (sekarang, +60 dtk]: ${h.reset} (sekarang ${nowSec})` };
  }
  return { ok: true, detail: `${detailLabel} Limit=${h.limit} Remaining=${h.remaining} Reset=${h.reset}` };
}

async function main() {
  try { fs.unlinkSync(DB_PATH); } catch {}
  try { fs.unlinkSync(DB_PATH + '-wal'); } catch {}
  try { fs.unlinkSync(DB_PATH + '-shm'); } catch {}

  console.log('[rate-limit-headers] Menyalakan server di port ' + PORT + ' ...');
  let server = null;
  let serverLog = '';
  server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'rate-limit-headers-test-secret' },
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

  // --- [1] Login gagal pertama membawa ketiga header ---
  const l1 = await loginFail();
  check('POST /api/auth/login akun tak dikenal bukan 200/429', l1.status !== 200 && l1.status !== 429, `status=${l1.status}`);
  const v1 = rlValid(l1, 'login#1');
  check('Login#1 membawa X-RateLimit-* yang valid', v1.ok, v1.detail);

  // --- [2] Login kedua: Remaining turun tepat 1, Reset sama ---
  const l2 = await loginFail();
  const v2 = rlValid(l2, 'login#2');
  check('Login#2 membawa X-RateLimit-* yang valid', v2.ok, v2.detail);
  check('Remaining turun TEPAT 1 (satu jendela, satu IP)',
    Number(rlHeaders(l1).remaining) - Number(rlHeaders(l2).remaining) === 1,
    `login#1=${rlHeaders(l1).remaining} login#2=${rlHeaders(l2).remaining}`);
  check('Reset SAMA di dua login berurutan (satu jendela)',
    rlHeaders(l1).reset === rlHeaders(l2).reset,
    `reset#1=${rlHeaders(l1).reset} reset#2=${rlHeaders(l2).reset}`);

  // --- [3] /api/world (tanpa limiter) TIDAK membawa header ---
  const w = await rawReq('/api/world');
  const hw = rlHeaders(w);
  check('GET /api/world 200', w.status === 200, `status=${w.status}`);
  check('GET /api/world TIDAK membawa X-RateLimit-*',
    hw.limit === undefined && hw.remaining === undefined && hw.reset === undefined,
    `limit=${hw.limit} remaining=${hw.remaining} reset=${hw.reset}`);

  // --- [4] Login beruntun sampai 429 ---
  // Sudah 2 login dari 30 jatah; ~28 lagi cukup — loop sampai 65 untuk
  // menahan bila jendela berganti di tengah jalan (hitung ulang dari 1).
  let auth429 = null;
  for (let i = 0; i < 65 && !auth429; i++) {
    const r = await loginFail();
    if (r.status === 429) auth429 = r;
  }
  check('Login beruntun akhirnya ditolak 429', !!auth429, auth429 ? '429 tercapai' : 'tidak ada 429 dalam 65 percobaan');
  if (auth429) {
    const v429 = rlValid(auth429, '429');
    check('429 membawa X-RateLimit-* yang valid', v429.ok, v429.detail);
    check('429: Remaining = 0 (jatah habis)', rlHeaders(auth429).remaining === '0', `Remaining=${rlHeaders(auth429).remaining}`);
    const ra = Number(auth429.headers['retry-after']);
    check('429 tetap membawa Retry-After 1..60 (regresi v8.0.44)',
      Number.isInteger(ra) && ra >= 1 && ra <= 60, `Retry-After=${auth429.headers['retry-after']}`);
  } else {
    check('429 membawa X-RateLimit-* yang valid', false, 'tidak ada respons 429');
    check('429: Remaining = 0 (jatah habis)', false, 'tidak ada respons 429');
    check('429 tetap membawa Retry-After 1..60 (regresi v8.0.44)', false, 'tidak ada respons 429');
  }

  // --- [5] Regresi: header API lama tetap ada di respons login ---
  // v8.1.34 (PR #142): X-Response-Time DIHAPUS dari /api/auth/* — login
  // TIDAK BOLEH lagi membawanya (anti tebak waktu); X-Request-Id dan
  // Cache-Control: no-store tetap ada.
  check('Login TIDAK membawa X-Response-Time (v8.1.34, /api/auth/* dikecualikan)', l1.headers['x-response-time'] === undefined, `X-Response-Time=${l1.headers['x-response-time']}`);
  check('Login tetap membawa X-Request-Id', typeof l1.headers['x-request-id'] === 'string' && l1.headers['x-request-id'].length > 0, `id=${l1.headers['x-request-id']}`);
  check('Login tetap membawa Cache-Control: no-store', l1.headers['cache-control'] === 'no-store', `Cache-Control=${l1.headers['cache-control']}`);

  console.log(`\n[rate-limit-headers] ${passed} lolos, ${failed} gagal`);
  stop();
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
