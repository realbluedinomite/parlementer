// Parlementer — tes keluar dari semua perangkat lain + daftar perangkat (v8.1.88, Lane 14).
// Pelengkap pemberitahuan perangkat baru (v8.1.82): pemain kini bisa MELIHAT
// perangkat yang pernah login ke akunnya (Pengaturan > PERANGKAT SAYA) dan
// BERTINDAK — mengeluarkan semua perangkat lain tanpa harus ganti password.
// Membuktikan (server sungguhan + halaman Pengaturan di jsdom):
//   API GET /api/auth/devices:
//     (1) tanpa login ditolak 401;
//     (2) setelah registrasi dari perangkat A: 1 perangkat, is_current bila
//         deviceId cocok, label perangkat terpotong 8 karakter;
//     (3) setelah login dari perangkat B: 2 perangkat, hanya A yang
//         is_current (dari sudut perangkat A);
//   API POST /api/auth/logout-other-devices:
//     (4) tanpa login ditolak 401;
//     (5) tanpa password ditolak 400;
//     (6) password salah ditolak 400 + sesi perangkat lain TETAP hidup +
//         token_version tidak berubah;
//     (7) password benar: 200 + token_version naik + sesi perangkat ini
//         TETAP hidup (cookie diterbitkan ulang) + sesi perangkat lain
//         dicabut (/api/me 401);
//     (8) tercatat di admin_actions (logout-other-devices) + pemilik akun
//         menerima notifikasi in-game;
//     (9) login ulang dari perangkat lain dengan password yang sama tetap
//         bisa (akun tidak terkunci — hanya sesinya yang dicabut);
//   DOM Pengaturan (#/settings):
//     (10) panel PERANGKAT SAYA tampil: daftar perangkat + input password +
//         tombol KELUAR DARI PERANGKAT LAIN;
//     (11) daftar memuat perangkat registrasi + menandainya "Perangkat ini";
//     (12) keluar dari perangkat lain lewat tombol di DOM: berhasil,
//         token_version naik + audit tercatat, sesi DOM tetap hidup.
//   Statis (modul terpisah, pecah app.js):
//     (13) /js/account-change.min.js tersaji (200) + index.html memuatnya +
//         berisi logout-other-devices + loadDevicesList.
// Jalankan: node test/logout-other-devices-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';

const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3599);
const DB_PATH = testDbPath('/tmp/parlementer-logout-other-devices.db');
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

