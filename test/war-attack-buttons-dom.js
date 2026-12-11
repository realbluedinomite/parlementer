// Parlementer — tes DOM tombol SERANG nonaktif bila pratinjau bilang
// serangan tidak bisa dilakukan (v8.1.56, Lane 6).
// Membuktikan (server sungguhan + halaman perang di jsdom):
//   DOM halaman perang (#/war/:id), perang aktif + di garis depan,
//   Senjata T1 ×5 + energi 40:
//     (1) kombinasi valid (Senjata T1, 10 energi): pratinjau tampilkan
//         "Perkiraan kerusakan" + KEDUA tombol SERANG aktif;
//     (2) tier diganti 5 (tidak ada Senjata T5): pratinjau sebut
//         "Tidak ada Senjata tier 5" + KEDUA tombol nonaktif;
//     (3) tier kembali 1, energi diganti 50 (punya 40): pratinjau sebut
//         "Butuh 50 energi" + KEDUA tombol nonaktif;
//     (4) energi kembali 10: KEDUA tombol aktif lagi;
//     (5) klik tombol yang nonaktif TIDAK menyerang (0 baris war_attacks);
//     (6) tanpa amunisi sama sekali (reload): tombol nonaktif +
//         pratinjau "Tidak ada Senjata tier 1";
//     (7) API preview ikut bilang canAttack false + reasons.
// Jalankan: TEST_LANE=6 node test/war-attack-buttons-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';

const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3574);
const DB_PATH = testDbPath('/tmp/parlementer-war-attack-buttons.db');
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

function attackButtons(doc) {
  return [...doc.querySelectorAll('[data-attack]')];
}

