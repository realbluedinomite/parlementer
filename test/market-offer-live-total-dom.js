// Parlementer — tes DOM total bayar live di kartu penawaran pasar
// (v8.1.93, Lane 3, poles berkelanjutan).
//
// Kartu penawaran selama ini hanya menampilkan "Total:" untuk SELURUH isi
// penawaran — pembeli yang memilih jumlah sebagian (input jumlah, default
// 1) tidak tahu berapa yang akan dibayar sampai menekan BELI. v8.1.93
// menambahkan label "Bayar: ..." di baris aksi kartu yang diperbarui live
// setiap jumlah diubah (event input) maupun saat MAKS ditekan:
//   (1) /api/world melaporkan versi 8.1.98;
//   (2) sumber app.js memuat .buy-total + updBuyTotal + label "Bayar: ";
//   (3) sumber CSS memuat .buy-total;
//   (4) aset min yang disajikan server sudah segar (app.min.js memuat
//       "buy-total", style.min.css memuat ".buy-total");
//   (5) di #/global, kartu Gandum T1 milik pemain lain (12 emas ×5,
//       pajak impor 2%) menampilkan "Bayar: 12,24 emas" untuk jumlah 1 —
//       membuktikan unit sudah termasuk pajak impor;
//   (6) mengubah jumlah jadi 3 memperbarui label jadi "Bayar: 36,72 emas";
//   (7) tombol MAKS mengisi jumlah 5 DAN memperbarui label jadi
//       "Bayar: 61,2 emas";
//   (8) jumlah di luar batas dijepit: 99 → 5 ("Bayar: 61,2 emas"),
//       0/kosong → 1 ("Bayar: 12,24 emas");
//   (9) kartu penawaran SENDIRI tidak menampilkan label Bayar (inputnya
//       dinonaktifkan — tidak ada pembelian di kartu sendiri).
// Jalankan: node test/market-offer-live-total-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3600);
const DB_PATH = testDbPath('/tmp/parlementer-market-offer-live-total-dom.db');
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

async function bootDom(jarFetchFn) {
  const html = await (await fetch(BASE + '/')).text();
  const htmlNoFonts = html.replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/g, '')
    .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>/g, '');
  const dom = new JSDOM(htmlNoFonts, {
    url: BASE + '/', // agar fetch relatif & script/style lokal dimuat dari server
    resources: 'usable',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) { window.fetch = jarFetchFn; },
  });
  const { window } = dom;
  const { document } = window;
  await new Promise((resolve) => {
    if (document.readyState === 'complete') resolve();
    else window.addEventListener('load', resolve);
    setTimeout(resolve, 5000);
  });
  await sleep(800);
  return { dom, window, document };
}

async function openCards(window, document, hash) {
  window.location.hash = hash;
  window.route();
  let rows = [];
  for (let i = 0; i < 40 && rows.length === 0; i++) { await sleep(250); rows = [...document.querySelectorAll('.board-row')]; }
  const row = rows.find((r) => r.textContent.includes('Gandum Mentah'));
  if (!row) return [];
  let cards = [];
  for (let attempt = 0; attempt < 2 && cards.length === 0; attempt++) {
    const r2 = [...document.querySelectorAll('.board-row')].find((r) => r.textContent.includes('Gandum Mentah'));
    if (!r2) break;
    r2.click();
    for (let i = 0; i < 20 && cards.length === 0; i++) {
      await sleep(250);
      cards = [...document.querySelectorAll('#offer-detail .offer-card')];
    }
  }
  return cards;
}

