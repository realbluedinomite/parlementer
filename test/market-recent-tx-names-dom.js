// Parlementer — tes DOM nama pembeli & penjual di transaksi terakhir (v8.1.95, Lane 6).
// Membuktikan (server sungguhan + jsdom): TRANSAKSI TERAKHIR di pasar dan
// RIWAYAT DAGANG (#/contracts) kini menampilkan siapa berdagang dengan
// siapa — bukan cuma barang + total:
//   (1) API /api/market?scope=local mengembalikan buyer + seller di recentTx;
//   (2) panel TRANSAKSI TERAKHIR pasar lokal menampilkan "pembeli → penjual";
//   (3) RIWAYAT DAGANG menampilkan nama di transaksi lokal DAN global;
//   (4) baris transaksi tetap menampilkan komoditas, tier, jumlah, total.
// Jalankan: node test/market-recent-tx-names-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3581);
const DB_PATH = testDbPath('/tmp/parlementer-market-recent-tx-names-dom.db');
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

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[market-recent-tx-names-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'market-recent-tx-names-dom-test-secret' },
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
    if (!up) { console.log('[market-recent-tx-names-dom] server tidak menyala'); process.exitCode = 1; return; }
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.1.98', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // Dua warga: penjual + pembeli (dua jar terpisah).
    const jarSeller = makeJar();
    const jarBuyer = makeJar();
    let r = await api(jarSeller, '/api/auth/register', { email: 'penjualtx@test.local', password: 'rahasia123', username: 'penjual_tx' });
    check('daftar penjual berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarBuyer, '/api/auth/register', { email: 'pembelitx@test.local', password: 'rahasia123', username: 'pembeli_tx' });
    check('daftar pembeli berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
    const seller = (await api(jarSeller, '/api/me', undefined, 'GET')).data.citizen;
    const buyer = (await api(jarBuyer, '/api/me', undefined, 'GET')).data.citizen;
    check('penjual + pembeli punya citizen id', !!seller?.id && !!buyer?.id, `penjual=${seller?.id} pembeli=${buyer?.id}`);

    // Seed transaksi langsung di DB (pola e2e): 1 lokal + 1 global.
    const now = Date.now();
    const db = new DatabaseSync(DB_PATH);
    const gandumId = db.prepare("SELECT id FROM commodities WHERE name = 'Gandum Mentah'").get().id;
    const besiId = db.prepare("SELECT id FROM commodities WHERE name = 'Besi Mentah'").get().id;
    const insTx = db.prepare('INSERT INTO market_tx (buyer_id, seller_id, scope, commodity_id, tier, qty, price_each, total, created_at) VALUES (?,?,?,?,?,?,?,?,?)');
    insTx.run(buyer.id, seller.id, 'local', gandumId, 1, 10, 9, 90, now);
    insTx.run(seller.id, buyer.id, 'global', besiId, 2, 5, 12, 60, now - 60000);
    db.close();

    // (1) API mengembalikan buyer + seller di recentTx.
    const mLocal = (await api(jarSeller, '/api/market?scope=local', undefined, 'GET')).data;
    const txLocal = (mLocal.recentTx || []).find((t) => t.commodity_id === gandumId);
    check('API pasar lokal: recentTx membawa buyer + seller', txLocal?.buyer === 'pembeli_tx' && txLocal?.seller === 'penjual_tx', `buyer=${txLocal?.buyer} seller=${txLocal?.seller}`);
    check('API pasar lokal: baris tx tetap membawa komoditas + tier + jumlah + total', txLocal?.tier === 1 && txLocal?.qty === 10 && Number(txLocal?.total) === 90, `tier=${txLocal?.tier} qty=${txLocal?.qty} total=${txLocal?.total}`);
    const mGlobal = (await api(jarSeller, '/api/market?scope=global', undefined, 'GET')).data;
    const txGlobal = (mGlobal.recentTx || []).find((t) => t.commodity_id === besiId);
    check('API pasar global: recentTx membawa buyer + seller (arah berbalik)', txGlobal?.buyer === 'penjual_tx' && txGlobal?.seller === 'pembeli_tx', `buyer=${txGlobal?.buyer} seller=${txGlobal?.seller}`);

    // (2) DOM pasar lokal: panel TRANSAKSI TERAKHIR menampilkan nama.
    dom = await bootDom(BASE + '/', jarSeller);
    const { window } = dom;
    const { document } = window;
    check('aplikasi tampil setelah boot (login lewat cookie)', document.querySelector('#app').hidden === false);
    window.location.hash = '#/market';
    window.route();
    await sleep(900);
    const txPanel = [...document.querySelectorAll('.panel')].find((p) => p.querySelector('h3')?.textContent.includes('TRANSAKSI TERAKHIR'));
    const txText = txPanel?.textContent || '';
    check('panel TRANSAKSI TERAKHIR tampil', !!txPanel, txText.slice(0, 80));
    check('TRANSAKSI TERAKHIR: menampilkan "pembeli_tx → penjual_tx"', txText.includes('pembeli_tx → penjual_tx'), txText.slice(0, 200));
    check('TRANSAKSI TERAKHIR: baris Gandum T1 ×10 tetap tampil', /Gandum Mentah T1\s*×10/.test(txText), txText.slice(0, 200));

    // (3) DOM riwayat dagang: nama di transaksi lokal DAN global.
    window.location.hash = '#/contracts';
    window.route();
    await sleep(900);
    const bodyText = document.body.textContent || '';
    check('RIWAYAT DAGANG: menampilkan "pembeli_tx → penjual_tx" (lokal)', bodyText.includes('pembeli_tx → penjual_tx'), bodyText.slice(0, 200));
    check('RIWAYAT DAGANG: menampilkan "penjual_tx → pembeli_tx" (global)', bodyText.includes('penjual_tx → pembeli_tx'), bodyText.slice(0, 200));
    check('RIWAYAT DAGANG: chip Lokal + Global tampil', bodyText.includes('Lokal') && bodyText.includes('Global'), bodyText.slice(0, 200));
  } finally {
    stop();
    if (dom) dom.window.close();
  }

  console.log(`[market-recent-tx-names-dom] ${passed} lolos, ${failed} gagal`);
  if (failed) process.exitCode = 1;
}

main();
