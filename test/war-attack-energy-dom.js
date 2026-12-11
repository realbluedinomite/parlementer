// Parlementer — tes DOM tombol MINUM ENERGI di halaman perang (v8.1.04, Lane 6).
// Membuktikan (server sungguhan + halaman perang di jsdom), DP #112
// (Vincent, cs-5): sisa energi + tombol minum energi langsung di halaman
// Serang (Komando Serangan), tanpa pindah ke Inventaris.
//   API GET /api/wars/:id:
//     (1) mengembalikan myDrinks = stok 'Minuman Energi' di inventaris
//         (0 bila tidak punya; N sesudah diberi N kaleng lewat DB) +
//         myEnergy = energi warga saat ini.
//   DOM halaman perang (#/war/:id), perang aktif + di garis depan:
//     (2) baris #war-energy-line menampilkan energi + stok kaleng
//         ("Energi 40/100 · Minuman Energi: ×10");
//     (3) tombol #btn-war-drink aktif + petunjuk "Minum sampai penuh";
//     (4) klik tombol meminum sampai penuh (10 kaleng × +1 = energi 40→50,
//         stok 0) — baris energi + API ikut berubah, tanpa pindah halaman;
//     (5) sesudah kaleng habis tombol nonaktif + petunjuk "Tidak ada
//         Minuman Energi";
//     (6) energi penuh (100) + masih ada kaleng: tombol nonaktif +
//         petunjuk "Energi sudah penuh.";
//     (7) perang sudah berakhir: tidak ada tombol minum;
//     (8) tidak di garis depan: tidak ada tombol minum.
// Jalankan: node test/war-attack-energy-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';

