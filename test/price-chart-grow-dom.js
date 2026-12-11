// Parlementer — tes DOM batang grafik harga pasar tumbuh dari bawah
// (v8.1.85, Lane 13).
// Poles Visual & Motion: grafik harga 14 hari di #/market selama ini
// langsung menampilkan tinggi akhir tiap batang begitu dirender (ganti
// komoditas / buka pasar) — tanpa gerak sama sekali, padahal elemen
// gerak lain di sekitarnya (bar .bar > i, segmen energi, toast, modal)
// sudah bertransisi/beranimasi. Kini .price-chart .bar-col i memakai
// keyframes chartGrow (scaleY 0 -> penuh, 300ms, transform-origin
// bottom) — scaleY dipakai supaya animasi jalan walau tinggi akhir
// ditulis inline di app.js (renderPriceChart). Hormati
// prefers-reduced-motion: animasi dimatikan di blok media query.
// Membuktikan (di jsdom + server sungguhan):
//   (1) /api/world melaporkan versi 8.1.98;
//   (2) aset min yang disajikan server sudah segar (style.min.css
//       memuat 'chartGrow' — tanpa npm run build, tes ini gagal);
//   (3) rute #/market merender wadah #price-chart;
//   (4) batang grafik (fragmen .price-chart .bar-col i, bentuk yang
//       sama dengan yang dihasilkan renderPriceChart) di DOM aplikasi
//       yang disajikan server: aturan stylesheet yang dimuat halaman
//       untuk selektor itu memuat animasi chartGrow, dan
//       transform-origin terhitungnya bottom (tumbuh dari bawah);
//   (5) style.css sumber memuat @keyframes chartGrow + aturan
//       .price-chart .bar-col i + aturan reduced-motion yang
//       mematikan animasinya.
// Catatan jujur: jsdom tidak menjalankan animasi CSS sungguhan, dan
// jsdom TIDAK mengimplementasikan matchMedia — blok
// @media (prefers-reduced-motion: reduce) DITERAPKAN tanpa syarat,
// sehingga animation-name terhitung di jsdom selalu 'none' (bukan
// cacat produk: di browser sungguhan animasi jalan bila
// prefers-reduced-motion mati). Karena itu "berdenyut/tumbuh"
// dibuktikan lewat aturan stylesheet yang dimuat halaman + keyframes
// di CSS sumber, bukan lewat animation-name terhitung; periksa visual
// akhir di HP. Batang asli hanya muncul bila ada transaksi 14 hari
// terakhir — tes ini tidak membuat transaksi, melainkan memakai
// fragmen markup yang sama.
// Jalankan: node test/price-chart-grow-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3597);
const DB_PATH = testDbPath('/tmp/parlementer-price-chart-grow-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.1.98';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

// Cookie jar per warga (pola dm-dom.js): node fetch tidak menyimpan cookie
// sendiri — simpan set-cookie dari register dan kirim lagi.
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
const jarA = makeJar();

async function bootDom(jar) {
  const indexHtml = await (await fetch(BASE + '/')).text();
  const htmlNoFonts = indexHtml.replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/g, '')
    .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>/g, '');
  const dom = new JSDOM(htmlNoFonts, {
    url: BASE + '/', // agar fetch relatif & script/style lokal dimuat dari server
    resources: 'usable',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) {
      window.fetch = jar;
    },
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

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[price-chart-grow-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'price-chart-grow-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let domA = null;

  try {
    let up = false;
    for (let i = 0; i < 120 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[price-chart-grow-dom] server tidak menyala'); process.exitCode = 1; return; }

    const world = await (await fetch(BASE + '/api/world')).json();
    check(`API /api/world: versi ${EXPECTED_VERSION}`, world.version === EXPECTED_VERSION, `version=${world.version}`);

    // --- Daftar warga tes A ---
    const regA = await jarA(BASE + '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'chartgrow-a@test.local', password: 'rahasia123', username: 'chart_grow_a' }),
    });
    check('daftar warga tes A berhasil', regA.status === 200, `status=${regA.status}`);

    // --- (2) Aset min yang disajikan server sudah segar dari sumber ---
    const styleMin = await (await fetch(BASE + '/css/style.min.css')).text();
    check("aset sajian: style.min.css memuat 'chartGrow' (build segar)",
      styleMin.includes('chartGrow'));
    check("aset sajian: style.min.css memuat '@keyframes chartGrow'",
      styleMin.includes('@keyframes chartGrow'));

    // --- (3)+(4) Boot sebagai A, buka #/market, cek wadah + animasi batang ---
    const bootA = await bootDom(jarA);
    domA = bootA.dom;
    const windowA = bootA.window;
    const documentA = bootA.document;
    check('aplikasi tampil setelah boot A (login lewat cookie)', documentA.querySelector('#app').hidden === false);
    windowA.location.hash = '#/market';
    await sleep(1200);
    const chartBox = documentA.querySelector('#price-chart');
    check('(3) rute #/market merender wadah #price-chart', !!chartBox);
    // Fragmen markup yang sama dengan hasil renderPriceChart (app.js):
    // <div class="price-chart"><div class="bar-col"><i style="height:50%"></i>...
    if (chartBox) {
      chartBox.innerHTML = '<div class="price-chart"><div class="bar-col"><i style="height:50%"></i><span>12-10</span></div></div>';
    }
    const barI = documentA.querySelector('.price-chart .bar-col i');
    check('(4) fragmen batang grafik ada di DOM', !!barI);
    if (barI) {
      // Aturan stylesheet yang dimuat halaman untuk selektor batang:
      // salah satunya (aturan dasar, bukan override tema/reduced-motion)
      // harus memuat animasi chartGrow.
      let ruleHasChartGrow = false;
      for (const sh of documentA.styleSheets) {
        try {
          for (const r of sh.cssRules) {
            if (r.selectorText === '.price-chart .bar-col i'
              && (r.cssText || '').includes('chartGrow')) ruleHasChartGrow = true;
          }
        } catch {}
      }
      check('(4) stylesheet halaman: aturan .price-chart .bar-col i memuat animasi chartGrow',
        ruleHasChartGrow);
      const cs = windowA.getComputedStyle(barI);
      check('(4) batang grafik: transform-origin bottom (tumbuh dari bawah)',
        String(cs.transformOrigin).includes('bottom'), `transformOrigin=${cs.transformOrigin}`);
    }

    // --- (5) CSS sumber: keyframes + aturan + reduced-motion ---
    const css = fs.readFileSync(new URL('../public/css/style.css', import.meta.url), 'utf8');
    check('(5) style.css memuat @keyframes chartGrow (scaleY 0)',
      /@keyframes chartGrow\s*\{\s*from\s*\{\s*transform:\s*scaleY\(0\);\s*\}\s*\}/.test(css));
    check('(5) style.css: .price-chart .bar-col i memakai animasi chartGrow',
      /\.price-chart \.bar-col i\s*\{[^}]*animation:\s*chartGrow var\(--motion-card\) var\(--motion-ease-out\)/.test(css));
    check('(5) style.css: .price-chart .bar-col i memakai transform-origin: bottom',
      /\.price-chart \.bar-col i\s*\{[^}]*transform-origin:\s*bottom/.test(css));
    const rm = css.match(/@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?)\n\}/g) || [];
    const rmAll = rm.join('\n');
    check('(5) reduced-motion: animasi batang grafik dimatikan',
      rmAll.includes('.price-chart .bar-col i { animation: none; }'));
  } finally {
    stop();
    if (domA) domA.window.close();
  }

  console.log(`[price-chart-grow-dom] ${passed} lolos, ${failed} gagal`);
  if (failed) process.exitCode = 1;
}

main();
