// Parlementer — tes DOM entri panduan Batu Bara v8.1.92 (Lane 2, Ekonomi &
// Database; DP #134, pertanyaan pemain Vincent cs-5 "Batu bara fungsinya
// apa" — sudah dijawab CS, kini dijelaskan di Buku Panduan).
// Membuktikan (di jsdom + server sungguhan):
//   (1) /api/world melaporkan versi 8.1.98;
//   (2) guide-data.js memuat ekonomi-29 'Batu Bara: dari mana & untuk apa'
//       — isi cocok dengan kode: harga acuan 1,22 USD; Tambang T1 20×/hari
//       (T2 10×, T3 7×, T4 5×, T5 4×); 3 lowongan ADMIN pembayar Batu Bara
//       (Penjaga Malam Pasar 39×, Pekerja Tambang Batu Bara 40×, Penjaga
//       Pelabuhan Kupang 36× per shift); konstruksi 10× per tingkat +
//       naik tingkat 10× T1 + 50 emas; Gudang Industri 20× Batu Bara +
//       30× Besi = +10% produksi; BUKAN bahan bakar/makanan/minuman —
//       total 278 entri, ID unik;
//   (3) guide-data.min.js hasil build juga memuat ekonomi-29;
//   (4) ekonomi-29 ter-render di #/book (278 entri + penghitung
//       '278 panduan') dan bisa ditemukan lewat pencarian.
//   (5) DP #133 (Minuman Energi / Kaleng T5) SUDAH tercakup panduan lama:
//       perusahaan-14 menjelaskan Pabrik bikin Minuman Energi (2× Gandum
//       T1 … 10× T5, 10 kaleng/hari, +1 energi tiap tier) + kerja-13
//       menjelaskan beli/minum — tanpa entri baru.
// Jalankan: node test/batu-bara-dom.js  (atau:
// npm run test:batu-bara-dom)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3584);
const DB_PATH = testDbPath('/tmp/parlementer-batu-bara-dom.db');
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
async function api(jar, path, body) {
  const res = await jar(path, body === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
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
      window.URL.createObjectURL = () => 'blob:stub';
      window.URL.revokeObjectURL = () => {};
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

const visibleEntries = (doc) => [...doc.querySelectorAll('#guide-list .guide-entry')]
  .filter((el) => el.style.display !== 'none');

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[batu-bara-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'batu-bara-dom-test-secret' },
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

    // (2) Data mentah: ekonomi-29 + total 278 + ID unik.
    const gText = await (await fetch(BASE + '/js/guide-data.js')).text();
    const ids = (gText.match(/\{ id: '([^']+)', cat: '/g) || []).map((m) => m.match(/'([^']+)'/)[1]);
    check('guide-data.js: total 278 entri', ids.length === EXPECTED_ENTRIES, `total=${ids.length}`);
    check('guide-data.js: ID entri unik (278 unik)', new Set(ids).size === EXPECTED_ENTRIES, `unik=${new Set(ids).size}`);
    check("guide-data.js: ekonomi-29 'Batu Bara: dari mana & untuk apa' ada",
      gText.includes("id: 'ekonomi-29'") && gText.includes('Batu Bara: dari mana & untuk apa'), 'ekonomi-29');
    const e29 = (gText.match(/\{ id: 'ekonomi-29'[^}]*\}/) || [''])[0];
    check('ekonomi-29: harga acuan 1,22 USD + Tambang T1 20×/hari (T2 10×, T3 7×, T4 5×, T5 4×)',
      e29.includes('1,22 USD') && e29.includes('Tambang T1 menghasilkan 20× per hari') && e29.includes('T2 10×, T3 7×, T4 5×, T5 4×'), 'sumber');
    check('ekonomi-29: 3 lowongan ADMIN pembayar Batu Bara (39×/40×/36× per shift)',
      e29.includes('Penjaga Malam Pasar') && e29.includes('39×/shift') && e29.includes('Pekerja Tambang Batu Bara') && e29.includes('40×/shift') && e29.includes('Penjaga Pelabuhan Kupang') && e29.includes('36×/shift'), 'lowongan');
    check('ekonomi-29: konstruksi 10× per tingkat + naik tingkat 10× T1 + 50 emas',
      e29.includes('10× Batu Bara per tingkat') && e29.includes('T1 = 10×') && e29.includes('T5 = 50×') && e29.includes('10× Batu Bara T1 + 50 emas'), 'konstruksi');
    check('ekonomi-29: Gudang Industri 20× Batu Bara + 30× Besi = +10% produksi',
      e29.includes('Gudang Industri') && e29.includes('20× Batu Bara + 30× Besi Mentah') && e29.includes('+10%'), 'gudang');
    check('ekonomi-29: BUKAN bahan bakar/makanan/minuman + route #/companies',
      e29.includes('BUKAN bahan bakar kendaraan') && e29.includes('Bensin/Pertamax/Avtur') && e29.includes("route: '#/companies'"), 'bukan-bahan-bakar');

    // (2b) Isi panduan cocok dengan kode sumber.
    const gameJs = fs.readFileSync(ROOT + 'src/game.js', 'utf8');
    check("src/game.js: COMPANY_BUILD_MATERIALS memuat 'Batu Bara' + 10 per tingkat",
      gameJs.includes("'Batu Bara', 'Bahan Bangunan', 'Elektronik'") && gameJs.includes('COMPANY_BUILD_MATERIAL_PER_LEVEL = 10'), 'konstruksi di kode');
    check('src/game.js: Gudang Industri 30× Besi + 20× Batu Bara',
      gameJs.includes("name: 'Gudang Industri'") && gameJs.includes("{ name: 'Besi Mentah', qty: 30 }, { name: 'Batu Bara', qty: 20 }"), 'gudang di kode');
    check('src/game.js: Tambang hasil 20 ÷ tingkat (T1 20, T5 4)',
      gameJs.includes('DAILY_PRODUCTION = { resource: 20'), 'tambang di kode');
    const dbJs = fs.readFileSync(ROOT + 'src/db.js', 'utf8');
    check("src/db.js: COMMODITIES Batu Bara usd 1.22 + ADMIN_JOBS 39×/40×/36×",
      dbJs.includes("{ name: 'Batu Bara', category: 'Bahan Mentah', usd: 1.22") && dbJs.includes("resource: 'Batu Bara', qty: 39") && dbJs.includes("resource: 'Batu Bara', qty: 40") && dbJs.includes("resource: 'Batu Bara', qty: 36"), 'harga + lowongan di kode');

    // (2c) DP #133 sudah tercakup panduan lama — tanpa entri baru.
    check("perusahaan-14 sudah menjelaskan Pabrik bikin Minuman Energi (2× Gandum T1 … 10× T5, 10 kaleng/hari, +1 energi)",
      gText.includes("id: 'perusahaan-14'") && gText.includes('2× Gandum Mentah per kaleng di T1') && gText.includes('10× di T5') && gText.includes('10 kaleng per hari') && gText.includes('+1 energi saat diminum'), 'DP #133 tercakup');
    check("kerja-13 sudah menjelaskan beli/minum Minuman Energi (0,10 emas, +1 energi, jeda 2 menit)",
      gText.includes("id: 'kerja-13'") && gText.includes('0,10 emas per kaleng') && gText.includes('+1 energi'), 'DP #133 tercakup (2)');

    // (3) Hasil build: min.js juga memuat ekonomi-29.
    const gMin = await (await fetch(BASE + '/js/guide-data.min.js')).text();
    check('guide-data.min.js: memuat ekonomi-29', gMin.includes('ekonomi-29') && gMin.includes('Batu Bara: dari mana'), 'min.js');

    // (4) DOM: ekonomi-29 ter-render di #/book + bisa dicari.
    const jar = makeJar();
    const r = await api(jar, '/api/auth/register', { email: 'batubara@test.local', password: 'rahasia123', username: 'batu_bara' });
    check('Daftar pemain batu_bara (API)', r.status === 200 && r.data.ok);
    dom = await bootDom(BASE + '/#/book', jar);
    const { window } = dom;
    const doc = window.document;
    dom.window.location.hash = '#/book';
    dom.window.route();
    await sleep(1300);
    const entries = [...doc.querySelectorAll('#guide-list .guide-entry')];
    check(`#/book: ${EXPECTED_ENTRIES} entri ter-render`, entries.length === EXPECTED_ENTRIES, `entries=${entries.length}`);
    const bookTxt = doc.body.textContent || '';
    check('#/book menampilkan judul ekonomi-29', bookTxt.includes('Batu Bara: dari mana & untuk apa'), 'ekonomi-29');
    check("#/book penghitung menampilkan '278 panduan'", bookTxt.includes('278 panduan'), 'penghitung');
    const search = doc.querySelector('#guide-search');
    const fireInput = () => search.dispatchEvent(new window.Event('input', { bubbles: true }));
    search.value = 'Batu Bara: dari mana';
    fireInput();
    await sleep(100);
    let vis = visibleEntries(doc);
    check('Cari "Batu Bara: dari mana": ekonomi-29 tampil sendiri', vis.length === 1 && vis[0].textContent.includes('Batu Bara: dari mana & untuk apa'), `visible=${vis.length}`);
    search.value = '';
    fireInput();
    await sleep(100);
    check('Bersihkan pencarian: semua entri kembali', visibleEntries(doc).length === EXPECTED_ENTRIES, `visible=${visibleEntries(doc).length}`);
  } finally {
    if (dom) { dom.window.close(); dom = null; }
    stop();
  }
  console.log(`\n[batu-bara-dom] ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
