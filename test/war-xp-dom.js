// Parlementer — tes DOM XP serangan perang (v8.0.81, fix-war-xp #109).
// Regresi laporan Vincent #bug-reports 6 Des 2026 22:26 WIB ("Perang gak
// mendapatkan exp") + desakan di CS cs-5 7 Des 2026: handler serangan
// perang (POST /api/wars/:id/attack) hanya mengurangi energi + mencatat
// damage — TIDAK memberi XP sama sekali, padahal Buku mulai-02/mulai-05
// menjanjikan XP dari serangan perang. Fix: tiap serangan memberi
// floor(energi/5) XP dasar lewat addXp standar (10 energi → 2 XP,
// 50 energi → 10 XP; Lv 1–9 digandakan 2×; naik level + emas naik level
// + kronik level 5 + notifikasi jalan). TIDAK retroaktif.
// Membuktikan (server sungguhan + jsdom):
//   (1) serangan 10 energi → +2 XP dasar ×2 (Lv 1–9) × jam ganda/Festival,
//       respons membawa xpGranted sesuai pengali yang aktif saat itu;
//   (2) serangan 50 energi → +10 XP dasar dengan pengali yang sama, XP menumpuk;
//   (3) naik level saat XP melewati ambang (level×100) + emas naik level
//       masuk (+10 emas untuk Lv 2);
//   (4) pratinjau TIDAK memberi XP;
//   (5) serangan gagal (energi kurang / tanpa amunisi) TIDAK memberi XP.
//   (6) v8.0.94, item DP #116 (laporan Vincent cs-5): XP perang ikut
//       jam ganda ×2 (16:00–20:00 WIB) + Festival ×1,5 seperti shift.
//       Tes sadar-jam: ekspektasi dihitung dari jam WIB saat ini, jadi
//       hijau di jam apa pun — dan membuktikan jalur ganda setiap kali
//       CI jalan di 16:00–20:00 WIB. Flag festival dibaca dari respons
//       (dunia tes mulai hari 1 = Panen Raya, bukan Festival).
// Jalankan: node test/war-xp-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';

