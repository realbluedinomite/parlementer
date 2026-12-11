// Parlementer — tes DOM dirikan perusahaan di negara lain (DP #126).
// Membuktikan (di jsdom + server sungguhan):
//   (1) DP #126 (Vincent, cs-5): "PERJELAS DI BUKU PANDUAN: BANGUN PABRIK
//       DI NEGARA LAIN TANPA JADI WARGA" — sebelumnya Buku Panduan hanya
//       bilang "Dirikan dari halaman Perusahaan" tanpa menjelaskan bahwa
//       yang menentukan adalah WILAYAH tempat pemain berada, bukan
//       kewarganegaraan. Kini panduan perusahaan-01 menjelaskan: bepergian
//       dulu ke wilayah tujuan dengan Tiket (2–30 menit), lalu dirikan
//       dari halaman Perusahaan di wilayah itu;
//   (2) halaman Perusahaan menampilkan catatan yang sama di panel
//       DIRIKAN PERUSAHAAN (#found-abroad-note) — pemain melihatnya tepat
//       saat mau mendirikan, bukan hanya di Buku Panduan;
//   (3) regresi: total panduan tetap 278 entri (klarifikasi menempel di
//       entri lama perusahaan-01, bukan entri baru), dan kartu jenis
//       perusahaan tetap menampilkan "Di wilayahmu saat ini";
//   (4) VERSI: /api/world melaporkan 8.1.92.
// Jalankan: TEST_LANE=8 node test/company-founding-abroad-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3498);
const DB_PATH = testDbPath('/tmp/parlementer-company-founding-abroad-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.1.98';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

// Cookie jar per pemain (node fetch tidak menyimpan cookie sendiri).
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
    beforeParse(window) { window.fetch = jarFetchFn; },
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

  console.log('[company-founding-abroad-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'founding-abroad-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  let domBook = null;
  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/api/world'); up = r.ok; } catch { await sleep(250); }
    }
    check('server menyala dan /api/world merespons', up);
    if (!up) return;

    // (4) Versi dulu (tanpa login).
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.1.98', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // (1) Statis: panduan perusahaan-01 memuat klarifikasi DP #126.
    const guideJs = fs.readFileSync(new URL('../public/js/guide-data.js', import.meta.url), 'utf8');
    const entry = guideJs.match(/\{ id: 'perusahaan-01'[^}]*body: '([^']*)'/);
    check('Panduan: entri perusahaan-01 ada', !!entry);
    const body = entry ? entry[1] : '';
    check('Panduan perusahaan-01: menyebut kewarganegaraan tidak menentukan',
      body.includes('kewarganegaraan tidak menentukan'), body.slice(0, 120));
    check('Panduan perusahaan-01: menyebut bepergian dengan Tiket',
      body.includes('Tiket'), body.slice(0, 200));
    check('Panduan perusahaan-01: menyebut wilayah tempat berada',
      body.includes('wilayah tempatmu berada'), body.slice(0, 200));
    check('Panduan perusahaan-01: biaya lama tetap disebut (Pabrik 100 emas)',
      body.includes('Pabrik: 100 emas'));
    // Hanya entri panduan yang punya `cat:` (kategori di atas tidak punya).
    const guideIds = [...guideJs.matchAll(/id: '([a-z0-9-]+)', cat:/g)].map((m) => m[1]);
    check('Panduan: total tetap 278 entri (klarifikasi menempel di entri lama)',
      guideIds.length === 278, `total=${guideIds.length}`);
    const guideMin = fs.readFileSync(new URL('../public/js/guide-data.min.js', import.meta.url), 'utf8');
    check('Panduan minified: klarifikasi ikut ter-build ke guide-data.min.js',
      guideMin.includes('kewarganegaraan tidak menentukan'));

    // (2) Statis: catatan ada di sumber app.js + hasil build.
    const appJs = fs.readFileSync(new URL('../public/js/app.js', import.meta.url), 'utf8');
    check('app.js: catatan #found-abroad-note ada di panel DIRIKAN PERUSAHAAN',
      appJs.includes('id="found-abroad-note"') && appJs.includes('Bepergian dulu dengan Tiket'));
    const appMin = fs.readFileSync(new URL('../public/js/app.min.js', import.meta.url), 'utf8');
    check('app.min.js: catatan ikut ter-build',
      appMin.includes('found-abroad-note'));

    // --- DOM: boot di halaman Perusahaan ---
    const jar = makeJar();
    const r = await api(jar, '/api/auth/register', { email: 'domFoundAbroad@test.local', password: 'rahasia123', username: 'warga_found_abroad' });
    check('Daftar warga_found_abroad (API)', r.status === 200 && r.data.ok);
    dom = await bootDom(BASE + '/#/companies', jar);
    const { document } = dom.window;

    const note = document.querySelector('#found-abroad-note');
    check('DOM #/companies: catatan #found-abroad-note tampil', !!note);
    const noteTxt = note ? note.textContent : '';
    check('DOM: catatan menyebut kewarganegaraan tidak menentukan',
      noteTxt.includes('kewarganegaraan tidak menentukan'), noteTxt.slice(0, 100));
    check('DOM: catatan menyebut bepergian dengan Tiket',
      noteTxt.includes('Tiket'), noteTxt.slice(0, 120));
    check('DOM: catatan berada di panel DIRIKAN PERUSAHAAN',
      !!note?.closest('.panel')?.querySelector('h3')?.textContent.includes('DIRIKAN PERUSAHAAN'));
    // (3) Regresi: kartu jenis perusahaan tetap menampilkan wilayah saat ini.
    const cards = [...document.querySelectorAll('#page .panel .grid2 .card')];
    check('DOM: kartu jenis perusahaan tetap tampil (4 jenis)',
      cards.length === 4, `kartu=${cards.length}`);
    check('DOM: kartu tetap menampilkan "Di wilayahmu saat ini"',
      cards.some((c) => c.textContent.includes('Di wilayahmu saat ini')));

    // (1) DOM Buku Panduan: entri perusahaan-01 termuat dengan klarifikasi.
    domBook = await bootDom(BASE + '/#/book', jar);
    const bookWin = domBook.window;
    const guideLen = bookWin.eval('typeof GUIDE_DATA') === 'object' ? bookWin.eval('GUIDE_DATA.length') : -1;
    check('DOM #/book: GUIDE_DATA termuat (278 entri)', guideLen === 278, `len=${guideLen}`);
    const entryDom = bookWin.eval(`(typeof GUIDE_DATA === 'object' ? GUIDE_DATA.find(g => g.id === 'perusahaan-01') : null)`);
    check('DOM #/book: entri perusahaan-01 termuat',
      !!entryDom && typeof entryDom.body === 'string');
    check('DOM #/book: isi perusahaan-01 memuat klarifikasi Tiket',
      !!entryDom && entryDom.body.includes('Tiket') && entryDom.body.includes('kewarganegaraan tidak menentukan'));
  } finally {
    if (dom) dom.window.close();
    if (domBook) domBook.window.close();
    stop();
  }
  console.log(`\n[company-founding-abroad-dom] ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
