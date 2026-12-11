// Parlementer — tes DOM animasi saldo mata uang daerah saat berubah
// (v8.1.45, Lane 13).
// Poles Visual & Motion: pill emas sudah berdenyut + chip selisih saat
// emas berubah (v5.7.3), tapi pill uang (mata uang daerah / Rupiah)
// selama ini diam saja — gaji masuk atau belanja keluar tidak terasa.
// Kini pill uang cerminan animasi emas: berdenyut (scale 1 -> 1.12,
// 0,45 dtk) + chip selisih (+N / -N, hijau/merah) melayang naik lalu
// menghilang (±0,95 detik) saat saldo lokal berubah. Chip memakai
// fmtCompactNum(..., 2) supaya selisih besar tampil ringkas, selaras
// dengan teks pill. Hormati prefers-reduced-motion.
// Membuktikan (di jsdom + server sungguhan):
//   (1) /api/world melaporkan versi 8.1.98;
//   (2) CSS: @keyframes usdBump (scale 1 -> 1.12) + @keyframes
//       usdDeltaFloat + aturan .hud-pill-usd.usd-bump + .usd-delta
//       (.plus hijau / .minus merah) + prefers-reduced-motion
//       mematikan animasi .hud-pill-usd.usd-bump + .usd-delta;
//   (3) aset min yang disajikan server sudah segar (style.min.css
//       memuat 'usdBump', app.min.js memuat 'usd-delta' — tanpa
//       npm run build, tes ini gagal);
//   (4) warga A (baru daftar, langsung berdomisili + mata uang daerah
//       JRp, saldo awal usd0): render pertama TIDAK memicu chip/bump
//       (lastUsd null); saldo +250 lewat DB + refreshMe() -> chip
//       '.usd-delta.plus' teks '+250', pill berdenyut (kelas usd-bump),
//       teks #hud-usd = '<kode><usd0+250>' (angka bergulir 0,45 dtk,
//       v8.1.65 — teks akhir ditunggu mendarat, bukan dibaca sinkron);
//   (5) chip + kelas bump hilang sendiri setelah ~0,95 detik
//       (dicek setelah 1,2 detik);
//   (6) saldo -100 lewat DB + refreshMe() -> chip
//       '.usd-delta.minus' teks '-100', pill berdenyut lagi, teks
//       #hud-usd = '<kode><usd0+150>' (juga bergulir, ditunggu mendarat).
//   Warga baru langsung berdomisili (mata uang daerah, mis. JRp) —
//   awalan pill dibaca dari /api/me (regionCurrency.code), bukan
//   diasumsikan 'Rp'; saldo lokal = balanceLocal = c.usd (kurs JRp 1).
// Catatan jujur: jsdom tidak menjalankan animasi sungguhan, jadi
// "denyut" dibuktikan lewat nilai CSS-nya (keyframes) dan lewat ada /
// tidaknya kelas usd-bump + chip di tiap keadaan. Periksa visual akhir
// di HP.
// Jalankan: node test/usd-delta-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3593);
const DB_PATH = testDbPath('/tmp/parlementer-usd-delta-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.1.98';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Polling kecil: angka pill BERGULIR 0,45 dtk (v8.1.65), jadi teks
// akhir harus ditunggu mendarat — jangan dibaca di tengah roll.
async function waitFor(fn, timeoutMs = 3000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (fn()) return true;
    await sleep(100);
  }
  return fn();
}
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
    url: BASE + '/',
 // agar fetch relatif & script/style lokal dimuat dari server
    resources: 'usable',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) { window.fetch = jar; },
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

