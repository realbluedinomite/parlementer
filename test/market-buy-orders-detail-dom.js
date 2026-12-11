// Parlementer — tes DOM order beli per komoditas di detail papan pasar
// (v8.1.04, Lane 2, poles berkelanjutan).
//
// Papan pasar (v8.1.03) menampilkan Beli Terbaik per komoditas, tapi panel
// detail komoditas (#offer-detail, sesudah klik baris papan) selama ini
// HANYA menampilkan penawaran JUAL — penjual yang mau menjual ke order
// beli harus menggulir ke panel ORDER BELI yang mencampur semua komoditas.
// v8.1.04 menampilkan order beli komoditas yang diklik itu juga di detail,
// lengkap dengan tombol JUAL yang sama (POST /api/market/sell-to-order).
//
// Membuktikan (di jsdom + server sungguhan), dengan seed:
//   Pembeli (warga_pembeli): order beli lokal Kayu T1 100 @ 0,02 USD,
//     Kayu T2 50 @ 0,03 USD, Besi Mentah T1 20 @ 0,05 USD; global Kayu
//     T1 10 @ 1,50 emas. Penjual (warga_penjual, pengguna DOM): inventaris
//     Kayu T1 20 + penawaran jual Kayu T1 10 @ 0,025 USD (lokal).
//   (1) API lokal: buyOrders Kayu = 2, Besi = 1;
//   (2) Detail Kayu (lokal): judul "ORDER BELI — Kayu", 2 tombol JUAL,
//       baris menampilkan nama pembeli + "butuh 100/100" + "Milikmu: 20";
//   (3) Detail Besi Mentah (lokal): 1 tombol JUAL, "butuh 20/20";
//   (4) Detail komoditas tanpa order beli: "Belum ada order beli untuk
//       komoditas ini.";
//   (5) Klik JUAL di detail Kayu (qty default 10): order terisi 10 —
//       API qty_filled = 10, inventaris penjual Kayu T1 20 -> 10 — lalu
//       buka lagi detail Kayu: baris menampilkan "butuh 90/100";
//   (6) Detail Kayu (global): 1 tombol JUAL, harga "1,5 emas";
//   (7) Panduan ekonomi-06 menyebut tombol JUAL langsung dari detail
//       (build segar).
//   (8) Baris Fungsi di panel detail (v8.1.62, Lane 3 — lanjutan v8.1.55
//       di Inventaris): pembeli melihat fungsi barang SEBELUM membeli —
//       Kayu (Bengkel Lapangan), Besi Mentah (Gudang Industri), Tembaga
//       Mentah tanpa penawaran (tetap tampil + "Belum ada penawaran"),
//       Makanan TANPA baris (tidak ada di peta INV_ITEM_USE — fungsinya
//       dijelaskan tombol MAKAN di Inventaris), + Kayu global juga tampil.
// Jalankan: node test/market-buy-orders-detail-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3488);
const DB_PATH = testDbPath('/tmp/parlementer-market-buy-orders-detail-dom.db');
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

