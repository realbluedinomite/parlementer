// Parlementer — tes DOM kurangi emas admin (v8.1.53, perintah pemilik 9 Des 2026).
// Penyebab: bos salah transfer 80.000 emas ke pemain LIO — admin tidak punya
// cara mengurangi emas: POST /api/admin/gold hanya TAMBAH (menolak ≤0) dan
// gift-all juga menolak ≤0, jadi koreksi transfer mustahil tanpa endpoint baru.
// Membuktikan (di jsdom + server sungguhan):
//   (1) API: POST /api/admin/gold-deduct mengurangi emas pemain (200),
//       saldo berkurang tepat sejumlah itu;
//   (2) Jejak audit: admin_actions berisi 'gold_deduct' "-80000 emas ...",
//       pemain mendapat notifikasi 'Emas dikurangi admin';
//   (3) Saldo BOLEH minus (v8.1.76, perintah pemilik 10 Des 2026):
//       kurangi melebihi saldo → 200 dan saldo menjadi negatif tepat
//       sejumlah selisihnya (kasus LIO: tarik 80.000 dari 65.772 → -14.228);
//       log 'gold_deduct' + notifikasi tetap tercatat;
//   (4) Jumlah 0/negatif → 400; pemain tidak ada → 404; non-admin → 403;
//   (5) PANEL ADMIN: tombol "− Emas" (data-act="gold-deduct") tampil di
//       kartu pemain, di samping tombol "+ Emas".
// Jalankan: scripts/test-lane.sh node test/admin-gold-deduct-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3481);
const DB_PATH = testDbPath('/tmp/parlementer-admin-gold-deduct-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.1.98';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

// Cookie jar per pemain (node fetch tidak menyimpan cookie sendiri).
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
async function api(jar, path, body) {
  const res = await jar(path, body === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}
function readGold(userId) {
  const db = new DatabaseSync(DB_PATH);
  try {
    db.exec('PRAGMA busy_timeout = 30000;');
    return db.prepare('SELECT c.gold AS gold FROM citizens c WHERE c.user_id = ?').get(userId)?.gold;
  } finally { db.close(); }
}
function readAdminLog(userId) {
  const db = new DatabaseSync(DB_PATH);
  try {
    db.exec('PRAGMA busy_timeout = 30000;');
    return db.prepare("SELECT action, detail FROM admin_actions WHERE target_id = ? AND action = 'gold_deduct' ORDER BY created_at DESC LIMIT 1").get(userId);
  } finally { db.close(); }
}
function readNotif(userId) {
  const db = new DatabaseSync(DB_PATH);
  try {
    db.exec('PRAGMA busy_timeout = 30000;');
    const cid = db.prepare('SELECT id FROM citizens WHERE user_id = ?').get(userId)?.id;
    return db.prepare('SELECT title, content FROM notifications WHERE citizen_id = ? ORDER BY created_at DESC LIMIT 1').get(cid);
  } finally { db.close(); }
}

async function bootDom(url, jarFetchFn) {
  const html = await (await fetch(BASE + '/')).text();
  const htmlNoFonts = html.replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/g, '')
    .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>\s*/g, '');
  const dom = new JSDOM(htmlNoFonts, {
    url,
    resources: 'usable',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) { window.fetch = jarFetchFn; },
  });
  const { window } = dom;
  await new Promise((resolve) => {
    if (window.document.readyState === 'complete') resolve();
    else window.addEventListener('load', resolve);
    setTimeout(resolve, 5000);
  });
  await sleep(1800);
  return dom;
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[admin-gold-deduct-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'admin-gold-deduct-dom-test-secret', ADMIN_BOOTSTRAP_CODE: 'admin-gold-deduct-dom-bootstrap' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  try {
    await sleep(1200);

    const jarB = makeJar();
    const jarADM = makeJar();
    let r = await api(jarB, '/api/auth/register', { email: 'gd_b@test.local', password: 'rahasia123', username: 'warga_gd_b' });
    check('Daftar pemain B (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarADM, '/api/auth/register', { email: 'gd_admin@test.local', password: 'rahasia123', username: 'admin_gd', admin_code: 'admin-gold-deduct-dom-bootstrap' });
    check('Daftar admin (kode bootstrap)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarADM, '/api/me');
    check('Akun bootstrap menjadi admin', r.data.user.is_admin === true, `is_admin=${r.data.user.is_admin}`);
    r = await api(jarB, '/api/me');
    const userIdB = r.data.user.id;
    check('Pemain B punya user_id', Number.isInteger(userIdB), `id=${userIdB}`);

    r = await api(jarADM, '/api/world');
    check('API /api/world: versi 8.1.98', r.data.version === EXPECTED_VERSION, `version=${r.data.version}`);

    // --- (1) Beri dulu 100.000 emas, lalu kurangi 80.000 ---
    r = await api(jarADM, '/api/admin/gold', { user_id: userIdB, amount: 100000 });
    check('Admin: beri 100.000 emas (200)', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
    const g0 = readGold(userIdB);
    check('Saldo B sesudah diberi 100.000', Number.isInteger(g0) && g0 >= 100000, `gold=${g0}`);
    r = await api(jarADM, '/api/admin/gold-deduct', { user_id: userIdB, amount: 80000, reason: 'koreksi transfer' });
    check('Admin: kurangi 80.000 emas (200)', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
    check('Saldo B berkurang tepat 80.000', readGold(userIdB) === g0 - 80000, `gold=${readGold(userIdB)} (sebelum ${g0})`);

    // --- (2) Jejak audit + notifikasi ---
    const log = readAdminLog(userIdB);
    check("Log admin: aksi 'gold_deduct' tercatat", log && log.action === 'gold_deduct', log?.detail || 'tidak ada');
    check("Log admin: detail '-80000 emas'", log && log.detail.includes('-80000'), log?.detail || '');
    const notif = readNotif(userIdB);
    check("Notifikasi: judul 'Emas dikurangi admin'", notif && notif.title === 'Emas dikurangi admin', notif?.title || 'tidak ada');
    check('Notifikasi: isi menyebut -80000', notif && notif.content.includes('-80000'), notif?.content || '');

    // --- (3) Saldo BOLEH minus (v8.1.76): kurangi melebihi saldo → 200,
    //     saldo menjadi negatif tepat sejumlah selisihnya ---
    const g1 = readGold(userIdB);
    r = await api(jarADM, '/api/admin/gold-deduct', { user_id: userIdB, amount: g1 + 5000, reason: 'koreksi transfer' });
    check('Kurangi melebihi saldo → 200 (boleh minus)', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
    check('Saldo menjadi negatif tepat selisihnya', readGold(userIdB) === g1 - (g1 + 5000), `gold=${readGold(userIdB)} (sebelum ${g1})`);
    const logMinus = readAdminLog(userIdB);
    check("Log admin: 'gold_deduct' tercatat untuk potongan minus", logMinus && logMinus.detail.includes(`-${g1 + 5000}`), logMinus?.detail || 'tidak ada');
    const notifMinus = readNotif(userIdB);
    check("Notifikasi minus: judul 'Emas dikurangi admin'", notifMinus && notifMinus.title === 'Emas dikurangi admin', notifMinus?.title || 'tidak ada');

    // --- (4) Validasi lain ---
    r = await api(jarADM, '/api/admin/gold-deduct', { user_id: userIdB, amount: 0 });
    check('Jumlah 0 → 400', r.status === 400, `status=${r.status}`);
    r = await api(jarADM, '/api/admin/gold-deduct', { user_id: userIdB, amount: -5 });
    check('Jumlah negatif → 400', r.status === 400, `status=${r.status}`);
    r = await api(jarADM, '/api/admin/gold-deduct', { user_id: 999999, amount: 100 });
    check('Pemain tidak ada → 404', r.status === 404, `status=${r.status}`);
    r = await api(jarB, '/api/admin/gold-deduct', { user_id: userIdB, amount: 100 });
    check('Non-admin tidak bisa kurangi emas (403)', r.status === 403, `status=${r.status}`);

    // --- (5) DOM: tombol "− Emas" di panel admin ---
    dom = await bootDom(BASE + '/#/admin', jarADM);
    const doc = dom.window.document;
    const btn = doc.querySelector('[data-act="gold-deduct"]');
    check('Panel admin: tombol "− Emas" tampil', !!btn, btn ? btn.textContent.trim() : 'tidak ada');
    const btnGold = doc.querySelector('[data-act="gold"]');
    check('Panel admin: tombol "+ Emas" tetap ada', !!btnGold, btnGold ? btnGold.textContent.trim() : 'tidak ada');
    dom.window.close(); dom = null;
  } finally {
    if (dom) dom.window.close();
    stop();
  }

  console.log(`\n[admin-gold-deduct-dom] ${passed} lolos, ${failed} gagal.`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
