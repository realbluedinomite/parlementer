// Parlementer — tes DOM anti-enumerasi lewat waktu forgot-password
// (v8.1.05, Lane 14, server sungguhan). Pelengkap anti-enumerasi login
// v8.0.42 + register v8.0.88: pesan generik forgot-password sudah sama
// untuk email terdaftar/tidak, tapi WAKTU masih bocor — email tak
// terdaftar dijawab dalam ~1 ms (hanya lookup DB) sementara email
// terdaftar membayar INSERT password_resets + notifikasi ke semua admin
// (puluhan ms). Selisih itu cukup menebak email mana yang punya akun
// hanya dari waktu, walau limiter 10/jam/IP menghalangi probe massal.
// Membuktikan di API:
//   (1) VERSI: /api/world melaporkan 8.1.05;
//   (2) Email tak terdaftar: 200 + pesan generik + bayar bcrypt dummy
//       (>= 10 ms), diulang 3×;
//   (3) Email terdaftar: 200 + pesan generik YANG SAMA + bayar bcrypt
//       dummy (>= 10 ms); permintaan kedua (sudah ada yang aktif) juga
//       200 + generik + >= 10 ms (dedupe, tidak duplikat baris);
//   (4) Baris password_resets: TEPAT 1 untuk akun terdaftar, 0 untuk
//       email tak terdaftar (dicek langsung di SQLite sesudah server
//       berhenti — perbaikan waktu tidak boleh mengubah perilaku data).
// Ambang 10 ms sengaja longgar (bcrypt cost 10 terukur ~100 ms; mesin
// jauh lebih cepat pun tetap >= 20 ms) supaya tes stabil, sementara
// jalur tanpa bcrypt terukur < 5 ms — masih terpisah jelas.
// Jalankan: flock /tmp/parl-test.lock node test/forgot-timing-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3529);
const DB_PATH = testDbPath('/tmp/parlementer-forgot-timing-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.1.98';
const GENERIC_MESSAGE = 'Bila email ini terdaftar, permintaanmu sudah dicatat. Admin akan meninjaunya — cek kembali di halaman ini dengan email yang sama.';
const MIN_BCRYPT_MS = 10;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

async function timedForgot(email) {
  const t0 = Date.now();
  const res = await fetch(BASE + '/api/auth/forgot-password', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  });
  const ms = Date.now() - t0;
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body, ms };
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[forgot-timing-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'forgot-timing-dom-test-secret' },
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

    // --- Prasyarat: satu akun terdaftar ---
    const seedRes = await fetch(BASE + '/api/auth/register', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'lupa@test.local', username: 'warga_lupa', password: 'benar12345' }),
    });
    const seedBody = await seedRes.json().catch(() => ({}));
    check('Prasyarat: akun terdaftar', seedRes.status === 200, `status=${seedRes.status} ${JSON.stringify(seedBody).slice(0, 80)}`);

    // --- (2) Email tak terdaftar: 200 generik + bayar bcrypt dummy ---
    // Diulang 3×: pemanggilan pertama ikut membayar pembuatan hash dummy
    // sekali (~100 ms), jadi semuanya harus >= ambang.
    for (let i = 1; i <= 3; i++) {
      const r = await timedForgot('tidakada@test.local');
      check(`Email tak terdaftar #${i}: 200 + pesan generik`, r.status === 200 && r.body.ok === true && r.body.message === GENERIC_MESSAGE, `status=${r.status} message=${String(r.body.message || '').slice(0, 40)}`);
      check(`Email tak terdaftar #${i}: bayar bcrypt dummy (>= ${MIN_BCRYPT_MS} ms)`, r.ms >= MIN_BCRYPT_MS, `${r.ms}ms`);
    }

    // --- (3) Email terdaftar: 200 + pesan generik SAMA + bayar bcrypt ---
    const r1 = await timedForgot('lupa@test.local');
    check('Email terdaftar: 200 + pesan generik (sama)', r1.status === 200 && r1.body.ok === true && r1.body.message === GENERIC_MESSAGE, `status=${r1.status} ${r1.ms}ms`);
    check(`Email terdaftar: bayar bcrypt dummy (>= ${MIN_BCRYPT_MS} ms)`, r1.ms >= MIN_BCRYPT_MS, `${r1.ms}ms`);
    // Permintaan kedua: sudah ada yang aktif — tetap 200 generik + >= 10 ms.
    const r2 = await timedForgot('lupa@test.local');
    check('Email terdaftar (ulang, sudah aktif): 200 + pesan generik', r2.status === 200 && r2.body.ok === true && r2.body.message === GENERIC_MESSAGE, `status=${r2.status} ${r2.ms}ms`);
    check(`Email terdaftar (ulang): bayar bcrypt dummy (>= ${MIN_BCRYPT_MS} ms)`, r2.ms >= MIN_BCRYPT_MS, `${r2.ms}ms`);

    // --- Kontrol: format email tidak valid tetap 400 (jalur ini memang
    // tidak membayar bcrypt dummy — format check mendahului, sama seperti
    // login/register; sinyalnya format, bukan keberadaan akun). ---
    const bad = await timedForgot('bukan-email');
    check('Email format tidak valid: 400', bad.status === 400, `status=${bad.status}`);
  } catch (e) {
    console.error('[forgot-timing-dom] ERROR:', e);
    failed++;
  } finally {
    stop();
    await sleep(500);
  }

  // --- (4) Baris password_resets sesudah server berhenti ---
  try {
    const db = new DatabaseSync(DB_PATH, { readOnly: true });
    db.exec('PRAGMA busy_timeout = 30000;');
    const user = db.prepare('SELECT id FROM users WHERE email = ?').get('lupa@test.local');
    const rows = db.prepare('SELECT COUNT(*) AS n FROM password_resets WHERE user_id = ?').get(user?.id ?? -1);
    const total = db.prepare('SELECT COUNT(*) AS n FROM password_resets').get();
    check('DB: TEPAT 1 baris reset untuk akun terdaftar', rows?.n === 1, `n=${rows?.n}`);
    check('DB: total baris reset = 1 (email tak terdaftar tidak membuat baris)', total?.n === 1, `total=${total?.n}`);
    db.close();
  } catch (e) {
    console.error('[forgot-timing-dom] ERROR cek DB:', e);
    failed++;
  }

  console.log(`\n[forgot-timing-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main();
