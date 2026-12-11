// Parlementer — tes DOM bilah progres toast (v8.1.02, Lane 13).
// Poles Visual & Motion: toast tampil 3,5 dtk lalu hilang, tapi pemain
// tidak melihat sisa waktunya — pesan panjang kadang tidak sempat dibaca
// sampai habis. Kini tiap toast yang tampil membawa bilah progres
// <i class="toast-bar"> di tepi bawahnya, menyusut 100% -> 0 selama
// 3500ms (sinkron dengan timer tampil di toast-queue.js), dibuat ulang
// tiap toast tampil (termasuk toast antrean berikutnya dan toast baru di
// tengah animasi keluar).
// Membuktikan (di jsdom + server sungguhan):
//   (1) /api/world melaporkan versi 8.1.98;
//   (2) CSS: aturan .toast-bar ada (animasi toastBar 3500ms linear
//       forwards, scaleX) + @keyframes toastBar (scaleX 1 -> 0) +
//       .toast overflow:hidden (bilah ikut radius) + prefers-reduced-motion
//       mematikan animasi .toast-bar;
//   (3) aset min yang disajikan server sudah segar (toast-queue.min.js
//       tersaji 200 + memuat 'toast-bar', style.min.css memuat 'toastBar'
//       — tanpa npm run build, tes ini gagal);
//   (4) toast tampil: tepat 1 bilah di dalam #toast, aria-hidden, dan
//       teks toast tetap pesannya saja (bilah kosong, tidak menambah teks);
//   (5) toast kedua diantrekan selagi pertama tampil: bilah tetap 1
//       (tidak duplikat), teks tetap pesan pertama;
//   (6) sesudah antrean tampil (pesan kedua): bilah dibuat ulang
//       (elemen BERGANTI), tetap tepat 1;
//   (7) toast baru di tengah animasi keluar: bilah dibuat ulang lagi,
//       teks berganti, #toast tetap tampil;
//   (8) sesudah toast terakhir hidden: bilah tetap tepat 1 di dalam
//       #toast (tidak menumpuk antar siklus).
// Catatan jujur: jsdom tidak menjalankan animasi sungguhan, jadi "menyusut
// 3,5 dtk" dibuktikan lewat nilai CSS-nya (durasi + keyframes) dan lewat
// pergantian elemen tiap tampil. Periksa visual akhir di HP.
// Jalankan: node test/toast-progress-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3554);
const DB_PATH = testDbPath('/tmp/parlementer-toast-progress-dom.db');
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

  console.log('[toast-progress-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'toast-progress-dom-test-secret' },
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
    if (!up) { console.log('[toast-progress-dom] server tidak menyala'); process.exitCode = 1; return; }

    const world = await (await fetch(BASE + '/api/world')).json();
    check(`API /api/world: versi ${EXPECTED_VERSION}`, world.version === EXPECTED_VERSION, `version=${world.version}`);

    const reg = await jarFetch(BASE + '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'toastprogress@test.local', password: 'rahasia123', username: 'toast_progress' }),
    });
    check('daftar warga tes berhasil', reg.status === 200 && !!cookie, `status=${reg.status}`);

    // --- (2) CSS sumber: aturan bilah + keyframes + reduced-motion ---
    const css = fs.readFileSync(new URL('../public/css/style.css', import.meta.url), 'utf8');
    check('CSS: aturan .toast-bar ada (animasi toastBar 3500ms linear forwards)',
      css.includes('.toast-bar {') && css.includes('animation: toastBar 3500ms linear forwards;'));
    check('CSS: keyframes toastBar menyusut scaleX 1 -> 0',
      css.includes('@keyframes toastBar') && css.includes('transform: scaleX(1);') && css.includes('transform: scaleX(0);'));
    check('CSS: .toast overflow:hidden (bilah ikut radius sudut)',
      /\.toast \{[^}]*overflow: hidden;/.test(css));
    const rm = css.match(/@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?)\n\}/g) || [];
    const rmAll = rm.join('\n');
    check('CSS: reduced-motion mematikan animasi .toast-bar',
      rmAll.includes('.toast-bar') && rmAll.includes('animation: none;'));

    // --- (3) Aset min yang disajikan server sudah segar dari sumber ---
    const queueMinRes = await fetch(BASE + '/js/toast-queue.min.js');
    const queueMin = await queueMinRes.text();
    check("aset sajian: toast-queue.min.js tersaji 200 + memuat 'toast-bar'",
      queueMinRes.status === 200 && queueMin.includes('toast-bar'), `status=${queueMinRes.status}`);
    const cssMin = await (await fetch(BASE + '/css/style.min.css')).text();
    check("aset sajian: style.min.css memuat 'toastBar' (build segar)",
      cssMin.includes('toastBar'));

    // --- Render sungguhan di jsdom ---
    const indexHtml = await (await fetch(BASE + '/')).text();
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
    const bars = () => toastEl() ? [...toastEl().querySelectorAll('.toast-bar')] : [];
    const teks = () => (toastEl().textContent || '');
    check('modul ToastQueue termuat di halaman', !!window.ToastQueue && typeof window.ToastQueue.show === 'function');

    // (4) Toast tampil: tepat 1 bilah, aria-hidden, teks tetap pesannya saja.
    window.toast('Bar-A');
    check('(4) toast tampil berisi Bar-A', !toastEl().hidden && teks().includes('Bar-A'), `teks=${teks().slice(0, 30)}`);
    check('(4) tepat 1 bilah di dalam #toast', bars().length === 1, `bar=${bars().length}`);
    check('(4) bilah aria-hidden (bukan konten baca layar)', bars()[0] && bars()[0].getAttribute('aria-hidden') === 'true');
    check('(4) teks toast tetap pesannya saja (bilah kosong)', teks().trim() === 'Bar-A', `teks=${JSON.stringify(teks())}`);
    const barA = bars()[0];

    // (5) Toast kedua diantrekan: bilah tetap 1, teks tetap pesan pertama.
    window.toast('Bar-B');
    check('(5) toast antrean: teks TETAP Bar-A', teks().includes('Bar-A'), `teks=${teks().slice(0, 30)}`);
    check('(5) toast antrean: bilah tetap 1 (tidak duplikat)', bars().length === 1, `bar=${bars().length}`);
    check('(5) toast antrean: bilah yang sama (belum dibuat ulang)', bars()[0] === barA);

    // (6) Sesudah antrean tampil (Bar-B): bilah dibuat ulang, tetap 1.
    const b = await waitFor(() => teks().includes('Bar-B') ? 1 : 0);
    check('(6) sesudah A keluar: Bar-B tampil', b === 1, `teks=${teks().slice(0, 30)}`);
    check('(6) Bar-B: tepat 1 bilah', bars().length === 1, `bar=${bars().length}`);
    check('(6) Bar-B: bilah dibuat ulang (elemen BERGANTI dari Bar-A)', bars()[0] !== barA);
    const barB = bars()[0];

    // (7) Toast baru di tengah animasi keluar: bilah dibuat ulang lagi.
    const exiting = await waitFor(() => toastEl().classList.contains('toast-out') ? 1 : 0);
    check('(7) Bar-B masuk fase keluar', exiting === 1);
    window.toast('Bar-C');
    check('(7) toast baru di tengah keluar: kelas toast-out DICABUT', !toastEl().classList.contains('toast-out'));
    check('(7) toast baru di tengah keluar: teks berganti ke Bar-C', teks().includes('Bar-C'), `teks=${teks().slice(0, 30)}`);
    check('(7) toast baru di tengah keluar: tepat 1 bilah', bars().length === 1, `bar=${bars().length}`);
    check('(7) toast baru di tengah keluar: bilah dibuat ulang lagi', bars()[0] !== barB);

    // (8) Sesudah toast terakhir hidden: bilah tetap 1, tidak menumpuk.
    const gone = await waitFor(() => toastEl().hidden ? 1 : 0);
    check('(8) sesudah Bar-C keluar: #toast hidden', gone === 1, `hidden=${toastEl().hidden}`);
    check('(8) sesudah hidden: bilah tetap tepat 1 di dalam #toast', bars().length === 1, `bar=${bars().length}`);
    window.toast('Bar-D');
    check('(8) toast berikutnya tampil berisi Bar-D', !toastEl().hidden && teks().includes('Bar-D'), `teks=${teks().slice(0, 30)}`);
    check('(8) toast berikutnya: bilah tetap tepat 1 (tidak menumpuk)', bars().length === 1, `bar=${bars().length}`);
    const gone2 = await waitFor(() => toastEl().hidden ? 1 : 0);
    check('(8) sesudah Bar-D keluar: #toast hidden', gone2 === 1, `hidden=${toastEl().hidden}`);
  } finally {
    stop();
    if (dom) dom.window.close();
  }

  console.log(`[toast-progress-dom] ${passed} lolos, ${failed} gagal`);
  if (failed) process.exitCode = 1;
}

main();