// fmtCompactNum versi tes (nilai < 1 miliar): sama seperti app.js.
// Awalan pill = kode mata uang daerah bila ada, 'Rp' bila belum.
let pillPrefix = 'Rp';
const pillText = (bal) => pillPrefix + Number(bal).toLocaleString('id-ID', { maximumFractionDigits: 0 });

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[usd-delta-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'usd-delta-dom-test-secret' },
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
    if (!up) { console.log('[usd-delta-dom] server tidak menyala'); process.exitCode = 1; return; }

    const world = await (await fetch(BASE + '/api/world')).json();
    check(`API /api/world: versi ${EXPECTED_VERSION}`, world.version === EXPECTED_VERSION, `version=${world.version}`);

    // --- Daftar warga tes A (baru daftar langsung berdomisili + mata uang daerah) ---
    const regA = await jarA(BASE + '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'usddelta-a@test.local', password: 'rahasia123', username: 'usd_delta_a' }),
    });
    check('daftar warga tes A berhasil', regA.status === 200, `status=${regA.status}`);
    const meA0 = await (await jarA(BASE + '/api/me')).json();
    const citizenA = meA0.citizen.id;
    const usd0 = meA0.citizen.usd;
    pillPrefix = meA0.regionCurrency ? meA0.regionCurrency.code : 'Rp';
    check('warga tes punya citizen id + saldo awal', !!citizenA && typeof usd0 === 'number', `cA=${citizenA} usd0=${usd0} prefix=${pillPrefix}`);

    // --- (2) CSS sumber: keyframes + aturan + reduced-motion ---
    const css = fs.readFileSync(new URL('../public/css/style.css', import.meta.url), 'utf8');
    check('CSS: keyframes usdBump ada (scale 1 -> 1.12)',
      css.includes('@keyframes usdBump') && css.includes('transform: scale(1.12);'));
    check('CSS: keyframes usdDeltaFloat ada (melayang naik, opacity 0)',
      css.includes('@keyframes usdDeltaFloat') && css.includes('transform: translateY(-18px);'));
    check('CSS: aturan .hud-pill-usd.usd-bump ada (animasi usdBump .45s)',
      css.includes('.hud-pill-usd.usd-bump { animation: usdBump .45s ease; }'));
    check('CSS: aturan .usd-delta ada + .plus hijau + .minus merah',
      css.includes('.usd-delta { position: absolute;') && css.includes('.usd-delta.plus { color: #4ade80; }')
      && css.includes('.usd-delta.minus { color: #f87171; }'));
    const rm = css.match(/@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?)\n\}/g) || [];
    const rmAll = rm.join('\n');
    check('CSS: reduced-motion mematikan animasi .hud-pill-usd.usd-bump + .usd-delta',
      rmAll.includes('.hud-pill-usd.usd-bump, .usd-delta { animation: none; }'));

    // --- (3) Aset min yang disajikan server sudah segar dari sumber ---
    const cssMin = await (await fetch(BASE + '/css/style.min.css')).text();
    check("aset sajian: style.min.css memuat 'usdBump' (build segar)",
      cssMin.includes('usdBump'));
    const appMin = await (await fetch(BASE + '/js/app.min.js')).text();
    check("aset sajian: app.min.js memuat 'usd-delta' (build segar)",
      appMin.includes('usd-delta'));
    check("aset sajian: app.min.js memuat 'showUsdDelta' (build segar)",
      appMin.includes('showUsdDelta'));

    // --- (4) Boot sebagai A: render pertama TIDAK memicu chip/bump ---
    const bootA = await bootDom(jarA);
    domA = bootA.dom;
    const windowA = bootA.window;
    const documentA = bootA.document;
    check('aplikasi tampil setelah boot A (login lewat cookie)', documentA.querySelector('#app').hidden === false);
    const pill = () => documentA.querySelector('.hud-pill-usd');
    const usdEl = () => documentA.querySelector('#hud-usd');
    check('(4) pill uang ada', !!pill(), `pill=${!!pill()}`);
    check('(4) #hud-usd = saldo awal', usdEl() && usdEl().textContent === pillText(usd0), `teks=${usdEl()?.textContent} (harap ${pillText(usd0)})`);
    check('(4) render pertama: TIDAK ada chip .usd-delta (lastUsd null)', !pill()?.querySelector('.usd-delta'));
    check('(4) render pertama: pill TIDAK berdenyut (tanpa kelas usd-bump)', pill() && !pill().classList.contains('usd-bump'));
    check('fungsi refreshMe tersedia di window', typeof windowA.refreshMe === 'function');

    const bumpSaldo = async (delta, expectedText) => {
      const db = new DatabaseSync(DB_PATH);
      db.exec('PRAGMA busy_timeout = 30000;');
      db.prepare('UPDATE citizens SET usd = usd + ? WHERE id = ?').run(delta, citizenA);
      db.close();
      await windowA.refreshMe();
      // (v8.1.65) angka pill BERGULIR 0,45 dtk — tunggu sampai teks
      // akhir mendarat, jangan baca di tengah roll.
      await waitFor(() => (usdEl()?.textContent || '') === expectedText);
    };

    // --- (4) Saldo +250: chip '+250' + pill berdenyut + teks baru ---
    await bumpSaldo(250, pillText(usd0 + 250));
    const chipPlus = pill()?.querySelector('.usd-delta');
    check("(4) saldo +250: chip '.usd-delta' muncul", !!chipPlus);
    check("(4) saldo +250: chip kelas 'plus'", chipPlus && chipPlus.classList.contains('plus'), `kelas=${chipPlus?.className}`);
    check("(4) saldo +250: chip teks '+250'", chipPlus && chipPlus.textContent === '+250', `teks=${chipPlus?.textContent}`);
    check('(4) saldo +250: pill BERDENYUT (kelas usd-bump)', pill() && pill().classList.contains('usd-bump'));
    check('(4) saldo +250: #hud-usd = saldo baru', usdEl() && usdEl().textContent === pillText(usd0 + 250), `teks=${usdEl()?.textContent} (harap ${pillText(usd0 + 250)})`);

    // --- (5) Chip + bump hilang sendiri setelah ~0,95 detik ---
    await sleep(1200);
    check('(5) setelah 1,2 detik: chip .usd-delta hilang', !pill()?.querySelector('.usd-delta'));
    check('(5) setelah 1,2 detik: kelas usd-bump dicabut', pill() && !pill().classList.contains('usd-bump'));
    check('(5) setelah 1,2 detik: #hud-usd tetap saldo baru', usdEl() && usdEl().textContent === pillText(usd0 + 250), `teks=${usdEl()?.textContent}`);

    // --- (6) Saldo -100: chip '-100' (minus) + pill berdenyut lagi ---
    await bumpSaldo(-100, pillText(usd0 + 150));
    const chipMinus = pill()?.querySelector('.usd-delta');
    check("(6) saldo -100: chip '.usd-delta' muncul", !!chipMinus);
    check("(6) saldo -100: chip kelas 'minus'", chipMinus && chipMinus.classList.contains('minus'), `kelas=${chipMinus?.className}`);
    check("(6) saldo -100: chip teks '-100'", chipMinus && chipMinus.textContent === '-100', `teks=${chipMinus?.textContent}`);
    check('(6) saldo -100: pill BERDENYUT lagi (kelas usd-bump)', pill() && pill().classList.contains('usd-bump'));
    check('(6) saldo -100: #hud-usd = saldo akhir', usdEl() && usdEl().textContent === pillText(usd0 + 150), `teks=${usdEl()?.textContent} (harap ${pillText(usd0 + 150)})`);
  } finally {
    stop();
    if (domA) domA.window.close();
  }

  console.log(`[usd-delta-dom] ${passed} lolos, ${failed} gagal`);
  if (failed) process.exitCode = 1;
}

main();
