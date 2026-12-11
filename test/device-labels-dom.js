// Parlementer — tes label perangkat di "Perangkat Saya" (v8.1.94, Lane 14).
// Membuktikan (server sungguhan + API):
//   (1) registrasi dengan UA Chrome/Windows: GET /api/auth/devices berisi
//       1 perangkat berlabel "Chrome di Windows" + is_current;
//   (2) login dari perangkat baru dengan UA Firefox/Android: label
//       "Firefox di Android", notifikasi "Login dari Perangkat Baru"
//       menyebut label itu (+ IP + saran ganti password);
//   (3) login lagi dari perangkat yang sama dengan UA Safari/iOS: jumlah
//       perangkat TETAP 2, label diperbarui jadi "Safari di iOS",
//       notifikasi tidak spam (tetap 1);
//   (4) login dari perangkat baru dengan UA tak dikenal: label fallback
//       "Perangkat tidak dikenal", notifikasi tetap jalan (tanpa label);
//   (5) baris lama berlabel kosong (''): API mengembalikan fallback
//       "Perangkat tidak dikenal" — dan login berikutnya dengan UA dikenal
//       mengisi lagi labelnya;
//   (6) login TANPA header User-Agent (klien lama): label yang sudah
//       dikenal TIDAK tertimpa label kosong ("Chrome di Windows" tetap);
//   (7) label tersimpan di account_devices.ua_label (bukan turunan API).
// UA mentah tidak pernah disimpan — hanya labelnya (privasi, pola
// device_fp). Jalankan: node test/device-labels-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3600);
const DB_PATH = testDbPath('/tmp/parlementer-device-labels.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.1.98';

const UA_CHROME_WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const UA_FIREFOX_ANDROID = 'Mozilla/5.0 (Android 13; Mobile; rv:121.0) Gecko/121.0 Firefox/121.0';
const UA_SAFARI_IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Mobile/15E148 Safari/604.1';
const UA_UNKNOWN = 'CustomAgent/1.0';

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
function dbRun(sqlText, params = []) {
  const db = new DatabaseSync(DB_PATH);
  try {
    db.exec('PRAGMA busy_timeout = 30000;');
    db.prepare(sqlText).run(...params);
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
async function api(jar, path, body, method, extraHeaders) {
  const res = await jar(path, body === undefined && !method ? undefined : { method: method || 'POST', headers: { 'Content-Type': 'application/json', ...(extraHeaders || {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}
// POST mentah tanpa header User-Agent (node:http tidak menambahkannya) —
// untuk membuktikan login klien lama tanpa UA tidak menghapus label lama.
function rawPostNoUa(path, body) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const req = http.request({ host: '127.0.0.1', port: PORT, path, method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } }, (res) => {
      let buf = ''; res.on('data', (c) => { buf += c; }); res.on('end', () => resolve({ status: res.statusCode, data: JSON.parse(buf || '{}') }));
    });
    req.on('error', reject); req.write(data); req.end();
  });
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
function newDeviceNotif(citizenId) {
  return dbGet("SELECT content FROM notifications WHERE citizen_id = ? AND title = 'Login dari Perangkat Baru' ORDER BY created_at DESC LIMIT 1", [citizenId]);
}
async function devicesOf(jar, deviceId) {
  const q = deviceId ? `/api/auth/devices?deviceId=${deviceId}` : '/api/auth/devices';
  const r = await api(jar, q, undefined, 'GET');
  return r.status === 200 && r.data.ok ? r.data.devices : null;
}
function deviceById(list, prefix) {
  return (list || []).find((d) => d.device === prefix) || null;
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[device-labels-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'device-labels-dom-test-secret' },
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

    // ---- (1) Registrasi dari Chrome/Windows ----
    const jarA = makeJar();
    let r = await api(jarA, '/api/auth/register', { email: 'label-a@test.local', password: 'rahasia123', username: 'warga_label_a', deviceId: 'chrome-a-1111', deviceFp: 'aabbccdd00112233' }, undefined, { 'User-Agent': UA_CHROME_WIN });
    check('Register pemain A berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
    const citA = citizenIdFor('label-a@test.local');
    check('Warga A tercatat (citizen_id ada)', !!citA, `citizen=${citA}`);
    let list = await devicesOf(jarA, 'chrome-a-1111');
    check('Daftar perangkat: 1 perangkat setelah registrasi', (list || []).length === 1, `n=${(list || []).length}`);
    check('Perangkat A berlabel "Chrome di Windows" + is_current', deviceById(list, 'chrome-a')?.label === 'Chrome di Windows' && deviceById(list, 'chrome-a')?.is_current === true, `label=${deviceById(list, 'chrome-a')?.label}`);
    const storedA = dbGet('SELECT ua_label FROM account_devices WHERE device_id = ?', ['chrome-a-1111']);
    check('Label tersimpan di account_devices.ua_label', storedA?.ua_label === 'Chrome di Windows', `ua_label=${storedA?.ua_label}`);

    // ---- (2) Login perangkat baru Firefox/Android ----
    r = await api(makeJar(), '/api/auth/login', { email: 'label-a@test.local', password: 'rahasia123', deviceId: 'firefox-b-2222', deviceFp: 'aabbccdd44556677' }, undefined, { 'User-Agent': UA_FIREFOX_ANDROID });
    check('Login perangkat baru B berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
    check('Login B: SATU notifikasi perangkat baru', newDeviceNotifCount(citA) === 1, `notif=${newDeviceNotifCount(citA)}`);
    const notifB = newDeviceNotif(citA);
    check('Notifikasi B menyebut label "Firefox di Android" + IP', !!notifB && notifB.content.includes('Firefox di Android') && notifB.content.includes('127.0.0.1') && notifB.content.includes('ganti password'), `content=${(notifB?.content || '').slice(0, 90)}...`);
    list = await devicesOf(jarA);
    check('Daftar perangkat: 2 perangkat setelah login B', (list || []).length === 2, `n=${(list || []).length}`);
    check('Perangkat B berlabel "Firefox di Android"', (list || []).find((d) => d.label === 'Firefox di Android')?.device === 'firefox-', `labels=${JSON.stringify((list || []).map((d) => d.label))}`);

    // ---- (3) Login ulang B dengan UA Safari/iOS: label diperbarui ----
    r = await api(makeJar(), '/api/auth/login', { email: 'label-a@test.local', password: 'rahasia123', deviceId: 'firefox-b-2222', deviceFp: 'aabbccdd44556677' }, undefined, { 'User-Agent': UA_SAFARI_IOS });
    check('Login ulang B (Safari/iOS) berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
    check('Login ulang B: notifikasi TETAP 1 (tidak spam)', newDeviceNotifCount(citA) === 1, `notif=${newDeviceNotifCount(citA)}`);
    list = await devicesOf(jarA);
    check('Daftar perangkat: TETAP 2 setelah login ulang B', (list || []).length === 2, `n=${(list || []).length}`);
    check('Label B diperbarui jadi "Safari di iOS"', (list || []).find((d) => d.label === 'Safari di iOS')?.device === 'firefox-', `labels=${JSON.stringify((list || []).map((d) => d.label))}`);

    // ---- (4) Login perangkat baru C dengan UA tak dikenal ----
    r = await api(makeJar(), '/api/auth/login', { email: 'label-a@test.local', password: 'rahasia123', deviceId: 'safari-c-3333', deviceFp: 'aabbccdd88990011' }, undefined, { 'User-Agent': UA_UNKNOWN });
    check('Login perangkat baru C (UA tak dikenal) berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
    check('Login C: notifikasi ke-2 muncul', newDeviceNotifCount(citA) === 2, `notif=${newDeviceNotifCount(citA)}`);
    const notifC = newDeviceNotif(citA);
    check('Notifikasi C tanpa label (UA tak dikenal tidak disebut)', !!notifC && !notifC.content.includes('CustomAgent') && notifC.content.includes('127.0.0.1'), `content=${(notifC?.content || '').slice(0, 90)}...`);
    list = await devicesOf(jarA);
    check('Daftar perangkat: 3 perangkat setelah login C', (list || []).length === 3, `n=${(list || []).length}`);
    check('Perangkat C berlabel fallback "Perangkat tidak dikenal"', (list || []).find((d) => d.label === 'Perangkat tidak dikenal')?.device === 'safari-c', `labels=${JSON.stringify((list || []).map((d) => d.label))}`);

    // ---- (5) Baris lama berlabel kosong → fallback; login isi lagi ----
    dbRun("UPDATE account_devices SET ua_label = '' WHERE device_id = ?", ['firefox-b-2222']);
    list = await devicesOf(jarA);
    check('Baris B berlabel kosong: API kembalikan fallback', (list || []).filter((d) => d.label === 'Perangkat tidak dikenal').length === 2, `labels=${JSON.stringify((list || []).map((d) => d.label))}`);
    r = await api(makeJar(), '/api/auth/login', { email: 'label-a@test.local', password: 'rahasia123', deviceId: 'firefox-b-2222', deviceFp: 'aabbccdd44556677' }, undefined, { 'User-Agent': UA_FIREFOX_ANDROID });
    check('Login B lagi (Firefox/Android) berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
    list = await devicesOf(jarA);
    check('Label B terisi lagi jadi "Firefox di Android"', (list || []).find((d) => d.label === 'Firefox di Android')?.device === 'firefox-', `labels=${JSON.stringify((list || []).map((d) => d.label))}`);

    // ---- (6) Login A tanpa header User-Agent: label lama dipertahankan ----
    r = await rawPostNoUa('/api/auth/login', { email: 'label-a@test.local', password: 'rahasia123', deviceId: 'chrome-a-1111', deviceFp: 'aabbccdd00112233' });
    check('Login A tanpa UA berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
    list = await devicesOf(jarA, 'chrome-a-1111');
    check('Label A TETAP "Chrome di Windows" (tidak tertimpa kosong)', deviceById(list, 'chrome-a')?.label === 'Chrome di Windows', `label=${deviceById(list, 'chrome-a')?.label}`);
    check('Login A tanpa UA: notifikasi tetap 2 (perangkat sudah dikenal)', newDeviceNotifCount(citA) === 2, `notif=${newDeviceNotifCount(citA)}`);
  } catch (e) {
    console.error('[device-labels-dom] ERROR:', e);
    process.exitCode = 1;
  } finally {
    stop();
  }
  console.log(`\n[device-labels-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : process.exitCode || 0;
}

main();