async function bootDom(url, jarFetchFn, deviceId) {
  const html = await (await fetch(BASE + '/')).text();
  const htmlNoFonts = html.replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/g, '')
    .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>\s*/g, '');
  const dom = new JSDOM(htmlNoFonts, {
    url,
    resources: 'usable',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) {
      window.fetch = jarFetchFn;
      // Perangkat DOM ini = perangkat registrasi pemain C, supaya daftar
      // menandainya "Perangkat ini".
      try { window.localStorage.setItem('parlementer_device_id', deviceId); } catch { /* abaikan */ }
      window.URL.createObjectURL = () => 'blob:stub';
      window.URL.revokeObjectURL = () => {};
      window.Image = class {
        constructor() { this.width = 800; this.height = 600; this._src = ''; }
        set src(v) { this._src = v; setTimeout(() => { if (typeof this.onload === 'function') this.onload(); }, 0); }
        get src() { return this._src; }
      };
    },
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

  console.log('[logout-other-devices-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'logout-other-devices-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/api/world'); up = r.ok; } catch { await sleep(250); }
    }
    check('server menyala dan /api/world merespons', up);
    if (!up) { process.exitCode = 1; return; }
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.1.98', world.version === EXPECTED_VERSION, `version=${world.version}`);

    const jarA = makeJar(); // perangkat A (perangkat utama)
    const jarB = makeJar(); // perangkat B (perangkat lain)
    const jarAnon = makeJar(); // tanpa login

    // ---- Daftar perangkat: penolakan + perangkat pertama ----
    let r = await api(jarAnon, '/api/auth/devices', undefined, 'GET');
    check('Daftar perangkat tanpa login ditolak 401', r.status === 401, `status=${r.status}`);
    r = await api(jarAnon, '/api/auth/logout-other-devices', { current_password: 'rahasia123' });
    check('Keluar perangkat lain tanpa login ditolak 401', r.status === 401, `status=${r.status}`);
    r = await api(jarA, '/api/auth/register', { email: 'lod-a@test.local', password: 'rahasia123', username: 'warga_lod_a', deviceId: 'dev-lod-a-1111', deviceFp: 'aabbccdd00112233' });
    check('Register pemain A berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
    const userA = dbGet('SELECT id, token_version FROM users WHERE email = ?', ['lod-a@test.local']);
    const citA = userA && dbGet('SELECT id FROM citizens WHERE user_id = ?', [userA.id]);
    r = await api(jarA, '/api/auth/devices?deviceId=dev-lod-a-1111', undefined, 'GET');
    check('Daftar perangkat: 1 perangkat setelah registrasi', r.status === 200 && r.data.ok && r.data.devices?.length === 1, `status=${r.status} n=${r.data.devices?.length}`);
    check('Daftar perangkat: label terpotong 8 karakter + is_current', r.data.devices?.[0]?.device === 'dev-lod-' && r.data.devices?.[0]?.is_current === true, `device=${r.data.devices?.[0]?.device} current=${r.data.devices?.[0]?.is_current}`);
    r = await api(jarA, '/api/auth/devices', undefined, 'GET');
    check('Daftar perangkat: tanpa deviceId, tidak ada yang is_current', r.data.devices?.length === 1 && r.data.devices?.[0]?.is_current === false, `current=${r.data.devices?.[0]?.is_current}`);

    // ---- Perangkat kedua login ----
    r = await api(jarB, '/api/auth/login', { email: 'lod-a@test.local', password: 'rahasia123', deviceId: 'dev-lod-a-2222', deviceFp: 'aabbccdd44556677' });
    check('Login perangkat B berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarA, '/api/auth/devices?deviceId=dev-lod-a-1111', undefined, 'GET');
    check('Daftar perangkat: 2 perangkat setelah login B', r.data.devices?.length === 2, `n=${r.data.devices?.length}`);
    check('Daftar perangkat: hanya A yang is_current (dari sudut A)', r.data.devices?.filter((d) => d.is_current).length === 1 && r.data.devices?.find((d) => d.is_current)?.device === 'dev-lod-', `current=${JSON.stringify(r.data.devices?.filter((d) => d.is_current).map((d) => d.device))}`);
    r = await api(jarB, '/api/me', undefined, 'GET');
    check('Sesi perangkat B hidup sebelum pencabutan', r.status === 200, `status=${r.status}`);

    // ---- Keluar perangkat lain: penolakan ----
    r = await api(jarA, '/api/auth/logout-other-devices', {});
    check('Keluar perangkat lain tanpa password ditolak 400', r.status === 400, `status=${r.status}`);
    r = await api(jarA, '/api/auth/logout-other-devices', { current_password: 'salah12345' });
    check('Keluar perangkat lain password salah ditolak 400', r.status === 400, `status=${r.status}`);
    r = await api(jarB, '/api/me', undefined, 'GET');
    check('Sesi B tetap hidup setelah percobaan gagal', r.status === 200, `status=${r.status}`);
    const tvAfterFail = dbGet('SELECT token_version FROM users WHERE id = ?', [userA.id]);
    check('token_version tidak berubah setelah percobaan gagal', Number(tvAfterFail?.token_version) === Number(userA.token_version), `tv=${tvAfterFail?.token_version}`);

    // ---- Keluar perangkat lain: berhasil ----
    r = await api(jarA, '/api/auth/logout-other-devices', { current_password: 'rahasia123' });
    check('Keluar perangkat lain password benar: 200', r.status === 200 && r.data.ok, `status=${r.status}`);
    const tvAfter = dbGet('SELECT token_version FROM users WHERE id = ?', [userA.id]);
    check('token_version naik 1 setelah pencabutan', Number(tvAfter?.token_version) === Number(userA.token_version) + 1, `tv=${tvAfter?.token_version}`);
    r = await api(jarA, '/api/me', undefined, 'GET');
    check('Sesi perangkat ini TETAP hidup (cookie diterbitkan ulang)', r.status === 200, `status=${r.status}`);
    r = await api(jarB, '/api/me', undefined, 'GET');
    check('Sesi perangkat lain dicabut (/api/me 401)', r.status === 401, `status=${r.status}`);
    check('Audit: logout-other-devices tercatat di admin_actions', !!dbGet("SELECT id FROM admin_actions WHERE target_id = ? AND action = 'logout-other-devices'", [userA.id]), `user=${userA?.id}`);
    check('Notifikasi: pemilik akun diberi tahu', !!(citA && dbGet('SELECT id FROM notifications WHERE citizen_id = ? AND title LIKE ?', [citA.id, '%Perangkat Lain%'])), `citizen=${citA?.id}`);

    // ---- Login ulang perangkat B: akun tidak terkunci ----
    const jarB2 = makeJar();
    r = await api(jarB2, '/api/auth/login', { email: 'lod-a@test.local', password: 'rahasia123', deviceId: 'dev-lod-a-2222', deviceFp: 'aabbccdd44556677' });
    check('Login ulang perangkat B berhasil (akun tidak terkunci)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarB2, '/api/me', undefined, 'GET');
    check('Sesi baru perangkat B hidup', r.status === 200, `status=${r.status}`);

    // ---- Statis: modul account-change ----
    const indexHtml = await (await fetch(BASE + '/')).text();
    const acMin = await fetch(BASE + '/js/account-change.min.js');
    check('Statis: /js/account-change.min.js tersaji (200)', acMin.status === 200, `status=${acMin.status}`);
    check('Statis: index.html memuat account-change.min.js', indexHtml.includes('account-change.min.js'), 'script tag ada');
    const acSrc = await acMin.text();
    check('Statis: modul memuat logout-other-devices + loadDevicesList', acSrc.includes('logout-other-devices') && acSrc.includes('loadDevicesList'), 'fungsi ada di .min');

    // ---- DOM: halaman Pengaturan pemain C ----
    const jarC = makeJar();
    r = await api(jarC, '/api/auth/register', { email: 'lod-c@test.local', password: 'dom12345', username: 'warga_lod_c', deviceId: 'dev-lod-c-1111', deviceFp: 'aabbccdd00112233' });
    check('Register pemain C berhasil (untuk DOM)', r.status === 200 && r.data.ok, `status=${r.status}`);
    const userC = dbGet('SELECT id, token_version FROM users WHERE email = ?', ['lod-c@test.local']);
    dom = await bootDom(BASE + '/#/settings', jarC, 'dev-lod-c-1111');
    const { window } = dom;
    const doc = window.document;
    await sleep(1500); // loadDevicesList() async setelah bind
    check('DOM Pengaturan: panel PERANGKAT SAYA tampil', !!doc.querySelector('#devices-list') && !!doc.querySelector('#btn-logout-others'));
    check('DOM Pengaturan: input password perangkat tampil', !!doc.querySelector('#set-devices-pw'));
    const listText = doc.querySelector('#devices-list')?.textContent || '';
    check('DOM: daftar memuat perangkat registrasi', listText.includes('dev-lod-'), `list=${listText.slice(0, 80)}`);
    check('DOM: perangkat ini ditandai "Perangkat ini"', listText.includes('Perangkat ini'), `list=${listText.slice(0, 80)}`);

    // Keluar dari perangkat lain lewat tombol di DOM.
    doc.querySelector('#set-devices-pw').value = 'dom12345';
    doc.querySelector('#btn-logout-others').click();
    await sleep(2500);
    const tvC = dbGet('SELECT token_version FROM users WHERE id = ?', [userC.id]);
    check('DOM: klik tombol menaikkan token_version', Number(tvC?.token_version) === Number(userC.token_version) + 1, `tv=${tvC?.token_version}`);
    check('Audit: logout-other-devices via DOM tercatat', !!dbGet("SELECT id FROM admin_actions WHERE target_id = ? AND action = 'logout-other-devices'", [userC.id]), `user=${userC?.id}`);
    r = await api(jarC, '/api/me', undefined, 'GET');
    check('DOM: sesi pemain C tetap hidup setelah keluar perangkat lain', r.status === 200, `status=${r.status}`);
  } catch (e) {
    console.error('[logout-other-devices-dom] ERROR:', e);
    process.exitCode = 1;
  } finally {
    if (dom) dom.window.close();
    stop();
  }
  console.log(`\n[logout-other-devices-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : process.exitCode || 0;
}

main();
