// Parlementer — tes DOM batas + pesan generik reset-login (v8.1.60,
// Lane 14, server sungguhan). Membuktikan di API:
//   (1) VERSI: /api/world melaporkan 8.1.60;
//   (2) Reset-login yang berhasil tetap 200 + mustChangePassword (alur
//       normal tidak rusak oleh limiter baru);
//   (3) Pesan 400 GENERIK + IDENTIK untuk email tak dikenal dan untuk
//       persetujuan yang sudah terpakai — tidak ada oracle yang membedakan
//       "persetujuan pernah ada" dari "tidak pernah ada" (sebelum v8.1.53
//       keduanya memakai pesan berbeda);
//   (4) 10 reset-login pertama dari satu IP lolos limiter (400 generik),
//       percobaan ke-11 dari IP yang sama ditolak 429 dengan pesan limiter
//       reset-login + header Retry-After + X-RateLimit-Remaining 0 — tanpa
//       menunggu pergantian jendela: 11 < 30, jadi limiter auth umum
//       30/menit TIDAK ikut menembak;
//   (5) Batas PER IP: IP lain yang belum memakai jatahnya tetap 400
//       generik (bukan 429) — tidak ada kunci akun (perintah bos v5.7.17,
//       pola yang sama seperti login).
// Jalankan: flock /tmp/parl-test.lock node test/reset-login-limit-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { testPort, testDbPath } from './test-env.js';

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3595);
const DB_PATH = testDbPath('/tmp/parlementer-reset-login-limit-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.1.98';
const RESET_LOGIN_ERROR = 'Belum ada persetujuan reset password untuk email ini, atau persetujuan sudah kedaluwarsa/terpakai. Minta lagi lewat Lupa Password bila perlu.';
const LIMIT_MESSAGE = 'Terlalu banyak percobaan masuk reset password dari alamat ini. Coba lagi nanti.';
const LIMIT = 10;
// IP TEST-NET-3 (203.0.113.0/24, RFC 5737) — pola yang sama seperti
// bot-defense-2-dom.js dan captcha-rate-limit-dom.js: X-Forwarded-For
// dihormati Express (trust proxy 1).
const IP_A = '203.0.113.221';
const IP_B = '203.0.113.222';
const IP_C = '203.0.113.223';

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

  console.log('[reset-login-limit-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'reset-login-limit-dom-test-secret', ADMIN_BOOTSTRAP_CODE: 'reset-login-limit-dom-bootstrap' },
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
    let r = await api(jarPlayer, '/api/auth/register', { email: 'reset-dom@test.local', password: 'lama12345', username: 'warga_reset_dom' });
    check('Prasyarat: pemain terdaftar', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarAdmin, '/api/auth/register', { email: 'admin-dom@test.local', password: 'rahasia123', username: 'admin_reset_dom', admin_code: 'reset-login-limit-dom-bootstrap' });
    check('Prasyarat: admin terdaftar (kode bootstrap)', r.status === 200 && r.data.ok, `status=${r.status}`);

    // --- (2) Alur normal: minta reset → admin ACC → reset-login 200 ---
    r = await api(jarPlayer, '/api/auth/forgot-password', { email: 'reset-dom@test.local', note: 'warga_reset_dom' });
    check('Prasyarat: permintaan reset tercatat', r.status === 200, `status=${r.status}`);
    r = await api(jarAdmin, '/api/admin/password-resets', undefined, 'GET');
    const prId = r.data.requests?.find((x) => x.status === 'pending')?.id;
    check('Prasyarat: permintaan terlihat di daftar admin', !!prId, `id=${prId}`);
    r = await api(jarAdmin, `/api/admin/password-resets/${prId}/decide`, { decision: 'accept' });
    check('Prasyarat: admin ACC permintaan', r.status === 200 && r.data.status === 'approved', `status=${r.status}`);
    const okLogin = await rawResetLogin('reset-dom@test.local', IP_B);
    check('Reset-login disetujui: 200 + mustChangePassword', okLogin.status === 200 && okLogin.data.ok === true && okLogin.data.mustChangePassword === true, `status=${okLogin.status}`);

    // --- (3) Pesan 400 generik + identik: terpakai vs tak dikenal ---
    const used = await rawResetLogin('reset-dom@test.local', IP_B);
    check('Reset-login persetujuan terpakai: 400 + pesan generik', used.status === 400 && used.data.error === RESET_LOGIN_ERROR, `status=${used.status} error=${(used.data.error || '').slice(0, 40)}`);
    const unknown = await rawResetLogin('tidakada@test.local', IP_B);
    check('Reset-login email tak dikenal: 400 + pesan IDENTIK', unknown.status === 400 && unknown.data.error === RESET_LOGIN_ERROR && unknown.data.error === used.data.error, `status=${unknown.status}`);

    // --- (4) Limiter khusus: 10 lolos, ke-11 kena 429 ---
    let allGeneric = true;
    let eleventh = null;
    for (let i = 1; i <= LIMIT + 1; i++) {
      const attempt = await rawResetLogin('tidakada@test.local', IP_A);
      if (i <= LIMIT) {
        if (!(attempt.status === 400 && attempt.data.error === RESET_LOGIN_ERROR)) allGeneric = false;
      } else {
        eleventh = attempt;
      }
    }
    check(`${LIMIT} reset-login pertama dari satu IP: semua 400 generik`, allGeneric);
    check(`Reset-login ke-${LIMIT + 1} dari IP sama: 429 + pesan limiter`, eleventh && eleventh.status === 429 && eleventh.data.error === LIMIT_MESSAGE, `status=${eleventh?.status} error=${(eleventh?.data.error || '').slice(0, 40)}`);
    check('429 membawa header Retry-After', !!eleventh?.headers.get('retry-after') && Number(eleventh.headers.get('retry-after')) >= 1, `Retry-After=${eleventh?.headers.get('retry-after')}`);
    check('429 membawa X-RateLimit-Remaining 0', eleventh?.headers.get('x-ratelimit-remaining') === '0', `Remaining=${eleventh?.headers.get('x-ratelimit-remaining')}`);

    // --- (5) Batas PER IP: IP lain tetap 400 generik ---
    const otherIp = await rawResetLogin('tidakada@test.local', IP_C);
    check('IP lain yang belum memakai jatah: tetap 400 generik (bukan 429)', otherIp.status === 400 && otherIp.data.error === RESET_LOGIN_ERROR, `status=${otherIp.status}`);
  } catch (e) {
    console.error('[reset-login-limit-dom] ERROR:', e);
    process.exitCode = 1;
  } finally {
    stop();
  }
  console.log(`\n[reset-login-limit-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  if (failed > 0) process.exitCode = 1;
}
await main();
