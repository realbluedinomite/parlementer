// Parlementer — tes DOM hitung mundur mendesak berdenyut
// (v8.1.91, Lane 13).
// Poles Visual & Motion: hitung mundur (tiba/tutup/berakhir) selama ini
// hanya berganti teks tiap detik tanpa penanda apa pun saat waktu hampir
// habis — pemain bisa kelewatan momen tiba, tutup pemilu, atau akhir
// perang. Kini interval hitung mundur 1 detik di app.js memasang kelas
// countdown-urgent (keyframes countdownUrgent: scale 1 -> 1,12, 1 dtk,
// warna emas) saat sisa < 60 detik, di ketiga loop: travel, pemilu, dan
// perang. Hormati prefers-reduced-motion: animasi dimatikan di blok media
// query (warna emas tetap).
// Membuktikan (di jsdom + server sungguhan):
//   (1) /api/world melaporkan versi 8.1.98;
//   (2) aset min yang disajikan server sudah segar (style.min.css
//       memuat 'countdownUrgent', app.min.js memuat 'countdown-urgent'
//       — tanpa npm run build, tes ini gagal);
//   (3) travel < 60 dtk: kartu perjalanan di dashboard merender
//       [data-travel-countdown] dan interval 1 detik memasang kelas
//       countdown-urgent padanya;
//   (4) travel >= 60 dtk (kontrol negatif): kelas countdown-urgent
//       TIDAK dipasang;
//   (5) stylesheet halaman: aturan .countdown-urgent memuat animasi
//       countdownUrgent;
//   (6) style.css sumber memuat @keyframes countdownUrgent + aturan
//       .countdown-urgent + aturan reduced-motion yang mematikan
//       animasinya; app.js sumber mengait markCountdownUrgent di ketiga
//       loop hitung mundur (travel, pemilu, perang).
// Catatan jujur: jsdom tidak menjalankan animasi CSS sungguhan, dan
// jsdom TIDAK mengimplementasikan matchMedia — blok
// @media (prefers-reduced-motion: reduce) DITERAPKAN tanpa syarat,
// sehingga animation-name terhitung di jsdom selalu 'none' (bukan
// cacat produk: di browser sungguhan animasi jalan bila
// prefers-reduced-motion mati). Karena itu "berdenyut" dibuktikan lewat
// aturan stylesheet yang dimuat halaman + keyframes di CSS sumber +
// kelas yang dipasang interval, bukan lewat animation-name terhitung;
// periksa visual akhir di HP. Pemilu/perang tidak dibuat di tes ini
// (butuh pemilu terbuka / perang aktif) — kait ketiganya dibuktikan
// lewat hitungan kemunculan markCountdownUrgent di app.js sumber.
// Jalankan: node test/countdown-urgent-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3599);
const DB_PATH = testDbPath('/tmp/parlementer-countdown-urgent-dom.db');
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

  console.log('[countdown-urgent-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'countdown-urgent-dom-test-secret' },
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
    if (!up) { console.log('[countdown-urgent-dom] server tidak menyala'); process.exitCode = 1; return; }

    const world = await (await fetch(BASE + '/api/world')).json();
    check(`API /api/world: versi ${EXPECTED_VERSION}`, world.version === EXPECTED_VERSION, `version=${world.version}`);

    // --- Daftar warga tes A (pola map-dom.js: spawn dipaksa Kepulauan Riau
    // id 1 supaya deterministik) ---
    const regA = await jarA(BASE + '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'countdown-a@test.local', password: 'rahasia123', username: 'countdown_urgent_a' }),
    });
    check('daftar warga tes A berhasil', regA.status === 200, `status=${regA.status}`);
    {
      const dbSpawn = new DatabaseSync(DB_PATH);
      dbSpawn.exec('PRAGMA busy_timeout = 30000;');
      dbSpawn.prepare("UPDATE citizens SET region_id = 1, home_region_id = 1 WHERE user_id = (SELECT id FROM users WHERE username = 'countdown_urgent_a')").run();
      dbSpawn.close();
    }

    // --- (2) Aset min yang disajikan server sudah segar dari sumber ---
    const styleMin = await (await fetch(BASE + '/css/style.min.css')).text();
    check("aset sajian: style.min.css memuat 'countdownUrgent' (build segar)",
      styleMin.includes('countdownUrgent'));
    check("aset sajian: style.min.css memuat '@keyframes countdownUrgent'",
      styleMin.includes('@keyframes countdownUrgent'));
    const appMin = await (await fetch(BASE + '/js/app.min.js')).text();
    check("aset sajian: app.min.js memuat 'countdown-urgent' (build segar)",
      appMin.includes('countdown-urgent'));

    // --- (3) Travel < 60 dtk: interval memasang countdown-urgent ---
    {
      const db = new DatabaseSync(DB_PATH);
      db.exec('PRAGMA busy_timeout = 30000;');
      db.prepare("UPDATE citizens SET travel_to_region_id = (SELECT id FROM regions WHERE name = 'Jakarta'), travel_arrives_at = ? WHERE user_id = (SELECT id FROM users WHERE username = 'countdown_urgent_a')").run(Date.now() + 45000);
      db.close();
    }
    const bootA = await bootDom(jarA);
    domA = bootA.dom;
    const windowA = bootA.window;
    const documentA = bootA.document;
    check('aplikasi tampil setelah boot A (login lewat cookie)', documentA.querySelector('#app').hidden === false);
    let cd = null;
    for (let i = 0; i < 30 && !cd; i++) {
      cd = documentA.querySelector('[data-travel-countdown]');
      if (!cd) await sleep(200);
    }
    check('(3) kartu perjalanan di dashboard merender [data-travel-countdown]', !!cd, cd ? `teks=${cd.textContent}` : '');
    if (cd) {
      check('(3) hitung mundur 45 dtk menampilkan "0 mnt"', (cd.textContent || '').includes('0 mnt'), `teks=${cd.textContent}`);
      // Interval 1 detik butuh 1 tick untuk memasang kelas.
      await sleep(1500);
      const cdNow = documentA.querySelector('[data-travel-countdown]');
      check('(3) interval memasang kelas countdown-urgent saat sisa < 60 dtk',
        !!cdNow && cdNow.classList.contains('countdown-urgent'),
        cdNow ? `kelas=${[...cdNow.classList].join(' ')}` : 'elemen hilang');
    }

    // --- (5) Stylesheet halaman: aturan .countdown-urgent memuat animasi ---
    {
      let ruleHasUrgent = false;
      for (const sh of documentA.styleSheets) {
        try {
          for (const r of sh.cssRules) {
            if (r.selectorText === '.countdown-urgent'
              && (r.cssText || '').includes('countdownUrgent')) ruleHasUrgent = true;
          }
        } catch {}
      }
      check('(5) stylesheet halaman: aturan .countdown-urgent memuat animasi countdownUrgent',
        ruleHasUrgent);
    }

    // --- (4) Kontrol negatif: travel 10 menit — kelas TIDAK dipasang ---
    {
      const db = new DatabaseSync(DB_PATH);
      db.exec('PRAGMA busy_timeout = 30000;');
      db.prepare("UPDATE citizens SET travel_arrives_at = ? WHERE user_id = (SELECT id FROM users WHERE username = 'countdown_urgent_a')").run(Date.now() + 10 * 60 * 1000);
      db.close();
    }
    check('(4) refreshMe tersedia (ME segar)', typeof windowA.refreshMe === 'function');
    if (typeof windowA.refreshMe === 'function') await windowA.refreshMe();
    windowA.location.hash = '#/map';
    await sleep(1200);
    windowA.location.hash = '#/dashboard';
    await sleep(1800);
    const cdFar = documentA.querySelector('[data-travel-countdown]');
    check('(4) kontrol negatif: [data-travel-countdown] tetap ada (travel 10 mnt)', !!cdFar, cdFar ? `teks=${cdFar.textContent}` : '');
    if (cdFar) {
      // 10 mnt − detik yang berlalu saat refresh + pindah rute: tampil
      // "9 mnt" atau "10 mnt" (fmtCountdown membulatkan ke bawah).
      check('(4) hitung mundur ~10 mnt menampilkan "9 mnt" atau "10 mnt"', /^(9|10) mnt$/.test((cdFar.textContent || '').trim()), `teks=${cdFar.textContent}`);
      check('(4) interval TIDAK memasang kelas countdown-urgent saat sisa >= 60 dtk',
        !cdFar.classList.contains('countdown-urgent'),
        `kelas=${[...cdFar.classList].join(' ')}`);
    }

    // --- (6) CSS + JS sumber: keyframes + aturan + reduced-motion + 3 kait ---
    const css = fs.readFileSync(new URL('../public/css/style.css', import.meta.url), 'utf8');
    check('(6) style.css memuat @keyframes countdownUrgent (scale 1 -> 1.12)',
      /@keyframes countdownUrgent\s*\{\s*0%,\s*100%\s*\{\s*transform:\s*scale\(1\);?\s*\}\s*50%\s*\{\s*transform:\s*scale\(1\.12\);?\s*\}\s*\}/.test(css));
    check('(6) style.css: .countdown-urgent memakai warna emas + animasi countdownUrgent 1s',
      /\.countdown-urgent\s*\{[^}]*color:\s*var\(--gold-bright\)[^}]*animation:\s*countdownUrgent 1s ease-in-out infinite/.test(css));
    const rm = css.match(/@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?)\n\}/g) || [];
    const rmAll = rm.join('\n');
    check('(6) reduced-motion: denyut hitung mundur mendesak dimatikan',
      rmAll.includes('.countdown-urgent { animation: none; }'));
    const appSrc = fs.readFileSync(new URL('../public/js/app.js', import.meta.url), 'utf8');
    const hooks = (appSrc.match(/markCountdownUrgent\(el, left\);/g) || []).length;
    check('(6) app.js: markCountdownUrgent dikait di ketiga loop hitung mundur (travel, pemilu, perang)',
      hooks === 3, `kemunculan=${hooks}`);
    check('(6) app.js: helper markCountdownUrgent memakai ambang < 60 detik',
      /function markCountdownUrgent\(el, left\) \{\s*el\.classList\.toggle\('countdown-urgent', left > 0 && left < 60000\);\s*\}/.test(appSrc));
  } finally {
    stop();
    if (domA) domA.window.close();
  }

  console.log(`[countdown-urgent-dom] ${passed} lolos, ${failed} gagal`);
  if (failed) process.exitCode = 1;
}

main();
