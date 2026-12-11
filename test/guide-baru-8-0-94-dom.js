// Parlementer — tes DOM 3 entri panduan baru v8.1.92 (Lane 7, Konten).
// Membuktikan (di jsdom + server sungguhan):
//   (1) /api/world melaporkan versi 8.1.98;
//   (2) guide-data.js memuat pendidikan-11 (Ekonomi: gaji shift +3% per
//       level), pers-11 (Topik artikel: 6 pilihan), hukum-11 (Melaporkan
//       pesan chat) — masing-masing dengan isi yang cocok dengan kode
//       (gaji kotor = dasar × (1 + 0,03 × Ekonomi), pajak dipotong sesudah
//       bonus; 6 topik Perang/Ekonomi/Politik/Diplomasi/Panduan/Pengumuman,
//       tak dikenal jadi "Pengumuman"; 4 alasan lapor, skor kredit penulis
//       −10 bila terbukti, 0 = banned + bisa banding) — total 278 entri,
//       ID unik;
//   (3) guide-data.min.js hasil build juga memuat ketiganya (build jalan);
//   (4) ketiganya ter-render di #/book dan bisa ditemukan lewat pencarian.
// Jalankan: node test/guide-baru-8-0-94-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3562);
const DB_PATH = testDbPath('/tmp/parlementer-guide-baru-94-dom.db');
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

  console.log('[guide-baru-8-0-94-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'guide-baru-94-dom-test-secret' },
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

    // (2) Data mentah: 3 entri baru + total 278 + ID unik.
    const gText = await (await fetch(BASE + '/js/guide-data.js')).text();
    const ids = (gText.match(/\{ id: '([^']+)', cat: '/g) || []).map((m) => m.match(/'([^']+)'/)[1]);
    check('guide-data.js: total 278 entri', ids.length === EXPECTED_ENTRIES, `total=${ids.length}`);
    check('guide-data.js: ID entri unik (278 unik)', new Set(ids).size === EXPECTED_ENTRIES, `unik=${new Set(ids).size}`);
    check("guide-data.js: pendidikan-11 'Ekonomi: gaji shift +3% per level' ada",
      gText.includes("id: 'pendidikan-11'") && gText.includes('Ekonomi: gaji shift +3% per level'), 'pendidikan-11');
    check('guide-data.js: pendidikan-11 menyebut 0,03 × Ekonomi + Ekonomi 10 = +30% + pajak sesudah bonus',
      gText.includes('0,03') && gText.includes('Ekonomi 10') && gText.includes('+30%') && gText.includes('Pajak penghasilan dipotong dari gaji kotor sesudah bonus'), 'isi pendidikan-11');
    check("guide-data.js: pers-11 'Topik artikel: 6 pilihan' ada",
      gText.includes("id: 'pers-11'") && gText.includes('Topik artikel: 6 pilihan'), 'pers-11');
    check('guide-data.js: pers-11 menyebut 6 topik + tak dikenal jadi "Pengumuman"',
      gText.includes('Perang, Ekonomi, Politik, Diplomasi, Panduan, atau Pengumuman') && gText.includes('otomatis jadi "Pengumuman"'), 'isi pers-11');
    check("guide-data.js: hukum-11 'Melaporkan pesan chat' ada",
      gText.includes("id: 'hukum-11'") && gText.includes('Melaporkan pesan chat'), 'hukum-11');
    check('guide-data.js: hukum-11 menyebut 4 alasan + skor −10 + banned + Banding',
      gText.includes('Pelecehan, Ujaran kebencian, Spam, atau Lainnya') && gText.includes('−10') && gText.includes('dibanned') && gText.includes('Banding'), 'isi hukum-11');
    const hukum11 = (gText.match(/\{ id: 'hukum-11'[^}]*\}/) || [''])[0];
    check("guide-data.js: hukum-11 punya route '#/chat'", hukum11.includes("route: '#/chat'"), 'route hukum-11');

    // (2b) Isi panduan cocok dengan kode sumber fitur.
    const gameJs = fs.readFileSync(ROOT + 'src/game.js', 'utf8');
    check('src/game.js: shiftSalary memakai (1 + 0.03 * economyAttr)',
      gameJs.includes('(1 + 0.03 * economyAttr)'), 'gaji Ekonomi di kode');
    check('src/game.js: CREDIT_DEDUCTION_PROVEN_REPORT = 10',
      gameJs.includes('CREDIT_DEDUCTION_PROVEN_REPORT = 10'), 'denda laporan di kode');
    const civicJs = fs.readFileSync(ROOT + 'src/api-civic.js', 'utf8');
    check("src/api-civic.js: daftar 6 topik artikel + default 'Pengumuman'",
      civicJs.includes("['Perang', 'Ekonomi', 'Politik', 'Diplomasi', 'Panduan', 'Pengumuman']"), 'topik di kode');
    check('src/api-civic.js: /api/chat/report + 4 alasan (Pelecehan/Ujaran kebencian/Spam/Lainnya)',
      civicJs.includes("'/api/chat/report'") && civicJs.includes("'Pelecehan', 'Ujaran kebencian', 'Spam', 'Lainnya'"), 'lapor chat di kode');
    const adminJs = fs.readFileSync(ROOT + 'src/api-admin.js', 'utf8');
    check('src/api-admin.js: laporan terbukti + skor 0 = banned + banding',
      adminJs.includes('Skor kredit mencapai 0 karena laporan terbukti') && adminJs.includes('mengajukan banding'), 'banned + banding di kode');

    // (3) Hasil build: min.js juga memuat ketiganya.
    const gMin = await (await fetch(BASE + '/js/guide-data.min.js')).text();
    check('guide-data.min.js: memuat pendidikan-11 + pers-11 + hukum-11',
      gMin.includes('pendidikan-11') && gMin.includes('pers-11') && gMin.includes('hukum-11'), 'min.js');

    // (4) DOM: ketiganya ter-render di #/book + bisa dicari.
    const jar = makeJar();
    const r = await api(jar, '/api/auth/register', { email: 'guidebaru94@test.local', password: 'rahasia123', username: 'guide_baru94' });
    check('Daftar pemain guide_baru94 (API)', r.status === 200 && r.data.ok);
    dom = await bootDom(BASE + '/#/book', jar);
    const { window } = dom;
    const doc = window.document;
    dom.window.location.hash = '#/book';
    dom.window.route();
    await sleep(1300);
    const entries = [...doc.querySelectorAll('#guide-list .guide-entry')];
    check(`#/book: ${EXPECTED_ENTRIES} entri ter-render`, entries.length === EXPECTED_ENTRIES, `entries=${entries.length}`);
    const bookTxt = doc.body.textContent || '';
    check('#/book menampilkan judul pendidikan-11', bookTxt.includes('Ekonomi: gaji shift +3% per level'), 'pendidikan-11');
    check('#/book menampilkan judul pers-11', bookTxt.includes('Topik artikel: 6 pilihan'), 'pers-11');
    check('#/book menampilkan judul hukum-11', bookTxt.includes('Melaporkan pesan chat'), 'hukum-11');
    const search = doc.querySelector('#guide-search');
    const fireInput = () => search.dispatchEvent(new window.Event('input', { bubbles: true }));
    search.value = 'Ekonomi: gaji shift';
    fireInput();
    await sleep(100);
    let vis = visibleEntries(doc);
    check('Cari "Ekonomi: gaji shift": pendidikan-11 tampil', vis.length === 1 && vis[0].textContent.includes('Ekonomi: gaji shift +3% per level'), `visible=${vis.length}`);
    search.value = 'Topik artikel';
    fireInput();
    await sleep(100);
    vis = visibleEntries(doc);
    check('Cari "Topik artikel": pers-11 tampil', vis.length === 1 && vis[0].textContent.includes('Topik artikel: 6 pilihan'), `visible=${vis.length}`);
    search.value = 'Melaporkan pesan';
    fireInput();
    await sleep(100);
    vis = visibleEntries(doc);
    check('Cari "Melaporkan pesan": hukum-11 tampil', vis.length === 1 && vis[0].textContent.includes('Melaporkan pesan chat'), `visible=${vis.length}`);
    search.value = '';
    fireInput();
    await sleep(100);
    check('Bersihkan pencarian: semua entri kembali', visibleEntries(doc).length === EXPECTED_ENTRIES, `visible=${visibleEntries(doc).length}`);
  } finally {
    if (dom) { dom.window.close(); dom = null; }
    stop();
  }
  console.log(`\n[guide-baru-8-0-94-dom] ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
