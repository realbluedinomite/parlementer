// Parlementer — tes DOM angka saldo emas + uang di HUD bergulir saat berubah
// (v8.1.60, Lane 13).
// Poles Visual & Motion: angka XP sudah bergulir (v8.1.59, animateXpRoll),
// tapi angka saldo di pill dompet (#hud-gold + #hud-usd) selama ini
// meloncat instan saat saldonya berubah — chip selisih (+N / -N) +
// denyut pill sudah ada (v5.7.3 / v8.1.41), angkanya belum. Kini angka
// emas + uang BERGULIR (count-up / count-down) dari nilai yang tampil
// ke nilai baru selama 0,45 dtk (easeOutCubic) — naik MAUPUN turun,
// karena belanja (turun) juga layak terlihat bergerak. Frame terakhir
// selalu menulis nilai akhir yang persis. Bila prefers-reduced-motion,
// nilai akhir ditulis langsung tanpa animasi. Roll yang sedang jalan
// dibatalkan bila renderHUD datang lagi (refreshMe beruntun).
// Membuktikan (di jsdom + server sungguhan):
//   (1) /api/world melaporkan versi 8.1.98;
//   (2) aset min yang disajikan server sudah segar (app.min.js memuat
//       'animateGoldRoll' + 'animateUsdRoll' — tanpa npm run build,
//       tes ini gagal);
//   (3) warga A (baru daftar, emas 50): render pertama TIDAK memicu
//       roll — #hud-gold = '50', #hud-usd = saldo awal;
//   (4) emas +500 lewat DB + refreshMe() -> di tengah roll (dicek
//       setelah ~250 ms) angka emas sudah BERGERAK (50 < tampil < 550);
//   (5) setelah roll selesai (~1 detik) #hud-gold = '550' persis;
//   (6) saldo +250 lewat DB + refreshMe() -> di tengah roll angka uang
//       sudah BERGERAK (usd0 < tampil < usd0+250); setelah roll selesai
//       #hud-usd = saldo akhir persis;
//   (7) emas -100 lewat DB + refreshMe() -> angka emas TURUN bergulir
//       (di tengah roll 450 < tampil < 550), lalu '450' persis;
//   (8) prefers-reduced-motion (warga B): emas +500 -> nilai akhir
//       ditulis LANGSUNG (tanpa roll): #hud-gold = '550' segera setelah
//       refreshMe() + tanpa chip selisih.
// Catatan jujur: jsdom tidak menjalankan animasi sungguhan, jadi
// "bergulir" dibuktikan lewat nilai teks #hud-gold / #hud-usd di tengah
// roll (requestAnimationFrame jalan di jsdom pretendToBeVisual).
// Periksa visual akhir di HP.
// Jalankan: node test/gold-usd-roll-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3595);
const DB_PATH = testDbPath('/tmp/parlementer-gold-usd-roll-dom.db');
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
const jarB = makeJar();