const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3573);
const DB_PATH = testDbPath('/tmp/parlementer-war-attack-energy.db');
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

  console.log('[war-attack-energy-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'war-attack-energy-dom-test-secret' },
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
    let r = await api(jarA, '/api/auth/register', { email: 'war-drink@test.local', password: 'war12345', username: 'warga_war_drink' });
    check('Register pemain A berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
    const me = (await api(jarA, '/api/me', undefined, 'GET')).data.citizen;
    check('Pemain A punya warga + wilayah', !!me && !!me.region_id, `region_id=${me?.region_id}`);

    // Perang aktif di wilayah pemain A (sisip langsung ke DB, pola e2e).
    const db = openDb();
    const warIns = db.prepare("INSERT INTO wars (name, region_id, attacker_label, defender_label, score_a, score_d, status, winner, ends_at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)")
      .run('Perang Tes Minum Energi', me.region_id, 'Pemberontak Tes', 'Republik Indonesia', 0, 0, 'active', '', Date.now() + 7 * 86400000, Date.now());
    const warId = Number(warIns.lastInsertRowid);
    db.close();
    check('Perang tes dibuat di wilayah pemain', warId > 0, `warId=${warId}`);

    // ---- (1) API: myDrinks + myEnergy ----
    r = await api(jarA, `/api/wars/${warId}`, undefined, 'GET');
    check('API perang: tanpa kaleng myDrinks = 0 + myEnergy angka', r.status === 200 && r.data.myDrinks === 0 && typeof r.data.myEnergy === 'number',
      `myDrinks=${r.data.myDrinks} myEnergy=${r.data.myEnergy}`);
    // Beri 10 kaleng Minuman Energi + set energi 40 (pola e2e).
    const dbS = openDb();
    const drinkId = dbS.prepare("SELECT id FROM commodities WHERE name = 'Minuman Energi'").get().id;
    dbS.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,1,?) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = ?').run(me.id, drinkId, 10, 10);
    dbS.prepare('UPDATE citizens SET energy = 40, energy_updated_at = ? WHERE id = ?').run(Date.now(), me.id);
    dbS.close();
    r = await api(jarA, `/api/wars/${warId}`, undefined, 'GET');
    check('API perang: 10 kaleng + energi 40 → myDrinks 10, myEnergy 40', r.status === 200 && r.data.myDrinks === 10 && r.data.myEnergy === 40,
      `myDrinks=${r.data.myDrinks} myEnergy=${r.data.myEnergy}`);

    // ---- (2)(3) DOM: baris energi + tombol minum aktif ----
    dom = await bootDom(BASE + '/#/war/' + warId, jarA);
    let doc = dom.window.document;
    const line = await waitFor(doc, '#war-energy-line', (el) => el.textContent.includes('Minuman Energi'));
    const lineText = line?.textContent || '';
    check('DOM perang: baris energi tampilkan energi 40 + stok ×10', !!line && lineText.includes('40') && lineText.includes('×10'), `teks="${lineText}"`);
    const btn = doc.querySelector('#btn-war-drink');
    check('DOM perang: tombol MINUM ENERGI tampil + aktif', !!btn && !btn.disabled, `disabled=${btn?.disabled}`);
    const hint = doc.querySelector('#war-drink-hint')?.textContent || '';
    check('DOM perang: petunjuk "Minum sampai penuh"', hint.includes('Minum sampai penuh'), `teks="${hint}"`);

    // ---- (4) DOM: klik minum → energi 40→50, stok 10→0, tetap di halaman ----
    btn.click();
    const lineAfter = await waitFor(doc, '#war-energy-line', (el) => el.textContent.includes('×0'), 24);
    const lineAfterText = lineAfter?.textContent || '';
    check('DOM perang: klik MINUM → energi 50 + stok ×0 (tetap di halaman perang)', lineAfterText.includes('50') && lineAfterText.includes('×0'),
      `teks="${lineAfterText}"`);
    const meAfter = (await api(jarA, '/api/me', undefined, 'GET')).data.citizen;
    check('API /api/me: energi warga kini 50 sesudah minum', meAfter.energy === 50, `energy=${meAfter.energy}`);
    r = await api(jarA, `/api/wars/${warId}`, undefined, 'GET');
    check('API perang: myDrinks kini 0 sesudah minum', r.data.myDrinks === 0, `myDrinks=${r.data.myDrinks}`);

    // ---- (5) DOM: kaleng habis → tombol nonaktif + petunjuk ----
    const btnAfter = doc.querySelector('#btn-war-drink');
    const hintAfter = doc.querySelector('#war-drink-hint')?.textContent || '';
    check('DOM perang: kaleng habis → tombol nonaktif', !!btnAfter && btnAfter.disabled, `disabled=${btnAfter?.disabled}`);
    check('DOM perang: kaleng habis → petunjuk "Tidak ada Minuman Energi"', hintAfter.includes('Tidak ada Minuman Energi'), `teks="${hintAfter}"`);
    dom.window.close(); dom = null;

    // ---- (6) DOM: energi penuh + masih ada kaleng → nonaktif + "sudah penuh" ----
    const dbF = openDb();
    dbF.prepare('UPDATE citizens SET energy = 100, energy_updated_at = ? WHERE id = ?').run(Date.now(), me.id);
    dbF.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,1,?) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = ?').run(me.id, drinkId, 5, 5);
    dbF.close();
    dom = await bootDom(BASE + '/#/war/' + warId, jarA);
    doc = dom.window.document;
    const lineFull = await waitFor(doc, '#war-energy-line', (el) => el.textContent.includes('Minuman Energi'));
    check('DOM perang: energi penuh → baris tampilkan 100 + stok ×5', (lineFull?.textContent || '').includes('100') && (lineFull?.textContent || '').includes('×5'),
      `teks="${lineFull?.textContent || ''}"`);
    const btnFull = doc.querySelector('#btn-war-drink');
    const hintFull = doc.querySelector('#war-drink-hint')?.textContent || '';
    check('DOM perang: energi penuh → tombol nonaktif', !!btnFull && btnFull.disabled, `disabled=${btnFull?.disabled}`);
    check('DOM perang: energi penuh → petunjuk "Energi sudah penuh."', hintFull.includes('Energi sudah penuh.'), `teks="${hintFull}"`);
    dom.window.close(); dom = null;

    // ---- (7) DOM: perang berakhir → tidak ada tombol minum ----
    const dbE = openDb();
    dbE.prepare("UPDATE wars SET status = 'ended', winner = 'Pemberontak Tes' WHERE id = ?").run(warId);
    dbE.close();
    dom = await bootDom(BASE + '/#/war/' + warId, jarA);
    doc = dom.window.document;
    await waitFor(doc, '#page', (el) => el.textContent.includes('Perang sudah berakhir'));
    check('DOM perang: perang berakhir → tidak ada tombol MINUM ENERGI', !doc.querySelector('#btn-war-drink'),
      `teks halaman="${(doc.querySelector('#page')?.textContent || '').slice(0, 80)}"`);
    dom.window.close(); dom = null;

    // ---- (8) DOM: tidak di garis depan → tidak ada tombol minum ----
    const dbN = openDb();
    dbN.prepare("UPDATE wars SET status = 'active' WHERE id = ?").run(warId);
    const otherRegion = dbN.prepare('SELECT id FROM regions WHERE id != ? LIMIT 1').get(me.region_id).id;
    dbN.prepare('UPDATE citizens SET region_id = ? WHERE id = ?').run(otherRegion, me.id);
    dbN.close();
    dom = await bootDom(BASE + '/#/war/' + warId, jarA);
    doc = dom.window.document;
    await waitFor(doc, '#page', (el) => el.textContent.includes('TIDAK DI GARIS DEPAN'));
    check('DOM perang: tidak di garis depan → tidak ada tombol MINUM ENERGI', !doc.querySelector('#btn-war-drink'),
      `teks halaman="${(doc.querySelector('#page')?.textContent || '').slice(0, 80)}"`);
  } catch (e) {
    console.error('[war-attack-energy-dom] ERROR:', e);
    process.exitCode = 1;
  } finally {
    if (dom) dom.window.close();
    stop();
  }
  console.log(`\n[war-attack-energy-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : process.exitCode || 0;
}

main();
