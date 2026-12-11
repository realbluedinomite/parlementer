// Parlementer — tes DOM Beli Terbaik di papan pasar (v8.1.03, Lane 2,
// poles berkelanjutan).
// Papan pasar (PAPAN PASAR) selama ini hanya menampilkan Harga Terbaik
// JUAL per komoditas — penjual tidak bisa melihat sekilas harga order
// beli tertinggi (ke mana barangnya paling laku dijual) tanpa menggulir
// ke panel ORDER BELI dan memindai order satu-satu. v8.1.03 menambah
// kolom "Beli Terbaik" di papan: MAX(price) order beli per komoditas.
// Aturan debu sama seperti harga terbaik jual (v8.0.86) dan VALAS
// (v8.0.65): order beli yang sisanya (qty - qty_filled) < 10 unit tidak
// menentukan Beli Terbaik.
//
// Membuktikan (di jsdom + server sungguhan), dengan seed:
//   Kayu lokal: penawaran jual 10 @ 0,02 USD; order beli 100 @ 0,015
//     (sisa 100), 50 @ 0,03 terisi 45 (sisa 5 = debu), 20 @ 0,025;
//   Kayu global: order beli 10 @ 1,20 emas; Besi Mentah: tanpa order.
//   (1) API lokal: bestBid Kayu = 0,025 (0,03 debu diabaikan);
//   (2) API global: bestBid Kayu = 1,20 emas;
//   (3) API lokal: bestBid Besi = null; best jual Kayu tetap 0,02;
//   (4) Papan lokal: header memuat "Beli Terbaik"; bid Kayu = nilai
//       lokal hasil konversi (0,025 USD -> mata uang daerah);
//   (5) Papan lokal: bid Besi = '—' (tanpa order beli);
//   (6) Papan global: bid Kayu = "1,2 emas" (fmt memangkas nol akhir);
//   (7) Panduan ekonomi-06 menyebut Beli Terbaik (guide-data.min.js).
// Jalankan: node test/market-best-bid-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3487);
const DB_PATH = testDbPath('/tmp/parlementer-market-best-bid-dom.db');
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
async function api(jar, path, body, method = 'POST') {
  const res = await jar(path, body === undefined ? undefined : { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

async function bootDom(url, jarFetchFn) {
  const html = await (await fetch(BASE + '/')).text();
  const htmlNoFonts = html.replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/g, '')
    .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>/g, '');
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

async function openMarket(dom, hash) {
  const { window } = dom;
  window.location.hash = hash;
  window.route();
  await sleep(900);
}

function comRow(doc, name) {
  return [...doc.querySelectorAll('.board-row')].find((r) => r.textContent.includes(name));
}
function comBid(doc, name) {
  return comRow(doc, name)?.querySelector('.board-bid')?.textContent || '';
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[market-best-bid-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'market-best-bid-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  try {
    let up = false;
    for (let i = 0; i < 120 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[market-best-bid-dom] server tidak menyala'); process.exitCode = 1; return; }

    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi ' + EXPECTED_VERSION, world.version === EXPECTED_VERSION, `version=${world.version}`);

    // --- Warga tes + kurs wilayah domisilinya (acak saat daftar).
    const jar = makeJar();
    const r = await api(jar, '/api/auth/register', { email: 'domBestBid@test.local', password: 'rahasia123', username: 'warga_bestbid' });
    check('Daftar warga_bestbid (API)', r.status === 200 && r.data.ok);
    const me = await (await jar(BASE + '/api/me')).json();
    const citizenId = me.citizen.id;
    const curRes = await (await jar(BASE + '/api/currencies')).json();
    const myCur = (curRes.currencies || []).find((c) => c.regionId === curRes.mine) || { rate: 1, code: 'Rp' };
    // Harga lokal yang BENAR untuk 0,025 USD acuan (cerminan fmtLocal di
    // app.js: USD × 18300 / kurs, 2 desimal + kode mata uang daerah).
    const expectedLocal = (0.025 * 18300 / (myCur.rate || 1)).toLocaleString('id-ID', { maximumFractionDigits: 2 }) + ' ' + myCur.code;

    // --- Seed (langsung ke DB, acuan USD / emas).
    const db = new DatabaseSync(DB_PATH);
    db.exec('PRAGMA busy_timeout = 30000;');
    const kayuId = db.prepare("SELECT id FROM commodities WHERE name = 'Kayu'").get().id;
    const now = Date.now();
    const sell = db.prepare('INSERT INTO market_offers (seller_id, scope, commodity_id, tier, qty, price, created_at) VALUES (?,?,?,?,?,?,?) RETURNING id')
      .get(citizenId, 'local', kayuId, 1, 10, 0.02, now);
    const buy = (scope, qty, filled, price) => db.prepare(
      'INSERT INTO market_buy_orders (buyer_id, scope, commodity_id, tier, qty, qty_filled, price, created_at) VALUES (?,?,?,?,?,?,?,?) RETURNING id')
      .get(citizenId, scope, kayuId, 1, qty, filled, price, now);
    const b1 = buy('local', 100, 0, 0.015);
    const b2 = buy('local', 50, 45, 0.03);
    const b3 = buy('local', 20, 0, 0.025);
    const b4 = buy('global', 10, 0, 1.20);
    db.close();
    check('Seed: 1 penawaran jual + 4 order beli tersimpan',
      !!sell?.id && !!b1?.id && !!b2?.id && !!b3?.id && !!b4?.id,
      `jual=${sell?.id} beli=${[b1?.id, b2?.id, b3?.id, b4?.id].join(',')}`);

    // --- (1)-(3) API per scope.
    const mLocal = await (await jar(BASE + '/api/market?scope=local')).json();
    const kayuLocal = (mLocal.commodities || []).find((c) => c.name === 'Kayu');
    const besiLocal = (mLocal.commodities || []).find((c) => c.name === 'Besi Mentah');
    check('(1) API lokal: bestBid Kayu = 0,025 (order 0,03 sisa 5 = debu, diabaikan)',
      kayuLocal?.bestBid === 0.025, `bestBid=${kayuLocal?.bestBid}`);
    check('(3a) API lokal: best jual Kayu tetap 0,02 (sisi jual tidak berubah)',
      kayuLocal?.best === 0.02, `best=${kayuLocal?.best}`);
    check('(3b) API lokal: bestBid Besi Mentah = null (tanpa order beli)',
      besiLocal?.bestBid === null || besiLocal?.bestBid === undefined, `bestBid=${besiLocal?.bestBid}`);
    const mGlobal = await (await jar(BASE + '/api/market?scope=global')).json();
    const kayuGlobal = (mGlobal.commodities || []).find((c) => c.name === 'Kayu');
    check('(2) API global: bestBid Kayu = 1,20 emas', kayuGlobal?.bestBid === 1.2, `bestBid=${kayuGlobal?.bestBid}`);

    dom = await bootDom(BASE + '/#/dashboard', jar);
    const doc = dom.window.document;

    // --- (4)-(5) Papan Pasar Lokal.
    await openMarket(dom, '#/market');
    const head = doc.querySelector('.board-head')?.textContent || '';
    check('(4a) Papan lokal: header memuat kolom "Beli Terbaik"', head.includes('Beli Terbaik'), `header="${head.trim()}"`);
    check('(4b) Papan lokal: Beli Terbaik Kayu = ' + expectedLocal,
      comBid(doc, 'Kayu').includes(expectedLocal), `bid="${comBid(doc, 'Kayu').trim()}"`);
    check('(5) Papan lokal: Beli Terbaik Besi Mentah = — (tanpa order beli)',
      comBid(doc, 'Besi Mentah').trim() === '—', `bid="${comBid(doc, 'Besi Mentah').trim()}"`);

    // --- (6) Papan Pasar Global.
    await openMarket(dom, '#/global');
    check('(6) Papan global: Beli Terbaik Kayu = "1,2 emas"',
      comBid(doc, 'Kayu').includes('1,2') && comBid(doc, 'Kayu').includes('emas'), `bid="${comBid(doc, 'Kayu').trim()}"`);

    // --- (7) Panduan ekonomi-06 menyebut Beli Terbaik (build segar).
    const guideMin = await (await fetch(BASE + '/js/guide-data.min.js')).text();
    check('(7) Panduan: ekonomi-06 menyebut Beli Terbaik',
      guideMin.includes('Beli Terbaik'), 'guide-data.min.js');
  } finally {
    if (dom) dom.window.close();
    stop();
  }
  console.log(`\n[market-best-bid-dom] ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