function clickBoardRow(doc, name) {
  const row = [...doc.querySelectorAll('.board-row')].find((r) => r.textContent.includes(name));
  if (!row) return false;
  row.click();
  return true;
}
function detailSellButtons(doc) {
  return [...doc.querySelectorAll('#offer-detail [data-sell-order-detail]')];
}
function detailText(doc) {
  return doc.querySelector('#offer-detail')?.textContent || '';
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[market-buy-orders-detail-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'market-buy-orders-detail-dom-test-secret' },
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
    if (!up) { console.log('[market-buy-orders-detail-dom] server tidak menyala'); process.exitCode = 1; return; }

    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi ' + EXPECTED_VERSION, world.version === EXPECTED_VERSION, `version=${world.version}`);

    // --- Dua warga: pembeli (pasang order) + penjual (pengguna DOM).
    const jarBuyer = makeJar();
    const rb = await api(jarBuyer, '/api/auth/register', { email: 'domBuyDetailBuyer@test.local', password: 'rahasia123', username: 'warga_pembeli' });
    check('Daftar warga_pembeli (API)', rb.status === 200 && rb.data.ok);
    const buyerId = (await (await jarBuyer(BASE + '/api/me')).json()).citizen.id;
    const jarSeller = makeJar();
    const rs = await api(jarSeller, '/api/auth/register', { email: 'domBuyDetailSeller@test.local', password: 'rahasia123', username: 'warga_penjual' });
    check('Daftar warga_penjual (API)', rs.status === 200 && rs.data.ok);
    const sellerId = (await (await jarSeller(BASE + '/api/me')).json()).citizen.id;

    // --- Seed (langsung ke DB, acuan USD / emas).
    const db = new DatabaseSync(DB_PATH);
    db.exec('PRAGMA busy_timeout = 30000;');
    const comId = (name) => db.prepare('SELECT id FROM commodities WHERE name = ?').get(name)?.id;
    const kayuId = comId('Kayu');
    const besiId = comId('Besi Mentah');
    const allComs = db.prepare('SELECT name FROM commodities ORDER BY name').all().map((r) => r.name);
    const emptyCom = allComs.find((n) => n !== 'Kayu' && n !== 'Besi Mentah');
    const now = Date.now();
    const buy = (scope, com, tier, qty, filled, price) => db.prepare(
      'INSERT INTO market_buy_orders (buyer_id, scope, commodity_id, tier, qty, qty_filled, price, created_at) VALUES (?,?,?,?,?,?,?,?) RETURNING id')
      .get(buyerId, scope, com, tier, qty, filled, price, now);
    const oKayuT1 = buy('local', kayuId, 1, 100, 0, 0.02);
    const oKayuT2 = buy('local', kayuId, 2, 50, 0, 0.03);
    const oBesi = buy('local', besiId, 1, 20, 0, 0.05);
    const oKayuGlobal = buy('global', kayuId, 1, 10, 0, 1.5);
    const sell = db.prepare('INSERT INTO market_offers (seller_id, scope, commodity_id, tier, qty, price, created_at) VALUES (?,?,?,?,?,?,?) RETURNING id')
      .get(sellerId, 'local', kayuId, 1, 10, 0.025, now);
    db.prepare(`INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,?,?)
      ON CONFLICT(citizen_id, commodity_id, tier) DO UPDATE SET qty = excluded.qty`)
      .run(sellerId, kayuId, 1, 20);
    db.close();
    check('Seed: 4 order beli + 1 penawaran jual + inventaris penjual Kayu T1 20',
      !!oKayuT1?.id && !!oKayuT2?.id && !!oBesi?.id && !!oKayuGlobal?.id && !!sell?.id,
      `beli=${[oKayuT1?.id, oKayuT2?.id, oBesi?.id, oKayuGlobal?.id].join(',')} jual=${sell?.id}`);
    check('Komoditas tanpa order beli ditemukan (' + emptyCom + ')', !!emptyCom);

    // --- (1) API lokal: order beli per komoditas.
    const mLocal = await (await jarSeller(BASE + '/api/market?scope=local')).json();
    const kayuBids = (mLocal.buyOrders || []).filter((o) => o.commodity_id === kayuId);
    const besiBids = (mLocal.buyOrders || []).filter((o) => o.commodity_id === besiId);
    check('(1a) API lokal: order beli Kayu = 2 (T1 + T2)', kayuBids.length === 2, `n=${kayuBids.length}`);
    check('(1b) API lokal: order beli Besi Mentah = 1', besiBids.length === 1, `n=${besiBids.length}`);

    dom = await bootDom(BASE + '/#/dashboard', jarSeller);
    const doc = dom.window.document;

    // --- (2) Detail Kayu (lokal).
    await openMarket(dom, '#/market');
    check('(2a) Klik baris papan Kayu', clickBoardRow(doc, 'Kayu'));
    await sleep(500);
    check('(2b) Detail Kayu: judul "ORDER BELI — Kayu"', detailText(doc).includes('ORDER BELI — Kayu'), detailText(doc).slice(0, 120));
    check('(2c) Detail Kayu: 2 tombol JUAL order beli', detailSellButtons(doc).length === 2, `n=${detailSellButtons(doc).length}`);
    check('(2d) Detail Kayu: baris menampilkan nama pembeli', detailText(doc).includes('warga_pembeli'));
    check('(2e) Detail Kayu: "butuh 100/100" (T1) + "Milikmu: 20"', detailText(doc).includes('butuh 100/100') && detailText(doc).includes('Milikmu: 20'));

    // --- (3) Detail Besi Mentah (lokal).
    check('(3a) Klik baris papan Besi Mentah', clickBoardRow(doc, 'Besi Mentah'));
    await sleep(500);
    check('(3b) Detail Besi: 1 tombol JUAL order beli', detailSellButtons(doc).length === 1, `n=${detailSellButtons(doc).length}`);
    check('(3c) Detail Besi: "butuh 20/20"', detailText(doc).includes('butuh 20/20'));

    // --- (4) Detail komoditas tanpa order beli.
    check('(4a) Klik baris papan ' + emptyCom, clickBoardRow(doc, emptyCom));
    await sleep(500);
    check('(4b) Detail ' + emptyCom + ': "Belum ada order beli untuk komoditas ini."',
      detailText(doc).includes('Belum ada order beli untuk komoditas ini.'));

    // --- (5) JUAL dari detail Kayu (qty default 10).
    check('(5a) Klik lagi baris papan Kayu', clickBoardRow(doc, 'Kayu'));
    await sleep(500);
    const btns = detailSellButtons(doc);
    check('(5b) Detail Kayu: 2 tombol JUAL sebelum jual', btns.length === 2, `n=${btns.length}`);
    // Urutan order beli di API: harga DESC — tombol pertama adalah T2
    // (0,03), bukan T1. Jual ke order T1 (id oKayuT1.id) karena penjual
    // hanya punya stok Kayu T1 (20 unit, T2 = 0).
    const btnT1 = doc.querySelector(`#offer-detail [data-sell-order-detail="${oKayuT1.id}"]`);
    check('(5b2) Tombol JUAL order Kayu T1 ditemukan', !!btnT1, `orderId=${oKayuT1.id}`);
    const orderId = oKayuT1.id;
    const qtyInput = doc.querySelector('#qod-' + orderId);
    check('(5c) Input qty detail qod-' + orderId + ' default 10', qtyInput && Number(qtyInput.value) === 10, `value=${qtyInput?.value}`);
    btnT1.click();
    await sleep(1500);
    const mLocal2 = await (await jarSeller(BASE + '/api/market?scope=local')).json();
    const filledOrder = (mLocal2.buyOrders || []).find((o) => o.id === orderId);
    check('(5d) API: order Kayu T1 terisi 10 (qty_filled = 10)', filledOrder?.qty_filled === 10, `qty_filled=${filledOrder?.qty_filled}`);
    const db2 = new DatabaseSync(DB_PATH);
    db2.exec('PRAGMA busy_timeout = 30000;');
    const invKayu = db2.prepare('SELECT qty FROM inventory WHERE citizen_id = ? AND commodity_id = ? AND tier = 1').get(sellerId, kayuId)?.qty;
    db2.close();
    check('(5e) DB: inventaris penjual Kayu T1 20 -> 10', invKayu === 10, `qty=${invKayu}`);
    check('(5f) Klik lagi baris papan Kayu', clickBoardRow(doc, 'Kayu'));
    await sleep(500);
    check('(5g) Detail Kayu sesudah jual: "butuh 90/100"', detailText(doc).includes('butuh 90/100'));

    // --- (6) Detail Kayu (global).
    await openMarket(dom, '#/global');
    check('(6a) Klik baris papan Kayu (global)', clickBoardRow(doc, 'Kayu'));
    await sleep(500);
    check('(6b) Detail Kayu global: 1 tombol JUAL order beli', detailSellButtons(doc).length === 1, `n=${detailSellButtons(doc).length}`);
    check('(6c) Detail Kayu global: harga "1,5 emas"', detailText(doc).includes('1,5') && detailText(doc).includes('emas'));

    // --- (8) Baris Fungsi di panel detail (v8.1.62, Lane 3).
    const offerUseTxt = () => doc.querySelector('#offer-detail #offer-use')?.textContent || '';
    await openMarket(dom, '#/market');
    check('(8a) Klik baris papan Kayu (lokal, lagi)', clickBoardRow(doc, 'Kayu'));
    await sleep(500);
    check('(8b) Detail Kayu: baris Fungsi tampil (Bengkel Lapangan)', offerUseTxt().includes('Fungsi:') && offerUseTxt().includes('Bengkel Lapangan'), offerUseTxt());
    check('(8c) Klik baris papan Besi Mentah', clickBoardRow(doc, 'Besi Mentah'));
    await sleep(500);
    check('(8d) Detail Besi Mentah: baris Fungsi tampil (Gudang Industri)', offerUseTxt().includes('Fungsi:') && offerUseTxt().includes('Gudang Industri'), offerUseTxt());
    check('(8e) Klik baris papan Tembaga Mentah (tanpa penawaran)', clickBoardRow(doc, 'Tembaga Mentah'));
    await sleep(500);
    check('(8f) Detail Tembaga Mentah: baris Fungsi tampil (Elektronik) + "Belum ada penawaran"', offerUseTxt().includes('Fungsi:') && offerUseTxt().includes('Elektronik') && detailText(doc).includes('Belum ada penawaran untuk komoditas ini.'), offerUseTxt());
    check('(8g) Klik baris papan Makanan', clickBoardRow(doc, 'Makanan'));
    await sleep(500);
    check('(8h) Detail Makanan: TANPA baris Fungsi (tidak ada di peta INV_ITEM_USE)', !doc.querySelector('#offer-detail #offer-use'), offerUseTxt() || 'tidak ada');
    await openMarket(dom, '#/global');
    check('(8i) Klik baris papan Kayu (global)', clickBoardRow(doc, 'Kayu'));
    await sleep(500);
    check('(8j) Detail Kayu global: baris Fungsi tampil', offerUseTxt().includes('Fungsi:') && offerUseTxt().includes('Bengkel Lapangan'), offerUseTxt());

    // --- (7) Panduan ekonomi-06 menyebut tombol JUAL dari detail (build segar).
    const guideMin = await (await fetch(BASE + '/js/guide-data.min.js')).text();
    check('(7) Panduan: ekonomi-06 menyebut tombol JUAL langsung dari detail',
      guideMin.includes('tombol JUAL langsung dari detailnya'), 'guide-data.min.js');
  } finally {
    if (dom) dom.window.close();
    stop();
  }
  console.log(`\n[market-buy-orders-detail-dom] ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