async function bootDom(jar, stubReducedMotion = false) {
  const indexHtml = await (await fetch(BASE + '/')).text();
  const htmlNoFonts = indexHtml.replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/g, '')
    .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>/g, '');
  const dom = new JSDOM(htmlNoFonts, {
    url: BASE + '/',
 // agar fetch relatif & script/style lokal dimuat dari server
    resources: 'usable',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) {
      window.fetch = jar;
      if (stubReducedMotion) {
        window.matchMedia = (q) => ({
          matches: String(q).includes('prefers-reduced-motion'),
          media: q, addListener() {}, removeListener() {},
          addEventListener() {}, removeEventListener() {},
        });
      }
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

// Angka yang tampil di pill: buang awalan kode/Rp, lalu urai format id-ID
// (titik = pemisah ribuan, koma = desimal — nilai tengah roll uang
// berdomisili bisa berpecahan, mis. "JRp625,5").
const shownNum = (el) => {
  if (!el) return NaN;
  const raw = String(el.textContent).replace(/[^\d.,]/g, '').replace(/\./g, '').replace(',', '.');
  return raw ? parseFloat(raw) : NaN;
};

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[gold-usd-roll-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'gold-usd-roll-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let domA = null;
  let domB = null;

  try {
    let up = false;
    for (let i = 0; i < 120 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[gold-usd-roll-dom] server tidak menyala'); process.exitCode = 1; return; }

    const world = await (await fetch(BASE + '/api/world')).json();
    check(`API /api/world: versi ${EXPECTED_VERSION}`, world.version === EXPECTED_VERSION, `version=${world.version}`);

    // --- Daftar warga tes A (baru daftar, emas 50) ---
    const regA = await jarA(BASE + '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'goldusdroll-a@test.local', password: 'rahasia123', username: 'gold_usd_roll_a' }),
    });
    check('daftar warga tes A berhasil', regA.status === 200, `status=${regA.status}`);
    const meA0 = await (await jarA(BASE + '/api/me')).json();
    const citizenA = meA0.citizen.id;
    const gold0 = meA0.citizen.gold;
    const usd0 = meA0.citizen.usd;
    const usdBal0 = meA0.regionCurrency ? meA0.regionCurrency.balanceLocal : usd0;
    const pillPrefix = meA0.regionCurrency ? meA0.regionCurrency.code : 'Rp';
    check('warga tes punya citizen id + emas awal + saldo awal', !!citizenA && typeof gold0 === 'number' && typeof usd0 === 'number', `cA=${citizenA} gold0=${gold0} usd0=${usd0} prefix=${pillPrefix}`);
    const pillText = (bal) => pillPrefix + Number(bal).toLocaleString('id-ID', { maximumFractionDigits: 0 });

    // --- (2) Aset min yang disajikan server sudah segar dari sumber ---
    const appMin = await (await fetch(BASE + '/js/app.min.js')).text();
    check("aset sajian: app.min.js memuat 'animateGoldRoll' (build segar)",
      appMin.includes('animateGoldRoll'));
    check("aset sajian: app.min.js memuat 'animateUsdRoll' (build segar)",
      appMin.includes('animateUsdRoll'));

    // --- (3) Boot sebagai A: render pertama TIDAK memicu roll ---
    const bootA = await bootDom(jarA);
    domA = bootA.dom;
    const windowA = bootA.window;
    const documentA = bootA.document;
    check('aplikasi tampil setelah boot A (login lewat cookie)', documentA.querySelector('#app').hidden === false);
    const goldEl = () => documentA.querySelector('#hud-gold');
    const usdEl = () => documentA.querySelector('#hud-usd');
    check('(3) #hud-gold ada', !!goldEl());
    check('(3) #hud-gold = emas awal', goldEl() && goldEl().textContent === String(gold0), `teks=${goldEl()?.textContent} (harap ${gold0})`);
    check('(3) #hud-usd = saldo awal', usdEl() && usdEl().textContent === pillText(usdBal0), `teks=${usdEl()?.textContent} (harap ${pillText(usdBal0)})`);
    check('fungsi refreshMe tersedia di window', typeof windowA.refreshMe === 'function');

    const bumpGold = async (delta) => {
      const db = new DatabaseSync(DB_PATH);
      db.exec('PRAGMA busy_timeout = 30000;');
      db.prepare('UPDATE citizens SET gold = gold + ? WHERE id = ?').run(delta, citizenA);
      db.close();
      await windowA.refreshMe();
    };
    const bumpUsd = async (delta) => {
      const db = new DatabaseSync(DB_PATH);
      db.exec('PRAGMA busy_timeout = 30000;');
      db.prepare('UPDATE citizens SET usd = usd + ? WHERE id = ?').run(delta, citizenA);
      db.close();
      await windowA.refreshMe();
    };

    // --- (4) Emas +500: di tengah roll angka BERGERAK ---
    await bumpGold(500);
    await sleep(250);
    const midGold = shownNum(goldEl());
    check('(4) emas +500: di tengah roll angka sudah BERGERAK (50 < tampil < 550)',
      Number.isFinite(midGold) && midGold > gold0 && midGold < gold0 + 500, `tampil=${midGold}`);

    // --- (5) Roll selesai: teks akhir persis ---
    await sleep(1000);
    check('(5) setelah roll selesai: #hud-gold = emas akhir persis',
      goldEl() && goldEl().textContent === String(gold0 + 500), `teks=${goldEl()?.textContent} (harap ${gold0 + 500})`);

    // --- (6) Saldo +250: di tengah roll angka uang BERGERAK, lalu akhir persis ---
    await bumpUsd(250);
    await sleep(250);
    const midUsd = shownNum(usdEl());
    check('(6) saldo +250: di tengah roll angka uang sudah BERGERAK',
      Number.isFinite(midUsd) && midUsd > usdBal0 && midUsd < usdBal0 + 250, `tampil=${midUsd} (antara ${usdBal0} dan ${usdBal0 + 250})`);
    await sleep(1000);
    check('(6) setelah roll selesai: #hud-usd = saldo akhir persis',
      usdEl() && usdEl().textContent === pillText(usdBal0 + 250), `teks=${usdEl()?.textContent} (harap ${pillText(usdBal0 + 250)})`);

    // --- (7) Emas -100: angka TURUN bergulir (bukan loncat), lalu akhir persis ---
    await bumpGold(-100);
    await sleep(250);
    const midDown = shownNum(goldEl());
    check('(7) emas -100: di tengah roll turun angka BERGERAK (450 < tampil < 550)',
      Number.isFinite(midDown) && midDown > gold0 + 400 && midDown < gold0 + 500, `tampil=${midDown}`);
    await sleep(1000);
    check('(7) setelah roll turun selesai: #hud-gold = emas akhir persis',
      goldEl() && goldEl().textContent === String(gold0 + 400), `teks=${goldEl()?.textContent} (harap ${gold0 + 400})`);

    // --- (8) prefers-reduced-motion: nilai akhir ditulis LANGSUNG ---
    const regB = await jarB(BASE + '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'goldusdroll-b@test.local', password: 'rahasia123', username: 'gold_usd_roll_b' }),
    });
    check('daftar warga tes B berhasil', regB.status === 200, `status=${regB.status}`);
    const meB0 = await (await jarB(BASE + '/api/me')).json();
    const citizenB = meB0.citizen.id;
    const goldB0 = meB0.citizen.gold;
    const bootB = await bootDom(jarB, true);
    domB = bootB.dom;
    const windowB = bootB.window;
    const documentB = bootB.document;
    const goldElB = () => documentB.querySelector('#hud-gold');
    check('(8) reduced-motion: #hud-gold = emas awal', goldElB() && goldElB().textContent === String(goldB0), `teks=${goldElB()?.textContent} (harap ${goldB0})`);
    const dbB = new DatabaseSync(DB_PATH);
    dbB.exec('PRAGMA busy_timeout = 30000;');
    dbB.prepare('UPDATE citizens SET gold = gold + ? WHERE id = ?').run(500, citizenB);
    dbB.close();
    await windowB.refreshMe();
    check('(8) reduced-motion: emas +500 langsung nilai akhir (tanpa roll)',
      goldElB() && goldElB().textContent === String(goldB0 + 500), `teks=${goldElB()?.textContent} (harap ${goldB0 + 500})`);
    await sleep(600);
    check('(8) reduced-motion: TIDAK ada chip selisih emas', !documentB.querySelector('.gold-delta'));
  } finally {
    stop();
    if (domA) domA.window.close();
    if (domB) domB.window.close();
  }

  console.log(`[gold-usd-roll-dom] ${passed} lolos, ${failed} gagal`);
  if (failed) process.exitCode = 1;
}

main();
