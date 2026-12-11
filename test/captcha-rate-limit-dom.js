// Parlementer — tes DOM batas penerbitan CAPTCHA per IP (v8.1.35,
// Lane 14, server sungguhan). Membuktikan di API:
//   (1) VERSI: /api/world melaporkan 8.1.37;
//   (2) 10 GET /api/auth/captcha pertama dari satu IP lolos (200 +
//       token + gambar PNG);
//   (3) Captcha ke-11 dari IP yang sama ditolak 429 dengan pesan
//       limiter CAPTCHA (bukan pesan limiter auth umum) + header
//       Retry-After — tanpa menunggu pergantian jendela: 11 < 30,
//       jadi limiter auth umum 30/menit TIDAK ikut menembak;
//   (4) Batas PER IP: IP lain yang belum memakai jatahnya tetap 200;
//   (5) Limiter CAPTCHA tidak meracuni ember auth umum: login dari
//       IP yang sudah kena 429 CAPTCHA tetap dijawab 400 generik
//       (bukan 429) — 11 request auth < 30.
//   (6) Header X-RateLimit-*: Limit = 10, Remaining menipis sampai 0.
// Jalankan: flock /tmp/parl-test.lock node test/captcha-rate-limit-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { testPort, testDbPath } from './test-env.js';

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3573);
const DB_PATH = testDbPath('/tmp/parlementer-captcha-rate-limit-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.1.98';
const CAPTCHA_LIMIT = 10;
const CAPTCHA_MESSAGE = 'Terlalu banyak permintaan gambar CAPTCHA dari alamat ini. Tunggu sebentar lalu coba lagi.';
// IP TEST-NET-3 (203.0.113.0/24, RFC 5737) — pola yang sama seperti
// bot-defense-2-dom.js dan auth-rate-limit-dom.js: X-Forwarded-For
// dihormati Express (trust proxy 1).
const IP_A = '203.0.113.211';
const IP_B = '203.0.113.212';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

function startServer() {
  return spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'captcha-rate-limit-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

async function waitUp(server) {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(BASE + '/api/world'); if (r.ok) return true; } catch { /* belum nyala */ }
    await sleep(250);
  }
  return false;
}

async function getCaptcha(ip) {
  const res = await fetch(BASE + '/api/auth/captcha', { headers: { 'X-Forwarded-For': ip } });
  const body = await res.json().catch(() => ({}));
  return {
    status: res.status,
    body,
    limit: res.headers.get('x-ratelimit-limit'),
    remaining: res.headers.get('x-ratelimit-remaining'),
    retryAfter: res.headers.get('retry-after'),
  };
}

async function timedLogin(email, password, ip) {
  const res = await fetch(BASE + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip },
    body: JSON.stringify({ email, password }),
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[captcha-rate-limit-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = startServer();
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  try {
    const up = await waitUp(server);
    check('server menyala dan /api/world merespons', up);
    if (!up) { process.exitCode = 1; return; }
    const world = await (await fetch(BASE + '/api/world')).json();
    check(`API /api/world: versi ${EXPECTED_VERSION}`, world.version === EXPECTED_VERSION, `version=${world.version}`);

    // --- (2) Palu 10× captcha dari IP_A: semua 200 ---
    let okCount = 0;
    let lastRemaining = null;
    let lastLimit = null;
    for (let i = 1; i <= CAPTCHA_LIMIT; i++) {
      const r = await getCaptcha(IP_A);
      if (r.status === 200 && r.body.token && typeof r.body.image === 'string' && r.body.image.startsWith('data:image/png;base64,')) okCount++;
      else check(`Captcha #${i} dari IP_A: 200 + token + gambar PNG`, false, `status=${r.status}`);
      lastRemaining = r.remaining;
      lastLimit = r.limit;
    }
    check(`${CAPTCHA_LIMIT} captcha pertama dari IP_A: 200`, okCount === CAPTCHA_LIMIT, `ok=${okCount}`);

    // --- (6) Header X-RateLimit-* dari limiter CAPTCHA ---
    check('Header X-RateLimit-Limit = 10', lastLimit === String(CAPTCHA_LIMIT), `limit=${lastLimit}`);
    check('Header X-RateLimit-Remaining = 0 sesudah jatah habis', lastRemaining === '0', `remaining=${lastRemaining}`);

    // --- (3) Captcha ke-11 dari IP_A: 429 pesan CAPTCHA ---
    const blocked = await getCaptcha(IP_A);
    check('Captcha ke-11 dari IP_A: 429', blocked.status === 429, `status=${blocked.status}`);
    check('Pesan 429 = pesan limiter CAPTCHA', blocked.body?.error === CAPTCHA_MESSAGE, `error=${blocked.body?.error}`);
    check('Header Retry-After ada di 429', !!blocked.retryAfter, `retry-after=${blocked.retryAfter}`);

    // --- (4) IP lain tidak kena imbas ---
    const other = await getCaptcha(IP_B);
    check('IP_B (belum pakai jatah): 200', other.status === 200 && !!other.body.token, `status=${other.status}`);

    // --- (5) Login dari IP_A tetap dijawab 400 generik, bukan 429 ---
    const login = await timedLogin('tidakada@example.com', 'salah12345', IP_A);
    check('Login dari IP_A sesudah 429 CAPTCHA: 400 generik (bukan 429)', login.status === 400 && login.body.error === 'Email atau kata sandi salah.', `status=${login.status}`);
  } catch (e) {
    console.error('[captcha-rate-limit-dom] ERROR:', e);
    failed++;
  } finally {
    stop();
    await sleep(500);
  }

  console.log(`\n[captcha-rate-limit-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main();