function setSelect(dom, doc, sel, value) {
  const el = doc.querySelector(sel);
  el.value = value;
  el.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[war-attack-buttons-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'war-attack-buttons-dom-test-secret' },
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
    let r = await api(jarA, '/api/auth/register', { email: 'war-btn@test.local', password: 'war12345', username: 'warga_war_btn' });
    check('Register pemain A berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
    const me = (await api(jarA, '/api/me', undefined, 'GET')).data.citizen;
    check('Pemain A punya warga + wilayah', !!me && !!me.region_id, `region_id=${me?.region_id}`);

    // Perang aktif di wilayah pemain A (sisip langsung ke DB, pola e2e).
    const db = openDb();
    const warIns = db.prepare("INSERT INTO wars (name, region_id, attacker_label, defender_label, score_a, score_d, status, winner, ends_at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)")
      .run('Perang Tes Tombol Serang', me.region_id, 'Pemberontak Tes', 'Republik Indonesia', 0, 0, 'active', '', Date.now() + 7 * 86400000, Date.now());
    const warId = Number(warIns.lastInsertRowid);
    // Senjata T1 ×5 + energi 40.
    const senjataId = db.prepare("SELECT id FROM commodities WHERE name = 'Senjata'").get().id;
    db.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,1,?) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = ?').run(me.id, senjataId, 5, 5);
    db.prepare('UPDATE citizens SET energy = 40, energy_updated_at = ? WHERE id = ?').run(Date.now(), me.id);
    db.close();
    check('Perang tes dibuat di wilayah pemain', warId > 0, `warId=${warId}`);

    dom = await bootDom(BASE + '/#/war/' + warId, jarA);
    let doc = dom.window.document;

    // ---- (1) DOM: kombinasi valid → pratinjau + KEDUA tombol aktif ----
    const preview = await waitFor(doc, '#attack-preview', (el) => el.textContent.includes('Perkiraan kerusakan'));
    check('DOM perang: pratinjau tampilkan "Perkiraan kerusakan"', (preview?.textContent || '').includes('Perkiraan kerusakan'),
      `teks="${(preview?.textContent || '').slice(0, 100)}"`);
    let btns = attackButtons(doc);
    check('DOM perang: kombinasi valid → 2 tombol SERANG tampil + aktif', btns.length === 2 && btns.every((b) => !b.disabled),
      `tombol=${btns.length} disabled=[${btns.map((b) => b.disabled)}]`);

    // ---- (2) DOM: tier 5 (tidak ada stok) → KEDUA tombol nonaktif ----
    setSelect(dom, doc, '#attack-tier', '5');
    await waitFor(doc, '#attack-preview', (el) => el.textContent.includes('Tidak ada Senjata tier 5'));
    check('DOM perang: tier 5 → pratinjau "Tidak ada Senjata tier 5"', (doc.querySelector('#attack-preview')?.textContent || '').includes('Tidak ada Senjata tier 5'));
    btns = attackButtons(doc);
    check('DOM perang: tier 5 → KEDUA tombol SERANG nonaktif', btns.length === 2 && btns.every((b) => b.disabled),
      `disabled=[${btns.map((b) => b.disabled)}]`);
    check('DOM perang: tier 5 → title tombol sebut alasannya', btns.every((b) => (b.title || '').includes('Tidak ada Senjata tier 5')),
      `title="${btns[0]?.title || ''}"`);

    // ---- (3) DOM: energi 50 (punya 40) → KEDUA tombol nonaktif ----
    setSelect(dom, doc, '#attack-tier', '1');
    setSelect(dom, doc, '#attack-energy', '50');
    await waitFor(doc, '#attack-preview', (el) => el.textContent.includes('Butuh 50 energi'));
    check('DOM perang: energi 50 → pratinjau "Butuh 50 energi"', (doc.querySelector('#attack-preview')?.textContent || '').includes('Butuh 50 energi'));
    btns = attackButtons(doc);
    check('DOM perang: energi 50 → KEDUA tombol SERANG nonaktif', btns.length === 2 && btns.every((b) => b.disabled),
      `disabled=[${btns.map((b) => b.disabled)}]`);

    // ---- (4) DOM: kembali ke kombinasi valid → KEDUA tombol aktif lagi ----
    setSelect(dom, doc, '#attack-energy', '10');
    await waitFor(doc, '#attack-preview', (el) => el.textContent.includes('Perkiraan kerusakan') && !el.textContent.includes('Butuh 50 energi'));
    btns = attackButtons(doc);
    check('DOM perang: kembali valid → KEDUA tombol SERANG aktif lagi', btns.length === 2 && btns.every((b) => !b.disabled),
      `disabled=[${btns.map((b) => b.disabled)}]`);

    // ---- (5) DOM: klik tombol nonaktif TIDAK menyerang ----
    setSelect(dom, doc, '#attack-tier', '5');
    await waitFor(doc, '#attack-preview', (el) => el.textContent.includes('Tidak ada Senjata tier 5'));
    btns = attackButtons(doc);
    check('DOM perang: sebelum klik, tombol nonaktif (prasyarat cek 5)', btns.every((b) => b.disabled));
    btns[0].click();
    await sleep(800);
    const dbC = openDb();
    const atkCount = dbC.prepare('SELECT COUNT(*) AS n FROM war_attacks WHERE war_id = ?').get(warId).n;
    dbC.close();
    check('DOM perang: klik tombol nonaktif → 0 serangan tercatat', atkCount === 0, `war_attacks=${atkCount}`);
    dom.window.close(); dom = null;

    // ---- (6) DOM: tanpa amunisi sama sekali → tombol nonaktif sesudah reload ----
    const dbN = openDb();
    dbN.prepare('DELETE FROM inventory WHERE citizen_id = ? AND commodity_id = ?').run(me.id, senjataId);
    dbN.close();
    dom = await bootDom(BASE + '/#/war/' + warId, jarA);
    doc = dom.window.document;
    const previewNoAmmo = await waitFor(doc, '#attack-preview', (el) => el.textContent.includes('Tidak ada Senjata tier 1'));
    check('DOM perang: tanpa amunisi → pratinjau "Tidak ada Senjata tier 1"', (previewNoAmmo?.textContent || '').includes('Tidak ada Senjata tier 1'),
      `teks="${(previewNoAmmo?.textContent || '').slice(0, 120)}"`);
    btns = attackButtons(doc);
    check('DOM perang: tanpa amunisi → KEDUA tombol SERANG nonaktif', btns.length === 2 && btns.every((b) => b.disabled),
      `tombol=${btns.length} disabled=[${btns.map((b) => b.disabled)}]`);

    // ---- (7) API: preview canAttack false + reasons ----
    r = await api(jarA, `/api/wars/${warId}/preview?ammo=Senjata&tier=1&energy=10`, undefined, 'GET');
    check('API preview: tanpa amunisi → canAttack false + reasons', r.status === 200 && r.data.canAttack === false
      && (r.data.reasons || []).join(' ').includes('Tidak ada Senjata tier 1'),
      `canAttack=${r.data.canAttack} reasons=${JSON.stringify(r.data.reasons)}`);
  } catch (e) {
    console.error('[war-attack-buttons-dom] ERROR:', e);
    process.exitCode = 1;
  } finally {
    if (dom) dom.window.close();
    stop();
  }
  console.log(`\n[war-attack-buttons-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : process.exitCode || 0;
}

main();
