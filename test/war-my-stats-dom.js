// Parlementer — tes DOM "Kontribusiku" di halaman perang (v8.1.63, Lane 6).
// Membuktikan (server sungguhan + halaman perang di jsdom), poles Perang &
// Dagang: pemain melihat total kerusakan + jumlah serangannya SENDIRI di
// perang ini — bukan hanya 20 pejuang teratas — beserta pihak terakhirnya.
//   API GET /api/wars/:id:
//     (1) sebelum menyerang: myStats = { damage: 0, attacks: 0, side: null };
//     (2) sesudah 3 serangan via DB (Penyerang 100 + Penyerang 150 +
//         Pembela 50): myStats = { damage: 300, attacks: 3, side: 'defender' }
//         (side = pihak serangan terakhir);
//     (3) serangan nyata via POST /api/wars/:id/attack menambah myStats
//         (attacks +1, damage +damage serangan, side = pihak serangan itu).
//   DOM halaman perang (#/war/:id), perang aktif + di garis depan:
//     (4) #war-my-stats menampilkan "Kontribusimu: 300 kerusakan ·
//         3 serangan sebagai Pembela 🛡️" sesudah 3 serangan via DB;
//     (5) sesudah serangan nyata: 4 serangan sebagai Penyerang 🔥;
//     (6) pemain B yang belum menyerang: "Kontribusimu: belum menyerang
//         di perang ini."
// Jalankan: node test/war-my-stats-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';

const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3578);
const DB_PATH = testDbPath('/tmp/parlementer-war-my-stats.db');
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

