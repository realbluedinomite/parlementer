// Parlementer — tes DOM angka XP di HUD bergulir saat XP berubah
// (v8.1.59, Lane 13).
// Poles Visual & Motion: pill emas + pill uang sudah berdenyut + chip
// selisih saat saldonya berubah (v5.7.3 / v8.1.41), tapi angka XP di
// perisai HUD (#hud-xp) selama ini meloncat instan saat XP berubah
// (kerja, klaim, beli). Kini angka XP BERGULIR (count-up) dari nilai
// lama ke nilai baru selama 0,45 dtk (easeOutCubic) + lencana XP
// berdenyut tipis (kelas xp-bump) saat XP naik. Frame terakhir selalu
// menulis nilai akhir yang persis. Bila XP TURUN (reset saat naik
// level — perayaan level sudah menutupinya) atau prefers-reduced-motion,
// nilai akhir ditulis langsung tanpa animasi.
// Membuktikan (di jsdom + server sungguhan):
//   (1) /api/world melaporkan versi 8.1.98;
//   (2) CSS: @keyframes xpBump (translateX(-50%) scale 1 -> 1.3 —
//       WAJIB pertahankan translateX(-50%) karena lencana dipusatkan
//       dengan transform itu) + aturan .hud-shield-badge.xp-bump
//       (animasi xpBump .45s) + prefers-reduced-motion mematikan
//       animasi .hud-shield-badge.xp-bump;
//   (3) aset min yang disajikan server sudah segar (style.min.css
//       memuat 'xpBump', app.min.js memuat 'animateXpRoll' + 'xp-bump'
//       — tanpa npm run build, tes ini gagal);
//   (4) warga A (baru daftar, XP awal 0): render pertama TIDAK memicu
//       roll/bump (lastXp null) — #hud-xp = '0/<xpNext>', tanpa kelas
//       xp-bump;
//   (5) XP +500 lewat DB + refreshMe() -> di tengah roll (dicek
//       setelah ~250 ms) angka XP sudah BERGERAK (0 < tampil < 500)
//       dan lencana berdenyut (kelas xp-bump);
//   (6) setelah roll selesai (~1 detik) #hud-xp = '500/<xpNext>'
//       persis dan kelas xp-bump dicabut;
//   (7) XP -500 lewat DB + refreshMe() -> nilai akhir ditulis
//       LANGSUNG (tanpa roll ke bawah): #hud-xp = '0/<xpNext>' dan
//       tanpa kelas xp-bump.
// Catatan jujur: jsdom tidak menjalankan animasi sungguhan, jadi
// "bergulir" dibuktikan lewat nilai teks #hud-xp di tengah roll
// (requestAnimationFrame jalan di jsdom pretendToBeVisual) + ada /
// tidaknya kelas xp-bump. Periksa visual akhir di HP.
// Jalankan: node test/xp-roll-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3594);
const DB_PATH = testDbPath('/tmp/parlementer-xp-roll-dom.db');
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

