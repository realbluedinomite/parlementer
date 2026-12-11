// Parlementer — tes DOM cara dapat Tiket (v8.1.92, DP #111, Lane 3).
// Membuktikan (di jsdom + server sungguhan):
//   (1) Panduan menjawab pertanyaan "cara MEMBUAT Tiket": entri
//       travel-01 + ekonomi-19 menyebut Tiket TIDAK bisa dibuat atau
//       diproduksi (tidak ada perusahaan yang membuatnya) dan satu-satunya
//       cara dapat Tiket adalah paket awal (3 Tiket) + beli di pasar dari
//       pemain lain. Total panduan TETAP 278 (tanpa entri baru).
//   (2) Halaman Peta (#/map) menampilkan jumlah Tiket pemain
//       (#map-ticket-count) + petunjuk "tidak bisa dibuat" + tombol
//       "Beli Tiket di Pasar" (data-goto="#/market"); warga baru (paket
//       awal) = 3 Tiket.
//   (3) Warga yang Tiketnya habis (0) tetap melihat hitungan 0 + tombol
//       beli yang sama — tidak ada jalan buntu tanpa petunjuk.
//   (4) Klik tombol "Beli Tiket di Pasar" membuka halaman Pasar (#/market).
// Jalankan: scripts/test-lane.sh node test/ticket-cara-dapat-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3494);
const DB_PATH = testDbPath('/tmp/parlementer-ticket-cara-dapat-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.1.98';
const EXPECTED_ENTRIES = 278;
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
  const res = await jar(path, body === undefined && !method ? undefined : { method: method || 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
  return { status: res.status, data: await res.json().catch(() => ({})) };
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

  console.log('[ticket-cara-dapat-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'ticket-cara-dapat-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/api/world'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan /api/world merespons', up);
    if (!up) { console.log('[ticket-cara-dapat-dom] server tidak menyala'); process.exitCode = 1; return; }
    const w = await (await fetch(BASE + '/api/world')).json();
    check('Statis: VERSION 8.1.98', w.version === EXPECTED_VERSION, `version=${w.version}`);

    const jarA = makeJar();
    let r = await api(jarA, '/api/auth/register', { email: 'domTiketA@test.local', password: 'rahasia123', username: 'warga_tiket_a' });
    check('Daftar pemain A (API)', r.status === 200 && r.data.ok, `status=${r.status}`);

    // --- (1) Panduan: travel-01 + ekonomi-19 menjawab "cara membuat Tiket" ---
    r = await api(jarA, '/api/inventory');
    const tiketA = (r.data.items || []).filter((i) => i.name === 'Tiket').reduce((n, i) => n + (Number(i.qty) || 0), 0);
    check('API: paket awal memberi 3 Tiket', tiketA === 3, `tiket=${tiketA}`);

    dom = await bootDom(BASE + '/#/book', jarA);
    let doc = dom.window.document;
    const guide = dom.window.eval('typeof GUIDE_DATA !== "undefined" ? GUIDE_DATA : null');
    check('GUIDE_DATA termuat (278 entri)', Array.isArray(guide) && guide.length === EXPECTED_ENTRIES, `len=${guide?.length}`);
    const travel01 = (guide || []).find((g) => g.id === 'travel-01');
    const eko19 = (guide || []).find((g) => g.id === 'ekonomi-19');
    check('Panduan travel-01 ada', !!travel01);
    check('travel-01: Tiket TIDAK bisa dibuat/diproduksi', !!travel01 && /tidak bisa dibuat/i.test(travel01.body), travel01?.body?.slice(0, 80));
    check('travel-01: sebut paket awal + beli di pasar', !!travel01 && /paket awal/i.test(travel01.body) && /pasar/i.test(travel01.body));
    check('Panduan ekonomi-19 ada', !!eko19);
    check('ekonomi-19: Tiket TIDAK bisa dibuat/diproduksi', !!eko19 && /tidak bisa dibuat/i.test(eko19.body), eko19?.body?.slice(0, 80));
    check('ekonomi-19: satu-satunya cara = beli di pasar', !!eko19 && /satu-satunya cara.*pasar/i.test(eko19.body));
    dom.window.close(); dom = null;

    // --- (2) Peta: hitungan Tiket + tombol beli (warga baru = 3) ---
    dom = await bootDom(BASE + '/#/map', jarA);
    doc = dom.window.document;
    const countEl = doc.querySelector('#map-ticket-count');
    check('Peta: #map-ticket-count ada', !!countEl);
    check('Peta: Tiket kamu = 3 (paket awal)', countEl?.textContent?.trim() === '3', `count=${countEl?.textContent?.trim()}`);
    const hint = doc.querySelector('#map-ticket-hint');
    check('Peta: petunjuk Tiket ada', !!hint);
    check('Peta: petunjuk menyebut "tidak bisa dibuat"', !!hint && /tidak bisa dibuat/i.test(hint.textContent));
    const buyBtn = [...doc.querySelectorAll('#map-ticket-hint [data-goto]')].find((b) => b.textContent.includes('Beli Tiket di Pasar'));
    check('Peta: tombol "Beli Tiket di Pasar" ada', !!buyBtn);
    check('Peta: tombol menuju #/market', buyBtn?.getAttribute('data-goto') === '#/market', buyBtn?.getAttribute('data-goto'));

    // --- (4) Klik tombol beli membuka Pasar ---
    buyBtn.click();
    await sleep(1500);
    check('Klik beli Tiket membuka #/market', dom.window.location.hash === '#/market', `hash=${dom.window.location.hash}`);
    dom.window.close(); dom = null;

    // --- (3) Warga tanpa Tiket: hitungan 0 + tombol tetap ada ---
    const jarB = makeJar();
    r = await api(jarB, '/api/auth/register', { email: 'domTiketB@test.local', password: 'rahasia123', username: 'warga_tiket_b' });
    check('Daftar pemain B (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    {
      const db = new DatabaseSync(DB_PATH);
      db.prepare("DELETE FROM inventory WHERE citizen_id = (SELECT id FROM citizens WHERE user_id = (SELECT id FROM users WHERE username = 'warga_tiket_b')) AND commodity_id = (SELECT id FROM commodities WHERE name = 'Tiket')").run();
      db.close();
    }
    r = await api(jarB, '/api/inventory');
    const tiketB = (r.data.items || []).filter((i) => i.name === 'Tiket').reduce((n, i) => n + (Number(i.qty) || 0), 0);
    check('API: pemain B kini 0 Tiket', tiketB === 0, `tiket=${tiketB}`);
    dom = await bootDom(BASE + '/#/map', jarB);
    doc = dom.window.document;
    const countB = doc.querySelector('#map-ticket-count');
    check('Peta (0 Tiket): hitungan = 0', countB?.textContent?.trim() === '0', `count=${countB?.textContent?.trim()}`);
    const hintB = doc.querySelector('#map-ticket-hint');
    check('Peta (0 Tiket): petunjuk tetap ada', !!hintB && /tidak bisa dibuat/i.test(hintB.textContent));
    const buyBtnB = [...doc.querySelectorAll('#map-ticket-hint [data-goto]')].find((b) => b.textContent.includes('Beli Tiket di Pasar'));
    check('Peta (0 Tiket): tombol beli tetap ada', !!buyBtnB && buyBtnB.getAttribute('data-goto') === '#/market');
    dom.window.close(); dom = null;
  } catch (e) {
    console.error('[ticket-cara-dapat-dom] ERROR:', e);
    failed++;
  } finally {
    if (dom) { try { dom.window.close(); } catch {} }
    stop();
  }
  console.log(`\n[ticket-cara-dapat-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : 0;
}
main();