function openDb() {
  const db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA busy_timeout = 30000;');
  return db;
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
    beforeParse(window) {
      window.fetch = jarFetchFn;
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

async function waitFor(doc, sel, pred, tries = 20) {
  for (let i = 0; i < tries; i++) {
    const el = doc.querySelector(sel);
    if (el && pred(el)) return el;
    await sleep(500);
  }
  return doc.querySelector(sel);
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[war-my-stats-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'war-my-stats-dom-test-secret' },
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

    const jarA = makeJar();
    let r = await api(jarA, '/api/auth/register', { email: 'war-stats@test.local', password: 'war12345', username: 'warga_war_stats' });
    check('Register pemain A berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
    const me = (await api(jarA, '/api/me', undefined, 'GET')).data.citizen;
    check('Pemain A punya warga + wilayah', !!me && !!me.region_id, `region_id=${me?.region_id}`);

    // Perang aktif di wilayah pemain A (sisip langsung ke DB, pola e2e).
    const db = openDb();
    const warIns = db.prepare("INSERT INTO wars (name, region_id, attacker_label, defender_label, score_a, score_d, status, winner, ends_at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)")
      .run('Perang Tes Kontribusiku', me.region_id, 'Pemberontak Tes', 'Republik Indonesia', 0, 0, 'active', '', Date.now() + 7 * 86400000, Date.now());
    const warId = Number(warIns.lastInsertRowid);
    db.close();
    check('Perang tes dibuat di wilayah pemain', warId > 0, `warId=${warId}`);

    // ---- (1) API: belum menyerang → myStats nol ----
    r = await api(jarA, `/api/wars/${warId}`, undefined, 'GET');
    check('API perang: belum menyerang → myStats 0/0/null', r.status === 200 && r.data.myStats
      && r.data.myStats.damage === 0 && r.data.myStats.attacks === 0 && r.data.myStats.side === null,
      `myStats=${JSON.stringify(r.data.myStats)}`);

    // ---- (2) API: 3 serangan via DB → agregat + pihak terakhir ----
    const dbS = openDb();
    const now = Date.now();
    const ins = dbS.prepare('INSERT INTO war_attacks (war_id, citizen_id, side, damage, ammo, created_at) VALUES (?,?,?,?,?,?)');
    ins.run(warId, me.id, 'attacker', 100, 'Senjata', now - 3000);
    ins.run(warId, me.id, 'attacker', 150, 'Senjata', now - 2000);
    ins.run(warId, me.id, 'defender', 50, 'Senjata', now - 1000);
    dbS.close();
    r = await api(jarA, `/api/wars/${warId}`, undefined, 'GET');
    check('API perang: 3 serangan via DB → myStats 300/3/defender', r.status === 200 && r.data.myStats
      && r.data.myStats.damage === 300 && r.data.myStats.attacks === 3 && r.data.myStats.side === 'defender',
      `myStats=${JSON.stringify(r.data.myStats)}`);

    // ---- (4) DOM: baris Kontribusimu tampilkan agregat + Pembela ----
    dom = await bootDom(BASE + '/#/war/' + warId, jarA);
    let doc = dom.window.document;
    const line = await waitFor(doc, '#war-my-stats', (el) => el.textContent.includes('Kontribusimu'));
    const lineText = line?.textContent || '';
    check('DOM perang: #war-my-stats "300 kerusakan · 3 serangan sebagai Pembela"',
      !!line && lineText.includes('300') && lineText.includes('3 serangan') && lineText.includes('Pembela'),
      `teks="${lineText}"`);
    dom.window.close(); dom = null;

    // ---- (3) API: serangan nyata menambah myStats ----
    const dbW = openDb();
    const senjataId = dbW.prepare("SELECT id FROM commodities WHERE name = 'Senjata'").get().id;
    dbW.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,1,?) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = ?').run(me.id, senjataId, 5, 5);
    dbW.prepare('UPDATE citizens SET energy = 100, energy_updated_at = ? WHERE id = ?').run(Date.now(), me.id);
    dbW.close();
    r = await api(jarA, `/api/wars/${warId}/attack`, { side: 'attacker', ammo: 'Senjata', tier: 1, energy: 10 });
    check('Serangan nyata sebagai Penyerang berhasil', r.status === 200 && typeof r.data.damage === 'number', `status=${r.status} damage=${r.data.damage}`);
    const realDamage = r.data.damage;
    r = await api(jarA, `/api/wars/${warId}`, undefined, 'GET');
    check('API perang: sesudah serangan nyata → myStats 4 serangan, damage 300+nyata, side attacker',
      r.data.myStats && r.data.myStats.attacks === 4 && r.data.myStats.damage === 300 + realDamage && r.data.myStats.side === 'attacker',
      `myStats=${JSON.stringify(r.data.myStats)} realDamage=${realDamage}`);

    // ---- (5) DOM: sesudah serangan nyata → 4 serangan sebagai Penyerang ----
    dom = await bootDom(BASE + '/#/war/' + warId, jarA);
    doc = dom.window.document;
    const line2 = await waitFor(doc, '#war-my-stats', (el) => el.textContent.includes('Kontribusimu'));
    const line2Text = line2?.textContent || '';
    check('DOM perang: sesudah serangan nyata → "4 serangan sebagai Penyerang"',
      !!line2 && line2Text.includes('4 serangan') && line2Text.includes('Penyerang') && line2Text.includes(String(300 + realDamage)),
      `teks="${line2Text}"`);
    dom.window.close(); dom = null;

    // ---- (6) Pemain B belum menyerang → kalimat "belum menyerang" ----
    const jarB = makeJar();
    r = await api(jarB, '/api/auth/register', { email: 'war-stats-b@test.local', password: 'war12345', username: 'warga_war_stats_b' });
    check('Register pemain B berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
    const meB = (await api(jarB, '/api/me', undefined, 'GET')).data.citizen;
    // Pindahkan B ke wilayah perang supaya halaman tampil penuh.
    const dbB = openDb();
    dbB.prepare('UPDATE citizens SET region_id = ? WHERE id = ?').run(me.region_id, meB.id);
    dbB.close();
    r = await api(jarB, `/api/wars/${warId}`, undefined, 'GET');
    check('API perang: pemain B belum menyerang → myStats 0/0/null', r.status === 200 && r.data.myStats
      && r.data.myStats.damage === 0 && r.data.myStats.attacks === 0 && r.data.myStats.side === null,
      `myStats=${JSON.stringify(r.data.myStats)}`);
    dom = await bootDom(BASE + '/#/war/' + warId, jarB);
    doc = dom.window.document;
    const lineB = await waitFor(doc, '#war-my-stats', (el) => el.textContent.includes('Kontribusimu'));
    const lineBText = lineB?.textContent || '';
    check('DOM perang: pemain B → "Kontribusimu: belum menyerang di perang ini."',
      !!lineB && lineBText.includes('belum menyerang di perang ini'), `teks="${lineBText}"`);
  } catch (e) {
    console.error('[war-my-stats-dom] ERROR:', e);
    process.exitCode = 1;
  } finally {
    if (dom) dom.window.close();
    stop();
  }
  console.log(`\n[war-my-stats-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : process.exitCode || 0;
}

main();