// Angka XP yang tampil di #hud-xp = bagian sebelum '/'.
const shownXp = (el) => {
  if (!el) return NaN;
  const n = parseInt(String(el.textContent).split('/')[0], 10);
  return n;
};

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[xp-roll-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'xp-roll-dom-test-secret' },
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
    if (!up) { console.log('[xp-roll-dom] server tidak menyala'); process.exitCode = 1; return; }

    const world = await (await fetch(BASE + '/api/world')).json();
    check(`API /api/world: versi ${EXPECTED_VERSION}`, world.version === EXPECTED_VERSION, `version=${world.version}`);

    // --- Daftar warga tes A (baru daftar, XP awal 0) ---
    const regA = await jarA(BASE + '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'xproll-a@test.local', password: 'rahasia123', username: 'xp_roll_a' }),
    });
    check('daftar warga tes A berhasil', regA.status === 200, `status=${regA.status}`);
    const meA0 = await (await jarA(BASE + '/api/me')).json();
    const citizenA = meA0.citizen.id;
    const xp0 = meA0.citizen.xp;
    const xpNext = meA0.xpNext;
    check('warga tes punya citizen id + XP awal + xpNext', !!citizenA && typeof xp0 === 'number' && typeof xpNext === 'number', `cA=${citizenA} xp0=${xp0} xpNext=${xpNext}`);
    const xpText = (xp) => `${xp}/${xpNext}`;

    // --- (2) CSS sumber: keyframes + aturan + reduced-motion ---
    const css = fs.readFileSync(new URL('../public/css/style.css', import.meta.url), 'utf8');
    check('CSS: keyframes xpBump ada (translateX(-50%) scale 1 -> 1.3)',
      css.includes('@keyframes xpBump') && css.includes('transform: translateX(-50%) scale(1.3);'));
    check('CSS: aturan .hud-shield-badge.xp-bump ada (animasi xpBump .45s)',
      css.includes('.hud-shield-badge.xp-bump { animation: xpBump .45s ease; }'));
    const rm = css.match(/@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?)\n\}/g) || [];
    const rmAll = rm.join('\n');
    check('CSS: reduced-motion mematikan animasi .hud-shield-badge.xp-bump',
      rmAll.includes('.hud-shield-badge.xp-bump { animation: none; }'));

    // --- (3) Aset min yang disajikan server sudah segar dari sumber ---
    const cssMin = await (await fetch(BASE + '/css/style.min.css')).text();
    check("aset sajian: style.min.css memuat 'xpBump' (build segar)",
      cssMin.includes('xpBump'));
    const appMin = await (await fetch(BASE + '/js/app.min.js')).text();
    check("aset sajian: app.min.js memuat 'animateXpRoll' (build segar)",
      appMin.includes('animateXpRoll'));
    check("aset sajian: app.min.js memuat 'xp-bump' (build segar)",
      appMin.includes('xp-bump'));

    // --- (4) Boot sebagai A: render pertama TIDAK memicu roll/bump ---
    const bootA = await bootDom(jarA);
    domA = bootA.dom;
    const windowA = bootA.window;
    const documentA = bootA.document;
    check('aplikasi tampil setelah boot A (login lewat cookie)', documentA.querySelector('#app').hidden === false);
    const xpEl = () => documentA.querySelector('#hud-xp');
    check('(4) #hud-xp ada', !!xpEl());
    check('(4) #hud-xp = XP awal', xpEl() && xpEl().textContent === xpText(xp0), `teks=${xpEl()?.textContent} (harap ${xpText(xp0)})`);
    check('(4) render pertama: lencana TIDAK berdenyut (tanpa kelas xp-bump)', xpEl() && !xpEl().classList.contains('xp-bump'));
    check('fungsi refreshMe tersedia di window', typeof windowA.refreshMe === 'function');

    const bumpXp = async (delta) => {
      const db = new DatabaseSync(DB_PATH);
      db.exec('PRAGMA busy_timeout = 30000;');
      db.prepare('UPDATE citizens SET xp = xp + ? WHERE id = ?').run(delta, citizenA);
      db.close();
      await windowA.refreshMe();
    };

    // --- (5) XP +500: di tengah roll angka BERGERAK + lencana berdenyut ---
    await bumpXp(500);
    await sleep(250);
    const midVal = shownXp(xpEl());
    check('(5) XP +500: di tengah roll angka sudah BERGERAK (0 < tampil < 500)',
      Number.isFinite(midVal) && midVal > xp0 && midVal < xp0 + 500, `tampil=${midVal}`);
    check('(5) XP +500: lencana BERDENYUT (kelas xp-bump)', xpEl() && xpEl().classList.contains('xp-bump'));

    // --- (6) Roll selesai: teks akhir persis + bump dicabut ---
    await sleep(1000);
    check('(6) setelah roll selesai: #hud-xp = XP akhir persis',
      xpEl() && xpEl().textContent === xpText(xp0 + 500), `teks=${xpEl()?.textContent} (harap ${xpText(xp0 + 500)})`);
    check('(6) setelah roll selesai: kelas xp-bump dicabut', xpEl() && !xpEl().classList.contains('xp-bump'));

    // --- (7) XP -500: nilai akhir ditulis LANGSUNG (tanpa roll ke bawah) ---
    await bumpXp(-500);
    await sleep(200);
    check('(7) XP -500: #hud-xp = XP akhir langsung',
      xpEl() && xpEl().textContent === xpText(xp0), `teks=${xpEl()?.textContent} (harap ${xpText(xp0)})`);
    check('(7) XP -500: tanpa kelas xp-bump (tidak ada roll turun)', xpEl() && !xpEl().classList.contains('xp-bump'));
  } finally {
    stop();
    if (domA) domA.window.close();
  }

  console.log(`[xp-roll-dom] ${passed} lolos, ${failed} gagal`);
  if (failed) process.exitCode = 1;
}

main();
