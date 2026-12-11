// Parlementer — tes DOM batas cek status persetujuan reset password
// (v8.1.66, Lane 14, server sungguhan). Membuktikan di API:
//   (1) VERSI: /api/world melaporkan 8.1.66;
//   (2) Alur normal tidak rusak limiter baru: status sebelum ACC =
//       approved=false, sesudah ACC = approved=true, lalu reset-login
//       dari IP yang sama tetap 200 + mustChangePassword — limiter status
//       (kunci 'forgot-status:') tidak memakan jatah limiter reset-login
//       (kunci 'reset-login:'), keduanya 10/IP/10 menit;
//   (3) 10 cek status pertama dari satu IP lolos (200), cek ke-11 dari IP
//       yang sama ditolak 429 dengan pesan limiter status + header
//       Retry-After + X-RateLimit-Remaining 0 — tanpa menunggu pergantian
//       jendela: 11 < 30, jadi limiter auth umum 30/menit TIDAK ikut
//       menembak;
//   (4) Batas PER IP: IP lain yang belum memakai jatahnya tetap 200 —
//       tidak ada kunci akun (perintah bos v5.7.17, pola yang sama seperti
//       login).
// Latar (v8.1.66): GET /api/auth/forgot-password/status adalah separuh
// lain dari loop polling reset-login — tanpa batas sendiri, limiter
// reset-login v8.1.60 bisa dilewati (deteksi persetujuan lewat status
// sampai 30/menit, lalu SATU reset-login tepat saat persetujuan muncul).
// Jalankan: flock /tmp/parl-test.lock node test/forgot-status-limit-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { testPort, testDbPath } from './test-env.js';

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3596);
const DB_PATH = testDbPath('/tmp/parlementer-forgot-status-limit-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.1.98';
const LIMIT_MESSAGE = 'Terlalu banyak pengecekan status reset password dari alamat ini. Coba lagi nanti.';
const LIMIT = 10;
// IP TEST-NET-3 (203.0.113.0/24, RFC 5737) — pola yang sama seperti
// bot-defense-2-dom.js dan captcha-rate-limit-dom.js: X-Forwarded-For
// dihormati Express (trust proxy 1).
const IP_A = '203.0.113.231';
const IP_B = '203.0.113.232';
const IP_C = '203.0.113.233';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

function makeJar() {
  let cookie = '';
  return async (url, opts = {}) => {
    const full = typeof url === 'string' && url.startsWith('/') ? BASE + url : url;
    const res = await fetch(full, {
      ...opts,
      headers: { ...(opts.headers || {}), ...(cookie ? { Cookie: cookie } : {}) },
    });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    return res;
  };
}
async function api(jar, path, body, method, extraHeaders) {
  const res = await jar(path, body === undefined && !method ? undefined : { method: method || 'POST', headers: { 'Content-Type': 'application/json', ...(extraHeaders || {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, data: await res.json().catch(() => ({})), headers: res.headers };
}
async function rawStatus(email, ip) {
  const res = await fetch(BASE + '/api/auth/forgot-password/status?email=' + encodeURIComponent(email), {
    headers: { 'X-Forwarded-For': ip },
  });
  return { status: res.status, data: await res.json().catch(() => ({})), headers: res.headers };
}
async function rawResetLogin(email, ip) {
  const res = await fetch(BASE + '/api/auth/reset-login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip },
    body: JSON.stringify({ email }),
  });
  return { status: res.status, data: await res.json().catch(() => ({})), headers: res.headers };
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[forgot-status-limit-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'forgot-status-limit-dom-test-secret', ADMIN_BOOTSTRAP_CODE: 'forgot-status-limit-dom-bootstrap' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/api/world'); up = r.ok; } catch { await sleep(250); }
    }
    check('server menyala dan /api/world merespons', up);
    if (!up) { process.exitCode = 1; return; }
    const world = await (await fetch(BASE + '/api/world')).json();
    check(`API /api/world: versi ${EXPECTED_VERSION}`, world.version === EXPECTED_VERSION, `version=${world.version}`);

    // --- Prasyarat: satu pemain + satu admin ---
    const jarPlayer = makeJar();
    const jarAdmin = makeJar();
    let r = await api(jarPlayer, '/api/auth/register', { email: 'status-dom@test.local', password: 'lama12345', username: 'warga_status_dom' });
    check('Prasyarat: pemain terdaftar', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarAdmin, '/api/auth/register', { email: 'admin-dom@test.local', password: 'rahasia123', username: 'admin_status_dom', admin_code: 'forgot-status-limit-dom-bootstrap' });
    check('Prasyarat: admin terdaftar (kode bootstrap)', r.status === 200 && r.data.ok, `status=${r.status}`);

    // --- (2) Alur normal: status false sebelum ACC, true sesudah ACC ---
    r = await api(jarPlayer, '/api/auth/forgot-password', { email: 'status-dom@test.local', note: 'warga_status_dom' });
    check('Prasyarat: permintaan reset tercatat', r.status === 200, `status=${r.status}`);
    const before = await rawStatus('status-dom@test.local', IP_C);
    check('Status sebelum ACC: 200 + approved=false', before.status === 200 && before.data.approved === false, `status=${before.status} approved=${before.data.approved}`);
    r = await api(jarAdmin, '/api/admin/password-resets', undefined, 'GET');
    const prId = r.data.requests?.find((x) => x.status === 'pending')?.id;
    check('Prasyarat: permintaan terlihat di daftar admin', !!prId, `id=${prId}`);
    r = await api(jarAdmin, `/api/admin/password-resets/${prId}/decide`, { decision: 'accept' });
    check('Prasyarat: admin ACC permintaan', r.status === 200 && r.data.status === 'approved', `status=${r.status}`);
    const after = await rawStatus('status-dom@test.local', IP_C);
    check('Status sesudah ACC: 200 + approved=true', after.status === 200 && after.data.approved === true, `status=${after.status} approved=${after.data.approved}`);
    const okLogin = await rawResetLogin('status-dom@test.local', IP_C);
    check('Reset-login sesudah cek status: 200 + mustChangePassword (jatah tidak termakan limiter status)', okLogin.status === 200 && okLogin.data.ok === true && okLogin.data.mustChangePassword === true, `status=${okLogin.status}`);

    // --- (3) Limiter khusus: 10 lolos, ke-11 kena 429 ---
    let allOk = true;
    let eleventh = null;
    for (let i = 1; i <= LIMIT + 1; i++) {
      const attempt = await rawStatus('tidakada@test.local', IP_A);
      if (i <= LIMIT) {
        if (!(attempt.status === 200 && attempt.data.approved === false)) allOk = false;
      } else {
        eleventh = attempt;
      }
    }
    check(`${LIMIT} cek status pertama dari satu IP: semua 200 + approved=false`, allOk);
    check(`Cek status ke-${LIMIT + 1} dari IP sama: 429 + pesan limiter`, eleventh && eleventh.status === 429 && eleventh.data.error === LIMIT_MESSAGE, `status=${eleventh?.status} error=${(eleventh?.data.error || '').slice(0, 40)}`);
    check('429 membawa header Retry-After', !!eleventh?.headers.get('retry-after') && Number(eleventh.headers.get('retry-after')) >= 1, `Retry-After=${eleventh?.headers.get('retry-after')}`);
    check('429 membawa X-RateLimit-Remaining 0', eleventh?.headers.get('x-ratelimit-remaining') === '0', `Remaining=${eleventh?.headers.get('x-ratelimit-remaining')}`);

    // --- (4) Batas PER IP: IP lain tetap 200 ---
    const otherIp = await rawStatus('tidakada@test.local', IP_B);
    check('IP lain yang belum memakai jatah: tetap 200 + approved=false (bukan 429)', otherIp.status === 200 && otherIp.data.approved === false, `status=${otherIp.status}`);
  } catch (e) {
    console.error('[forgot-status-limit-dom] ERROR:', e);
    process.exitCode = 1;
  } finally {
    stop();
  }
  console.log(`\n[forgot-status-limit-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  if (failed > 0) process.exitCode = 1;
}
await main();