const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3572);
const DB_PATH = testDbPath('/tmp/parlementer-war-xp.db');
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

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[war-xp-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'war-xp-dom-test-secret' },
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
    let r = await api(jarA, '/api/auth/register', { email: 'war-xp@test.local', password: 'war12345', username: 'warga_war_xp' });
    check('Register pemain A berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
    const me0 = (await api(jarA, '/api/me', undefined, 'GET')).data.citizen;
    check('Pemain A baru: Lv 1, XP 0', !!me0 && me0.level === 1 && me0.xp === 0, `level=${me0?.level} xp=${me0?.xp}`);

    // Perang aktif di wilayah pemain A + stok amunisi Senjata tier 1.
    const db = new DatabaseSync(DB_PATH);
    const warIns = db.prepare("INSERT INTO wars (name, region_id, attacker_label, defender_label, score_a, score_d, status, winner, ends_at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)")
      .run('Perang Tes XP', me0.region_id, 'Penyerang Tes', 'Pembela Tes', 0, 0, 'active', '', Date.now() + 7 * 86400000, Date.now());
    const warId = Number(warIns.lastInsertRowid);
    const senjataId = db.prepare("SELECT id FROM commodities WHERE name = 'Senjata'").get().id;
    db.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,1,?) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = ?').run(me0.id, senjataId, 20, 20);
    db.close();
    check('Perang tes dibuat di wilayah pemain', warId > 0, `warId=${warId}`);

    const setEnergy = (v) => {
      const d = new DatabaseSync(DB_PATH);
      d.prepare('UPDATE citizens SET energy = ?, energy_updated_at = ? WHERE id = ?').run(v, Date.now(), me0.id);
      d.close();
    };
    const meNow = async () => (await api(jarA, '/api/me', undefined, 'GET')).data.citizen;
    // Ekspektasi XP sadar-jam (item DP #116): server menerapkan jam ganda
    // ×2 + Festival ×1,5 (flag di respons) di atas XP dasar, lalu addXp
    // menggandakan Lv 1–9. Rumus ini meniru urutan server: dasar × jam
    // ganda (bulat) → × Festival (bulat) → ×2 Lv 1–9.
    const xpExpected = (base, level, resp) => Math.round(base * (resp.doubleXp ? 2 : 1) * (resp.festivalXp ? 1.5 : 1)) * (level <= 9 ? 2 : 1);

    // ---- (1) Serangan 10 energi → +2 XP dasar, digandakan 2× (Lv 1) ----
    setEnergy(100);
    r = await api(jarA, `/api/wars/${warId}/attack`, { side: 'attacker', ammo: 'Senjata', tier: 1, energy: 10 });
    check('Serangan 10 energi berhasil', r.status === 200 && r.data.ok, `status=${r.status} damage=${r.data.damage}`);
    const exp1 = xpExpected(2, 1, r.data);
    check('Respons membawa xpGranted sesuai pengali (2 dasar ×2 Lv 1–9 × jam ganda/Festival)', r.data.xpGranted === exp1, `xpGranted=${r.data.xpGranted} expected=${exp1}`);
    let me = await meNow();
    check('XP warga naik 0 → granted', me.xp === exp1 && me.level === 1, `xp=${me.xp} level=${me.level}`);
    let xpTotal = exp1;

    // ---- (2) Serangan 50 energi → +10 XP dasar, XP menumpuk ----
    setEnergy(100);
    r = await api(jarA, `/api/wars/${warId}/attack`, { side: 'attacker', ammo: 'Senjata', tier: 1, energy: 50 });
    check('Serangan 50 energi berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
    const exp2 = xpExpected(10, 1, r.data);
    check('Respons membawa xpGranted sesuai pengali (10 dasar ×2 Lv 1–9 × jam ganda/Festival)', r.data.xpGranted === exp2, `xpGranted=${r.data.xpGranted} expected=${exp2}`);
    xpTotal += exp2;
    me = await meNow();
    check('XP menumpuk sesuai', me.xp === xpTotal && me.level === 1, `xp=${me.xp} expected=${xpTotal}`);

    // ---- (3) Naik level saat melewati ambang + emas naik level masuk ----
    const dbLv = new DatabaseSync(DB_PATH);
    dbLv.prepare('UPDATE citizens SET xp = 98, level = 1 WHERE id = ?').run(me0.id);
    dbLv.close();
    const goldBefore = (await meNow()).gold;
    setEnergy(100);
    r = await api(jarA, `/api/wars/${warId}/attack`, { side: 'attacker', ammo: 'Senjata', tier: 1, energy: 10 });
    const exp3 = xpExpected(2, 1, r.data);
    check('Serangan di ambang level berhasil', r.status === 200 && r.data.ok && r.data.xpGranted === exp3, `status=${r.status} xpGranted=${r.data.xpGranted} expected=${exp3}`);
    me = await meNow();
    check('Naik level 1 → 2, sisa XP = 98 + granted − 100', me.level === 2 && me.xp === 98 + exp3 - 100, `level=${me.level} xp=${me.xp}`);
    check('Emas naik level masuk (+10 untuk Lv 2)', me.gold === goldBefore + 10, `gold=${goldBefore}→${me.gold}`);

    // ---- (4) Pratinjau TIDAK memberi XP ----
    const xpBeforePreview = (await meNow()).xp;
    r = await api(jarA, `/api/wars/${warId}/preview?ammo=Senjata&tier=1&energy=50`, undefined, 'GET');
    check('Pratinjau merespons 200', r.status === 200, `status=${r.status}`);
    me = await meNow();
    check('Pratinjau TIDAK memberi XP', me.xp === xpBeforePreview && me.level === 2, `xp=${me.xp}`);

    // ---- (5) Serangan gagal TIDAK memberi XP ----
    setEnergy(5);
    r = await api(jarA, `/api/wars/${warId}/attack`, { side: 'attacker', ammo: 'Senjata', tier: 1, energy: 10 });
    check('Serangan energi kurang ditolak (400)', r.status === 400, `status=${r.status}`);
    me = await meNow();
    check('XP tidak berubah setelah serangan gagal (energi)', me.xp === xpBeforePreview, `xp=${me.xp}`);
    const dbNoAmmo = new DatabaseSync(DB_PATH);
    dbNoAmmo.prepare('DELETE FROM inventory WHERE citizen_id = ?').run(me0.id);
    dbNoAmmo.close();
    setEnergy(100);
    r = await api(jarA, `/api/wars/${warId}/attack`, { side: 'attacker', ammo: 'Senjata', tier: 1, energy: 10 });
    check('Serangan tanpa amunisi ditolak (400)', r.status === 400, `status=${r.status}`);
    me = await meNow();
    check('XP tidak berubah setelah serangan gagal (amunisi)', me.xp === xpBeforePreview, `xp=${me.xp}`);

    // ---- (6) Jam ganda ×2 (item DP #116, laporan Vincent cs-5) ----
    // Dulu XP perang mentah (2 XP untuk 10 energi) meski sedang jam ganda.
    // Pemain kini Lv 2 — pengganda Lv 1–9 MASIH berlaku (Lv ≤ 9), jadi
    // ekspektasi = 2 dasar ×2 Lv 1–9 × (2 bila jam ganda) × (1,5 bila
    // Festival). Flag doubleXp dicek langsung ke jam WIB saat ini.
    const dbAmmo2 = new DatabaseSync(DB_PATH);
    dbAmmo2.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,1,?) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = ?').run(me0.id, senjataId, 20, 20);
    dbAmmo2.close();
    const wibHour = (new Date().getUTCHours() + 7) % 24;
    const doubleNow = wibHour >= 16 && wibHour < 20;
    const xpBefore6 = (await meNow()).xp;
    setEnergy(100);
    r = await api(jarA, `/api/wars/${warId}/attack`, { side: 'attacker', ammo: 'Senjata', tier: 1, energy: 10 });
    check('Jam ganda: serangan berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
    check('Jam ganda: flag doubleXp sesuai jam WIB saat ini', r.data.doubleXp === doubleNow, `doubleXp=${r.data.doubleXp} jamWIB=${wibHour}`);
    const expected6 = xpExpected(2, 2, r.data);
    check('Jam ganda: xpGranted = 2 dasar ×2 Lv 1–9 × (2 bila jam ganda) × (1,5 bila Festival)', r.data.xpGranted === expected6, `xpGranted=${r.data.xpGranted} expected=${expected6}`);
    me = await meNow();
    check('Jam ganda: XP warga bertambah sesuai', me.xp === xpBefore6 + expected6, `xp=${me.xp} expected=${xpBefore6 + expected6}`);
  } finally {
    stop();
  }
  console.log(`\n[war-xp-dom] ${passed} lolos, ${failed} gagal`);
  if (failed) process.exitCode = 1;
}

main();
