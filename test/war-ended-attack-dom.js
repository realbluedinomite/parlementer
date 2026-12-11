// Parlementer — tes DOM serangan ke perang yang sudah berakhir
// (v8.0.96, item DP #119, laporan Vincent cs-5 7 Des 2026 21:09 WIB:
// "Itu perang kan udah selesai min, kok masih bisa nyerang?").
// Akar: penutupan perang (status 'active' -> 'ended') hanya jalan di
// runDailyTick yang cuma 1×/hari, sementara handler serang hanya ngecek
// status='active' — perang yang berakhir sore hari tetap bisa diserang
// sampai tick besok. Fix dua lapis:
//   (1) handler POST /api/wars/:id/attack menolak bila Date.now() >
//       war.ends_at (400 "Perang sudah berakhir.");
//   (2) penutupan perang pindah ke closeExpiredWars() yang dipanggil
//       maybeTick tiap request bila dueFlags melihat ada yang jatuh tempo.
// Membuktikan (server sungguhan + jsdom):
//   (1) serang perang kedaluwarsa (ends_at 1 jam lalu, status masih
//       'active') DITOLAK 400 + energi/amunisi TIDAK berkurang;
//   (2) request /api/ berikutnya menutup perang itu (status 'ended',
//       winner = 'attacker' karena score_a > score_d);
//   (3) serang perang yang sudah 'ended' → 404;
//   (4) kontrol: serang perang aktif (ends_at 7 hari lagi) berhasil.
// Jalankan: node test/war-ended-attack-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';

const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3576);
const DB_PATH = testDbPath('/tmp/parlementer-war-ended.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.1.98';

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
async function api(jar, path, body, method) {
  const res = await jar(path, body === undefined && !method ? undefined : { method: method || 'POST', headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

function warRow(id) {
  const db = new DatabaseSync(DB_PATH);
  try { return db.prepare('SELECT status, winner FROM wars WHERE id = ?').get(id); }
  finally { db.close(); }
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[war-ended-attack-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'war-ended-dom-test-secret' },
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

    const jarA = makeJar();
    let r = await api(jarA, '/api/auth/register', { email: 'war-end@test.local', password: 'war12345', username: 'warga_war_end' });
    check('Register pemain A berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
    const me0 = (await api(jarA, '/api/me', undefined, 'GET')).data.citizen;
    check('Pemain A baru: Lv 1', !!me0 && me0.level === 1, `level=${me0?.level}`);

    // Dua perang di wilayah pemain A: satu kedaluwarsa (ends_at 1 jam lalu,
    // status MASIH 'active' — persis keadaan live saat Vincent melapor),
    // satu aktif (ends_at 7 hari lagi). Skor kedaluwarsa 10 vs 5 supaya
    // pemenangnya 'attacker' saat ditutup.
    const db = new DatabaseSync(DB_PATH);
    const warIns = db.prepare("INSERT INTO wars (name, region_id, attacker_label, defender_label, score_a, score_d, status, winner, ends_at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)");
    const expiredId = Number(warIns.run('Perang Kedaluwarsa Tes', me0.region_id, 'Penyerang Tes', 'Pembela Tes', 10, 5, 'active', '', Date.now() - 3600000, Date.now() - 7200000).lastInsertRowid);
    const activeId = Number(warIns.run('Perang Aktif Tes', me0.region_id, 'Penyerang Tes', 'Pembela Tes', 0, 0, 'active', '', Date.now() + 7 * 86400000, Date.now()).lastInsertRowid);
    const senjataId = db.prepare("SELECT id FROM commodities WHERE name = 'Senjata'").get().id;
    db.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,1,?) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = ?').run(me0.id, senjataId, 20, 20);
    db.prepare('UPDATE citizens SET energy = ?, energy_updated_at = ? WHERE id = ?').run(100, Date.now(), me0.id);
    db.close();
    check('Dua perang tes dibuat di wilayah pemain', expiredId > 0 && activeId > 0, `expired=${expiredId} active=${activeId}`);

    // ---- (1) Serang perang kedaluwarsa DITOLAK, tanpa konsumsi ----
    // Dua hasil sah (balapan maybeTick vs handler): 400 "Perang sudah
    // berakhir" bila handler duluan, atau 404 bila maybeTick sudah
    // menutup perang itu sebelum handler jalan — keduanya berarti serangan
    // ditolak dan perang tidak bisa lagi diserang.
    r = await api(jarA, `/api/wars/${expiredId}/attack`, { side: 'attacker', ammo: 'Senjata', tier: 1, energy: 10 });
    check('Serang perang kedaluwarsa ditolak (400 berakhir / 404 sudah ditutup)', (r.status === 400 && /berakhir/.test(r.data.error || '')) || r.status === 404, `status=${r.status} error=${r.data.error || ''}`);
    const meAfter = (await api(jarA, '/api/me', undefined, 'GET')).data.citizen;
    check('Energi TIDAK berkurang setelah serangan ditolak', meAfter.energy === 100, `energy=${meAfter.energy}`);
    const db2 = new DatabaseSync(DB_PATH);
    const ammoLeft = db2.prepare('SELECT qty FROM inventory WHERE citizen_id = ? AND commodity_id = ? AND tier = 1').get(me0.id, senjataId)?.qty;
    db2.close();
    check('Amunisi TIDAK berkurang setelah serangan ditolak', ammoLeft === 20, `qty=${ammoLeft}`);

    // ---- (2) maybeTick menutup perang kedaluwarsa ----
    // Tiap request /api/ memicu maybeTick (fire-and-forget); tunggu sampai
    // status berubah, maksimal ~15 detik.
    let closed = null;
    for (let i = 0; i < 30 && !closed; i++) {
      await api(jarA, '/api/me', undefined, 'GET');
      await sleep(500);
      try {
        const row = warRow(expiredId);
        if (row && row.status === 'ended') closed = row;
      } catch {}
    }
    check('Perang kedaluwarsa ditutup (status ended)', !!closed, closed ? `winner=${closed.winner}` : 'tetap active setelah 15 dtk');
    check('Pemenang perang kedaluwarsa = attacker (skor 10 vs 5)', closed?.winner === 'attacker', `winner=${closed?.winner}`);

    // ---- (3) Serang perang yang sudah 'ended' → 404 ----
    r = await api(jarA, `/api/wars/${expiredId}/attack`, { side: 'attacker', ammo: 'Senjata', tier: 1, energy: 10 });
    check('Serang perang ended ditolak 404', r.status === 404, `status=${r.status}`);

    // ---- (4) Kontrol: serang perang aktif berhasil ----
    r = await api(jarA, `/api/wars/${activeId}/attack`, { side: 'attacker', ammo: 'Senjata', tier: 1, energy: 10 });
    check('Serang perang aktif berhasil', r.status === 200 && r.data.ok, `status=${r.status} damage=${r.data.damage}`);
    const meFinal = (await api(jarA, '/api/me', undefined, 'GET')).data.citizen;
    check('Energi berkurang 10 setelah serangan ke perang aktif', meFinal.energy === 90, `energy=${meFinal.energy}`);

    // ---- (5) jsdom: halaman Serang memuat tanpa error ----
    const dom = await JSDOM.fromURL(BASE + '/', { resources: 'usable', runScripts: 'dangerously', pretendToBeVisual: true });
    await sleep(1500);
    check('Halaman utama termuat (jsdom)', !!dom.window.document.querySelector('#page') || dom.window.document.body.innerHTML.length > 0);
    dom.window.close();
  } finally {
    stop();
  }
  console.log(`\n[war-ended-attack-dom] ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : 0;
}

main();
