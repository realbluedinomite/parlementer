// Parlementer — tes DOM toast berantre (v8.1.01, Lane 13).
// Poles Visual & Motion: toast() sebelumnya MENIMPA pesan yang sedang
// tampil — toast kedua yang datang selagi toast pertama masih tampil
// (3,5 dtk) langsung mengganti teksnya, jadi pesan pertama sering tidak
// sempat dibaca. Kini pesan yang datang selagi toast tampil masuk antrean
// (maks 3, antrean tertua dibuang bila penuh) dan tampil berurutan,
// masing-masing penuh 3,5 dtk + animasi keluar 200ms.
// Membuktikan (di jsdom + server sungguhan):
//   (1) /api/world melaporkan versi 8.1.98;
//   (2) modul toast-queue.js ada (window.ToastQueue + antre maks 3) dan
//       index.html memuat toast-queue.min.js?v=8.1.98;
//   (3) aset min yang disajikan server sudah segar (toast-queue.min.js
//       tersaji 200 + memuat ToastQueue, app.min.js memuat 'ToastQueue' —
//       tanpa npm run build, job build-minified CI merah dan tes ini gagal);
//   (4) toast kedua/ketiga selagi toast pertama tampil TIDAK menimpa teks
//       — teks tetap pesan pertama, panjang antrean 1 lalu 2;
//   (5) sesudah toast pertama keluar, toast kedua tampil (teks berganti,
//       antrean susut), lalu toast ketiga tampil, lalu #toast hidden dan
//       antrean kosong — tiap pesan kebagian tampil penuh;
//   (6) antrean + ganti-di-tengah-keluar tersusun benar: pesan antrean
//       tampil sesudah yang pertama keluar; toast baru di tengah animasi
//       keluar pesan antrean itu tetap membatalkan keluarnya dan mengganti
//       teks (perilaku v8.0.56 dipertahankan), lalu siklus keluarnya jalan
//       normal sampai hidden + antrean kosong;
//   (7) batas antrean: 4 pesan diantrekan selagi satu tampil → antrean
//       tetap 3 dan yang tertua dibuang — pesan yang tampil sesudahnya
//       adalah yang ketiga diantrekan, bukan yang pertama.
// Catatan jujur: jsdom tidak menjalankan animasi sungguhan, jadi "berantre"
// dibuktikan lewat teks + timing tampil/sembunyi (pola yang sama seperti
// toast-exit-dom). Periksa visual akhir di HP.
// Jalankan: node test/toast-queue-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3539);
const DB_PATH = testDbPath('/tmp/parlementer-toast-queue-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.1.98';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

// Cookie jar: node fetch tidak menyimpan cookie sendiri — simpan set-cookie
// dari register dan kirim lagi, supaya boot() di jsdom login.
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

async function waitFor(fn, timeoutMs = 15000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const v = fn();
    if (v) return v;
    await sleep(100);
  }
  return fn();
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[toast-queue-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'toast-queue-dom-test-secret' },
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
    if (!up) { console.log('[toast-queue-dom] server tidak menyala'); process.exitCode = 1; return; }

    const world = await (await fetch(BASE + '/api/world')).json();
    check(`API /api/world: versi ${EXPECTED_VERSION}`, world.version === EXPECTED_VERSION, `version=${world.version}`);

    const reg = await jarFetch(BASE + '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'toastqueue@test.local', password: 'rahasia123', username: 'toast_queue' }),
    });
    check('daftar warga tes berhasil', reg.status === 200 && !!cookie, `status=${reg.status}`);

    // --- Modul sumber + cache-busting index.html ---
    const src = fs.readFileSync(new URL('../public/js/toast-queue.js', import.meta.url), 'utf8');
    check('modul: window.ToastQueue diekspor', src.includes('window.ToastQueue'));
    check('modul: batas antrean 3 (TOAST_QUEUE_MAX = 3)', src.includes('TOAST_QUEUE_MAX = 3'));
    check('modul: pesan antrean tampil sesudah keluar (shift sesudah hidden)', src.includes('if (TOAST_QUEUE.length) toastQueueShow(TOAST_QUEUE.shift())'));
    const indexHtml = await (await fetch(BASE + '/')).text();
    check(`index.html: memuat toast-queue.min.js?v=${EXPECTED_VERSION} (cache-busting)`,
      indexHtml.includes(`/js/toast-queue.min.js?v=${EXPECTED_VERSION}`));

    // --- Aset min yang disajikan server sudah segar dari sumber ---
    const queueMinRes = await fetch(BASE + '/js/toast-queue.min.js');
    const queueMin = await queueMinRes.text();
    check('aset sajian: toast-queue.min.js tersaji 200 + memuat ToastQueue',
      queueMinRes.status === 200 && queueMin.includes('ToastQueue'), `status=${queueMinRes.status}`);
    const appMin = await (await fetch(BASE + '/js/app.min.js')).text();
    check("aset sajian: app.min.js memuat 'ToastQueue' (build segar)", appMin.includes('ToastQueue'));

    // --- Render sungguhan di jsdom ---
    const htmlNoFonts = indexHtml.replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/g, '')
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
    const toastEl = () => document.querySelector('#toast');
    check('fungsi toast() global tersedia', typeof window.toast === 'function');
    check('modul ToastQueue termuat di halaman', !!window.ToastQueue && typeof window.ToastQueue.show === 'function');
    const qLen = () => (window.ToastQueue && window.ToastQueue._queueLength ? window.ToastQueue._queueLength() : -1);
    const teks = () => (toastEl().textContent || '');

    // (4) Toast kedua/ketiga selagi pertama tampil: tidak menimpa, antre.
    window.toast('Antre-A');
    check('(4) toast pertama tampil berisi Antre-A', !toastEl().hidden && teks().includes('Antre-A'), `teks=${teks().slice(0, 30)}`);
    window.toast('Antre-B');
    check('(4) toast kedua: teks TETAP Antre-A (tidak ditimpa)', teks().includes('Antre-A'), `teks=${teks().slice(0, 30)}`);
    check('(4) toast kedua: antrean berisi 1', qLen() === 1, `queue=${qLen()}`);
    window.toast('Antre-C');
    check('(4) toast ketiga: teks TETAP Antre-A', teks().includes('Antre-A'), `teks=${teks().slice(0, 30)}`);
    check('(4) toast ketiga: antrean berisi 2', qLen() === 2, `queue=${qLen()}`);

    // (5) Antrean tampil berurutan, tiap pesan kebagian tampil penuh.
    const b = await waitFor(() => teks().includes('Antre-B') ? 1 : 0);
    check('(5) sesudah A keluar: Antre-B tampil', b === 1, `teks=${teks().slice(0, 30)}`);
    check('(5) saat B tampil: antrean susut ke 1', qLen() === 1, `queue=${qLen()}`);
    const c = await waitFor(() => teks().includes('Antre-C') ? 1 : 0);
    check('(5) sesudah B keluar: Antre-C tampil', c === 1, `teks=${teks().slice(0, 30)}`);
    check('(5) saat C tampil: antrean kosong', qLen() === 0, `queue=${qLen()}`);
    const gone = await waitFor(() => toastEl().hidden ? 1 : 0);
    check('(5) sesudah C keluar: #toast hidden, antrean tetap kosong', gone === 1 && qLen() === 0, `hidden=${toastEl().hidden} queue=${qLen()}`);

    // (6) Antrean + ganti-di-tengah-keluar tersusun benar.
    window.toast('Kompo-A');
    window.toast('Kompo-Q');
    check('(6) pesan antrean: teks tetap Kompo-A, antrean 1', teks().includes('Kompo-A') && qLen() === 1, `teks=${teks().slice(0, 30)} queue=${qLen()}`);
    const q = await waitFor(() => teks().includes('Kompo-Q') ? 1 : 0);
    check('(6) sesudah A keluar: Kompo-Q tampil dari antrean', q === 1, `teks=${teks().slice(0, 30)}`);
    const exiting = await waitFor(() => toastEl().classList.contains('toast-out') ? 1 : 0);
    check('(6) Kompo-Q masuk fase keluar', exiting === 1);
    window.toast('Kompo-R');
    check('(6) toast baru di tengah keluar: kelas toast-out DICABUT', !toastEl().classList.contains('toast-out'));
    check('(6) toast baru di tengah keluar: teks berganti ke Kompo-R', teks().includes('Kompo-R'), `teks=${teks().slice(0, 30)}`);
    check('(6) toast baru di tengah keluar: #toast tetap tampil', !toastEl().hidden);
    const gone2 = await waitFor(() => toastEl().hidden ? 1 : 0);
    check('(6) Kompo-R: siklus keluar jalan normal (akhirnya hidden, antrean kosong)', gone2 === 1 && qLen() === 0, `hidden=${toastEl().hidden} queue=${qLen()}`);

    // (7) Batas antrean: 4 pesan diantrekan → tetap 3, tertua dibuang.
    window.toast('Cap-A');
    window.toast('Cap-B');
    window.toast('Cap-C');
    window.toast('Cap-D');
    window.toast('Cap-E');
    check('(7) 4 pesan diantrekan: antrean tetap 3', qLen() === 3, `queue=${qLen()}`);
    const capC = await waitFor(() => teks().includes('Cap-C') ? 1 : 0);
    check('(7) sesudah Cap-A keluar: Cap-C tampil (Cap-B tertua dibuang)', capC === 1, `teks=${teks().slice(0, 30)}`);
    check('(7) saat Cap-C tampil: antrean berisi 2 (Cap-D, Cap-E)', qLen() === 2, `queue=${qLen()}`);
    const capD = await waitFor(() => teks().includes('Cap-D') ? 1 : 0);
    check('(7) sesudah Cap-C keluar: Cap-D tampil', capD === 1, `teks=${teks().slice(0, 30)}`);
    const capE = await waitFor(() => teks().includes('Cap-E') ? 1 : 0);
    check('(7) sesudah Cap-D keluar: Cap-E tampil', capE === 1, `teks=${teks().slice(0, 30)}`);
    const gone3 = await waitFor(() => toastEl().hidden ? 1 : 0);
    check('(7) sesudah Cap-E keluar: #toast hidden, antrean kosong', gone3 === 1 && qLen() === 0, `hidden=${toastEl().hidden} queue=${qLen()}`);
  } finally {
    stop();
    if (dom) dom.window.close();
  }

  console.log(`[toast-queue-dom] ${passed} lolos, ${failed} gagal`);
  if (failed) process.exitCode = 1;
}

main();
