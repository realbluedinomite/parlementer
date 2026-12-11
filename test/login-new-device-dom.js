// Parlementer — tes pemberitahuan login dari perangkat baru (v8.1.82, Lane 14).
// Membuktikan (server sungguhan + API):
//   (1) login dari perangkat yang sama dengan saat registrasi: 200, TANPA
//       notifikasi (perangkat pertama bukan "baru" — belum ada pembanding);
//   (2) login dari deviceId yang belum pernah tercatat — sementara akun
//       sudah punya perangkat lain yang dikenal: 200 + SATU notifikasi
//       in-game "Login dari Perangkat Baru" (isi menyebut IP login);
//   (3) login lagi dari perangkat baru yang sama: 200, notifikasi TETAP 1
//       (tidak spam — perangkat kini sudah dikenal);
//   (4) login tanpa deviceId: 200, notifikasi tetap 1 (klien lama tidak
//       dinilai);
//   (5) login gagal (password salah) dari perangkat baru: 400, TANPA
//       notifikasi baru (hanya login BERHASIL yang dinilai);
//   (6) pemain lain yang login dari perangkat baru mendapat notifikasinya
//       sendiri — hitungan pemain A tidak ikut bertambah (per akun).
// BUKAN kunci akun: semua login di atas tetap berhasil (200) — hanya
// pemberitahuan, sesuai perintah bos v5.7.17 (kunci brute-force login
// dicabut dan tidak dipasang ulang).
// Jalankan: node test/login-new-device-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3598);
const DB_PATH = testDbPath('/tmp/parlementer-login-new-device.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.1.98';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

// Baca langsung DB server (pola deposito-bank-dom.js): server menahan kunci
// tulis saat tick — busy_timeout 30 dtk supaya baca tes menunggu, bukan gagal.
function dbGet(sqlText, params = []) {
  const db = new DatabaseSync(DB_PATH);
  try {
    db.exec('PRAGMA busy_timeout = 30000;');
    return db.prepare(sqlText).get(...params) || null;
  } finally { db.close(); }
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
async function api(jar, path, body, method) {
  const res = await jar(path, body === undefined && !method ? undefined : { method: method || 'POST', headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

function citizenIdFor(email) {
  const user = dbGet('SELECT id FROM users WHERE email = ?', [email]);
  if (!user) return null;
  const cit = dbGet('SELECT id FROM citizens WHERE user_id = ?', [user.id]);
  return cit ? cit.id : null;
}
function newDeviceNotifCount(citizenId) {
  const row = dbGet("SELECT COUNT(*) AS n FROM notifications WHERE citizen_id = ? AND title = 'Login dari Perangkat Baru'", [citizenId]);
  return Number(row?.n || 0);
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[login-new-device-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'login-new-device-dom-test-secret' },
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
    check('API /api/world: versi 8.1.98', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // ---- Pemain A: registrasi dari perangkat pertama ----
    const jarA = makeJar();
    let r = await api(jarA, '/api/auth/register', { email: 'baru-a@test.local', password: 'rahasia123', username: 'warga_baru_a', deviceId: 'dev-new-a-1111', deviceFp: 'aabbccdd00112233' });
    check('Register pemain A berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
    const citA = citizenIdFor('baru-a@test.local');
    check('Warga A tercatat (citizen_id ada)', !!citA, `citizen=${citA}`);

    // (1) Login dari perangkat yang sama: tanpa notifikasi.
    r = await api(makeJar(), '/api/auth/login', { email: 'baru-a@test.local', password: 'rahasia123', deviceId: 'dev-new-a-1111', deviceFp: 'aabbccdd00112233' });
    check('Login perangkat pertama berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
    check('Login perangkat pertama: TANPA notifikasi perangkat baru', newDeviceNotifCount(citA) === 0, `notif=${newDeviceNotifCount(citA)}`);

    // (2) Login dari perangkat baru: notifikasi muncul sekali.
    r = await api(makeJar(), '/api/auth/login', { email: 'baru-a@test.local', password: 'rahasia123', deviceId: 'dev-new-a-2222', deviceFp: 'aabbccdd44556677' });
    check('Login perangkat baru berhasil (tidak diblokir)', r.status === 200 && r.data.ok, `status=${r.status}`);
    check('Login perangkat baru: SATU notifikasi in-game', newDeviceNotifCount(citA) === 1, `notif=${newDeviceNotifCount(citA)}`);
    const notif = dbGet("SELECT content FROM notifications WHERE citizen_id = ? AND title = 'Login dari Perangkat Baru'", [citA]);
    check('Notifikasi menyebut IP login + saran ganti password', !!notif && notif.content.includes('127.0.0.1') && notif.content.includes('ganti password'), `content=${(notif?.content || '').slice(0, 80)}...`);

    // (3) Login lagi dari perangkat baru yang sama: tidak spam.
    r = await api(makeJar(), '/api/auth/login', { email: 'baru-a@test.local', password: 'rahasia123', deviceId: 'dev-new-a-2222', deviceFp: 'aabbccdd44556677' });
    check('Login ulang perangkat baru berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
    check('Login ulang perangkat baru: notifikasi TETAP 1', newDeviceNotifCount(citA) === 1, `notif=${newDeviceNotifCount(citA)}`);

    // (4) Login tanpa deviceId: tidak dinilai, tidak spam.
    r = await api(makeJar(), '/api/auth/login', { email: 'baru-a@test.local', password: 'rahasia123' });
    check('Login tanpa deviceId berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
    check('Login tanpa deviceId: notifikasi tetap 1', newDeviceNotifCount(citA) === 1, `notif=${newDeviceNotifCount(citA)}`);

    // (5) Login gagal dari perangkat baru: tanpa notifikasi.
    r = await api(makeJar(), '/api/auth/login', { email: 'baru-a@test.local', password: 'salah12345', deviceId: 'dev-new-a-3333', deviceFp: 'aabbccdd88990011' });
    check('Login password salah ditolak 400', r.status === 400, `status=${r.status}`);
    check('Login gagal: TANPA notifikasi perangkat baru', newDeviceNotifCount(citA) === 1, `notif=${newDeviceNotifCount(citA)}`);

    // (6) Pemain B terpisah: notifikasi per akun.
    const jarB = makeJar();
    r = await api(jarB, '/api/auth/register', { email: 'baru-b@test.local', password: 'rahasia123', username: 'warga_baru_b', deviceId: 'dev-new-b-1111', deviceFp: 'aabbccdd00112233' });
    check('Register pemain B berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
    const citB = citizenIdFor('baru-b@test.local');
    r = await api(makeJar(), '/api/auth/login', { email: 'baru-b@test.local', password: 'rahasia123', deviceId: 'dev-new-b-2222', deviceFp: 'aabbccdd44556677' });
    check('Login B dari perangkat baru berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
    check('Pemain B mendapat 1 notifikasi perangkat baru', newDeviceNotifCount(citB) === 1, `notifB=${newDeviceNotifCount(citB)}`);
    check('Notifikasi pemain A tidak ikut bertambah', newDeviceNotifCount(citA) === 1, `notifA=${newDeviceNotifCount(citA)}`);
  } catch (e) {
    console.error('[login-new-device-dom] ERROR:', e);
    process.exitCode = 1;
  } finally {
    stop();
  }
  console.log(`\n[login-new-device-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : process.exitCode || 0;
}

main();
