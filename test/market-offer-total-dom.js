// Parlementer — tes DOM total harga di kartu penawaran pasar (v8.1.81, Lane 3).
// Cerminan v8.1.68 di PENAWARANKU (total = harga/unit × jumlah) dan v8.1.69
// di PENAWARANKU valas: tiap kartu penawaran di detail papan pasar kini
// menampilkan "Total:" = harga yang dibayar pembeli untuk SELURUH isi
// penawaran (unit × jumlah), supaya harga satuan tidak dikira total:
//   (1) /api/world melaporkan versi 8.1.98;
//   (2) Pasar global: kartu Gandum T1 (harga 10 emas, ×25) menampilkan
//       "Total: 255 emas" — unit sudah termasuk pajak impor 2%
//       (10 × 1,02 × 25 = 255), sementara harga besar tetap harga SATUAN
//       (10,2 g) dan baris detail tetap "10 emas/unit";
//   (3) Pasar lokal: kartu Gandum T1 (harga 20000, ×3) menampilkan
//       "Total:" yang nilainya 3× harga satuan (kurs daerah acak, jadi
//       bandingkan rasio, bukan angka mentah — pola fx-my-offers-total);
//   (4) sumber app.js memuat ekspresi total + aset min yang disajikan
//       server sudah segar (app.min.js memuat "Total:").
// Jalankan: node test/market-offer-total-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3597);
const DB_PATH = testDbPath('/tmp/parlementer-market-offer-total-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.1.98';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

// Angka format id-ID ("1.098.000" / "10,2") → Number.
const numId = (s) => Number((s.match(/[\d.,]+/)?.[0] || '0').replace(/\./g, '').replace(',', '.'));

// Cookie jar: node fetch tidak menyimpan cookie sendiri.
let cookie = '';
async function jarFetch(url, opts = {}) {
  const full = typeof url === 'string' && url.startsWith('/') ? BASE + url : url;
  const res = await fetch(full, {
    ...opts,
    headers: { ...(opts.headers || {}), ...(cookie ? { Cookie: cookie } : {}) },
  });
  const sc = res.headers.get('set-cookie');
  if (sc) cookie = sc.split(';')[0];
  return res;
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[market-offer-total-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'market-offer-total-dom-test-secret' },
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
    if (!up) { console.log('[market-offer-total-dom] server tidak menyala'); process.exitCode = 1; return; }

    const world = await (await fetch(BASE + '/api/world')).json();
    check(`API /api/world: versi ${EXPECTED_VERSION}`, world.version === EXPECTED_VERSION, `version=${world.version}`);

    const reg = await jarFetch(BASE + '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'offertotal@test.local', password: 'rahasia123', username: 'offer_total' }),
    });
    check('daftar warga tes berhasil', reg.status === 200 && !!cookie, `status=${reg.status}`);
    const me = await (await jarFetch(BASE + '/api/me')).json();
    const citizenId = me.citizen.id;
    check('warga tes punya citizen id', !!citizenId, `citizen=${citizenId}`);

    // Seed: 1 penawaran global (10 emas × 25) + 1 penawaran lokal
    // (20000 × 3) untuk Gandum Mentah T1.
    const db = new DatabaseSync(DB_PATH);
    const gandumId = db.prepare("SELECT id FROM commodities WHERE name = 'Gandum Mentah'").get().id;
    const now = Date.now();
    const insOffer = db.prepare('INSERT INTO market_offers (seller_id, scope, commodity_id, tier, qty, price, created_at) VALUES (?,?,?,?,?,?,?)');
    insOffer.run(citizenId, 'global', gandumId, 1, 25, 10, now);
    insOffer.run(citizenId, 'local', gandumId, 1, 3, 20000, now + 1);
    db.close();
    check('2 penawaran Gandum T1 di-seed (global 10×25, lokal 20000×3)', true);

    // --- Sumber + aset min segar ---
    const js = fs.readFileSync(new URL('../public/js/app.js', import.meta.url), 'utf8');
    check('sumber: kartu penawaran memuat Total unit × jumlah', js.includes('Total: ${money(unit * o.qty)}'));
    const jsMin = await (await fetch(BASE + '/js/app.min.js')).text();
    check('aset sajian: app.min.js memuat Total: (build segar)', jsMin.includes('Total:'));

    // --- Render sungguhan di jsdom ---
    const html = await (await fetch(BASE + '/')).text();
    const htmlNoFonts = html.replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/g, '')
      .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>/g, '');
    dom = new JSDOM(htmlNoFonts, {
      url: BASE + '/',
 // agar fetch relatif & script/style lokal dimuat dari server
      resources: 'usable',
      runScripts: 'dangerously',
      pretendToBeVisual: true,
      beforeParse(window) { window.fetch = jarFetch; },
    });
    const { window } = dom;
    const { document } = window;
    await new Promise((resolve) => {
      if (document.readyState === 'complete') resolve();
      else window.addEventListener('load', resolve);
      setTimeout(resolve, 5000);
    });
    await sleep(800);
    check('aplikasi tampil setelah boot (login lewat cookie)', document.querySelector('#app').hidden === false);

    // Klik baris papan → kartu penawaran (dipakai di kedua scope).
    async function openCards(hash) {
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

    // --- (2) Pasar global: total termasuk pajak impor ---
    const cardsG = await openCards('#/global');
    check('pasar global: 1 kartu Gandum tampil', cardsG.length === 1, `kartu=${cardsG.length}`);
    const detailG = cardsG[0]?.querySelector('.offer-price .detail')?.textContent || '';
    const bigG = cardsG[0]?.querySelector('.offer-price .big')?.textContent || '';
    check('global: harga besar tetap harga SATUAN (10,2 g)', bigG.includes('10,2'), `big="${bigG.trim()}"`);
    check('global: detail tetap "10 emas/unit"', detailG.includes('10 emas/unit'), `detail="${detailG.trim()}"`);
    check('global: Total = 255 emas (10 × 1,02 × 25)', detailG.includes('Total: 255 emas'), `detail="${detailG.trim()}"`);

    // --- (3) Pasar lokal: total = 3× harga satuan ---
    const cardsL = await openCards('#/market');
    check('pasar lokal: 1 kartu Gandum tampil', cardsL.length === 1, `kartu=${cardsL.length}`);
    const detailL = cardsL[0]?.querySelector('.offer-price .detail')?.textContent || '';
    const mUnit = detailL.match(/([\d.,]+)[^\d]*\/unit/);
    const mTotal = detailL.match(/Total:\s*([\d.,]+)/);
    check('lokal: kartu menampilkan "Total:"', !!mTotal, `detail="${detailL.trim()}"`);
    const ratio = mUnit && mTotal ? numId(mTotal[1]) / numId(mUnit[1]) : NaN;
    check('lokal: Total = 3× harga satuan (qty 3)', Math.abs(ratio - 3) < 0.02, `rasio=${ratio}`);
  } finally {
    stop();
    if (dom) dom.window.close();
  }

  console.log(`[market-offer-total-dom] ${passed} lolos, ${failed} gagal`);
  if (failed) process.exitCode = 1;
}

main();