function setQty(window, input, value) {
  input.value = String(value);
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[market-offer-live-total-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'market-offer-live-total-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let domA = null;
  let windowA; let docA;

  try {
    let up = false;
    for (let i = 0; i < 120 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[market-offer-live-total-dom] server tidak menyala'); process.exitCode = 1; return; }

    const world = await (await fetch(BASE + '/api/world')).json();
    check(`API /api/world: versi ${EXPECTED_VERSION}`, world.version === EXPECTED_VERSION, `version=${world.version}`);

    const jarA = makeJar();
    const jarB = makeJar();
    const regA = await jarA('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'offerlivetotal@test.local', password: 'rahasia123', username: 'offer_live_a' }),
    });
    check('daftar warga A (offer_live_a) berhasil', regA.status === 200, `status=${regA.status}`);
    const meA = await (await jarA('/api/me')).json();
    const regB = await jarB('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'offerlivetotalb@test.local', password: 'rahasia123', username: 'offer_live_b' }),
    });
    check('daftar warga B (offer_live_b) berhasil', regB.status === 200, `status=${regB.status}`);
    const meB = await (await jarB('/api/me')).json();
    check('kedua warga punya citizen id berbeda', !!meA.citizen?.id && !!meB.citizen?.id && meA.citizen.id !== meB.citizen.id, `A=${meA.citizen?.id} B=${meB.citizen?.id}`);

    // Seed: Gandum T1 global — A termurah (10 emas ×25), B lebih mahal
    // (12 emas ×5) supaya keduanya tampil dan urutan stabil.
    const db = new DatabaseSync(DB_PATH);
    const gandumId = db.prepare("SELECT id FROM commodities WHERE name = 'Gandum Mentah'").get().id;
    const now = Date.now();
    const insOffer = db.prepare('INSERT INTO market_offers (seller_id, scope, commodity_id, tier, qty, price, created_at) VALUES (?,?,?,?,?,?,?)');
    insOffer.run(meA.citizen.id, 'global', gandumId, 1, 25, 10, now);
    insOffer.run(meB.citizen.id, 'global', gandumId, 1, 5, 12, now + 1);
    db.close();
    check('2 penawaran Gandum T1 global di-seed (A 10×25, B 12×5)', true);

    // --- Sumber + aset min segar ---
    const js = fs.readFileSync(new URL('../public/js/app.js', import.meta.url), 'utf8');
    check('sumber: label Bayar + penanda buy-total + updBuyTotal', js.includes('Bayar: ') && js.includes('buy-total') && js.includes('updBuyTotal'));
    check('sumber: input jumlah membawa data-unit (harga satuan incl. pajak)', js.includes('data-unit="${unit}"'));
    const css = fs.readFileSync(new URL('../public/css/style.css', import.meta.url), 'utf8');
    check('CSS: .buy-total ada', css.includes('.buy-total'));
    const jsMin = await (await fetch(BASE + '/js/app.min.js')).text();
    check('aset sajian: app.min.js memuat buy-total (build segar)', jsMin.includes('buy-total'));
    const cssMin = await (await fetch(BASE + '/css/style.min.css')).text();
    check('aset sajian: style.min.css memuat .buy-total (build segar)', cssMin.includes('.buy-total'));

    // --- DOM sebagai A ---
    ({ dom: domA, window: windowA, document: docA } = await bootDom(jarA));
    check('aplikasi tampil setelah boot sebagai A', docA.querySelector('#app').hidden === false);
    const cardsA = await openCards(windowA, docA, '#/global');
    check('dilihat A: 2 kartu Gandum tampil', cardsA.length === 2, `kartu=${cardsA.length}`);
    const ownA = cardsA.find((c) => c.textContent.includes('offer_live_a'));
    const otherA = cardsA.find((c) => c.textContent.includes('offer_live_b'));
    check('dilihat A: kartu sendiri + kartu orang lain ketemu', !!ownA && !!otherA);
    if (!otherA || !ownA) { console.log('[market-offer-live-total-dom] kartu tidak lengkap, berhenti'); process.exitCode = 1; return; }

    // (5) Label awal kartu orang lain: 12 emas ×1,02 pajak = 12,24/unit.
    const totalEl = otherA.querySelector('.buy-total');
    check('kartu orang lain: label Bayar tampil', !!totalEl, `teks="${totalEl?.textContent}"`);
    check('kartu orang lain: awal "Bayar: 12,24 emas" (unit incl. pajak impor)', totalEl?.textContent.trim() === 'Bayar: 12,24 emas', `teks="${totalEl?.textContent}"`);
    const input = otherA.querySelector('input[type="number"]');
    check('kartu orang lain: input jumlah ditemukan (max 5)', !!input && input.max === '5', `max=${input?.max}`);

    // (6) Ubah jumlah jadi 3 → 12,24 × 3 = 36,72.
    setQty(windowA, input, 3);
    check('jumlah 3: label jadi "Bayar: 36,72 emas"', totalEl.textContent.trim() === 'Bayar: 36,72 emas', `teks="${totalEl.textContent}"`);

    // (7) MAKS → jumlah 5 + label 61,2.
    otherA.querySelector('[data-max]').click();
    check('MAKS: input terisi 5', input.value === '5', `value=${input.value}`);
    check('MAKS: label jadi "Bayar: 61,2 emas"', totalEl.textContent.trim() === 'Bayar: 61,2 emas', `teks="${totalEl.textContent}"`);

    // (8) Jepit batas: 99 → 5; 0/kosong → 1.
    setQty(windowA, input, 99);
    check('jumlah 99 dijepit ke 5: label tetap "Bayar: 61,2 emas"', totalEl.textContent.trim() === 'Bayar: 61,2 emas', `teks="${totalEl.textContent}"`);
    setQty(windowA, input, 0);
    check('jumlah 0 dijepit ke 1: label kembali "Bayar: 12,24 emas"', totalEl.textContent.trim() === 'Bayar: 12,24 emas', `teks="${totalEl.textContent}"`);
    setQty(windowA, input, '');
    check('jumlah kosong dijepit ke 1: label "Bayar: 12,24 emas"', totalEl.textContent.trim() === 'Bayar: 12,24 emas', `teks="${totalEl.textContent}"`);

    // (9) Kartu sendiri: tanpa label Bayar.
    check('kartu sendiri: TANPA label Bayar', !ownA.querySelector('.buy-total'));
    check('kartu sendiri: input jumlah tetap dinonaktifkan', ownA.querySelector('input[type="number"]')?.disabled === true);
  } finally {
    stop();
    if (domA) domA.window.close();
  }

  console.log(`[market-offer-live-total-dom] ${passed} lolos, ${failed} gagal`);
  if (failed) process.exitCode = 1;
}

main();
