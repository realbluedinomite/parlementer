// Parlementer — tes DOM angka energi di bar energi bergulir saat berubah
// (v8.1.71, Lane 13).
// Poles Visual & Motion: angka XP (v8.1.59), emas + uang (v8.1.60) sudah
// bergulir, tapi angka energi (#energy-num, "100/100") selama ini meloncat
// instan saat energi berubah — kerja (turun), makan (naik), regen —
// padahal segmen bar + tooltip sudah bergerak. Kini angkanya BERGULIR
// (count-up / count-down) dari nilai yang tampil ke nilai baru selama
// 0,45 dtk (easeOutCubic) — naik MAUPUN turun. Frame terakhir selalu
// menulis nilai akhir yang persis ("N/cap"). Bila prefers-reduced-motion,
// nilai akhir ditulis langsung tanpa animasi. Roll yang sedang jalan
// dibatalkan bila renderHUD datang lagi (refreshMe beruntun).
// Membuktikan (di jsdom + server sungguhan):
//   (1) /api/world melaporkan versi 8.1.98;
//   (2) aset min yang disajikan server sudah segar (app.min.js memuat
//       'animateEnergyRoll' — tanpa npm run build, tes ini gagal);
//   (3) warga A (baru daftar, energi 100/100): render pertama TIDAK
//       memicu roll — #energy-num = '100/100';
//   (4) energi -30 lewat DB + refreshMe() -> di tengah roll (dicek
//       setelah ~250 ms) angka energi sudah BERGERAK (70 < tampil < 100);
//   (5) setelah roll selesai (~1 detik) #energy-num = '70/100' persis;
//   (6) energi +20 lewat DB + refreshMe() -> di tengah roll angka NAIK
//       bergulir (70 < tampil < 90), lalu '90/100' persis;
//   (7) prefers-reduced-motion (warga B): energi -30 -> nilai akhir
//       ditulis LANGSUNG (tanpa roll): #energy-num = '70/100' segera
//       setelah refreshMe().
// Catatan jujur: jsdom tidak menjalankan animasi sungguhan, jadi
// "bergulir" dibuktikan lewat nilai teks #energy-num di tengah roll
// (requestAnimationFrame jalan di jsdom pretendToBeVisual).
// Periksa visual akhir di HP.
// Jalankan: node test/energy-roll-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3596);
const DB_PATH = testDbPath('/tmp/parlementer-energy-roll-dom.db');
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
    url: BASE + '/', // agar fetch relatif & script/style lokal dimuat dari server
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

// Angka energi yang tampil: "N/cap" — ambil N sebelum '/'.
const shownEnergy = (el) => {
  if (!el) return NaN;
  return parseInt(String(el.textContent).split('/')[0], 10);
};

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[energy-roll-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'energy-roll-dom-test-secret' },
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
    if (!up) { console.log('[energy-roll-dom] server tidak menyala'); process.exitCode = 1; return; }

    const world = await (await fetch(BASE + '/api/world')).json();
    check(`API /api/world: versi ${EXPECTED_VERSION}`, world.version === EXPECTED_VERSION, `version=${world.version}`);

    // --- Daftar warga tes A (baru daftar, energi 100/100) ---
    const regA = await jarA(BASE + '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'energyroll-a@test.local', password: 'rahasia123', username: 'energy_roll_a' }),
    });
    check('daftar warga tes A berhasil', regA.status === 200, `status=${regA.status}`);
    const meA0 = await (await jarA(BASE + '/api/me')).json();
    const citizenA = meA0.citizen.id;
    const energy0 = meA0.citizen.energy;
    const cap0 = meA0.citizen.energyCap;
    check('warga tes punya citizen id + energi awal + cap awal', !!citizenA && typeof energy0 === 'number' && typeof cap0 === 'number', `cA=${citizenA} energy0=${energy0} cap0=${cap0}`);

    // --- (2) Aset min yang disajikan server sudah segar dari sumber ---
    const appMin = await (await fetch(BASE + '/js/app.min.js')).text();
    check("aset sajian: app.min.js memuat 'animateEnergyRoll' (build segar)",
      appMin.includes('animateEnergyRoll'));

    // --- (3) Boot sebagai A: render pertama TIDAK memicu roll ---
    const bootA = await bootDom(jarA);
    domA = bootA.dom;
    const windowA = bootA.window;
    const documentA = bootA.document;
    check('aplikasi tampil setelah boot A (login lewat cookie)', documentA.querySelector('#app').hidden === false);
    const energyEl = () => documentA.querySelector('#energy-num');
    check('(3) #energy-num ada', !!energyEl());
    check('(3) #energy-num = energi awal/cap', energyEl() && energyEl().textContent === energy0 + '/' + cap0, `teks=${energyEl()?.textContent} (harap ${energy0}/${cap0})`);
    check('fungsi refreshMe tersedia di window', typeof windowA.refreshMe === 'function');

    const bumpEnergy = async (delta) => {
      const db = new DatabaseSync(DB_PATH);
      db.exec('PRAGMA busy_timeout = 30000;');
      db.prepare('UPDATE citizens SET energy = energy + ? WHERE id = ?').run(delta, citizenA);
      db.close();
      await windowA.refreshMe();
    };

    // --- (4) Energi -30: di tengah roll angka BERGERAK turun ---
    await bumpEnergy(-30);
    await sleep(250);
    const midDown = shownEnergy(energyEl());
    check('(4) energi -30: di tengah roll angka sudah BERGERAK (70 < tampil < 100)',
      Number.isFinite(midDown) && midDown > energy0 - 30 && midDown < energy0, `tampil=${midDown}`);

    // --- (5) Roll selesai: teks akhir persis ---
    await sleep(1000);
    check('(5) setelah roll selesai: #energy-num = energi akhir persis',
      energyEl() && energyEl().textContent === (energy0 - 30) + '/' + cap0, `teks=${energyEl()?.textContent} (harap ${energy0 - 30}/${cap0})`);

    // --- (6) Energi +20: angka NAIK bergulir, lalu akhir persis ---
    await bumpEnergy(20);
    await sleep(250);
    const midUp = shownEnergy(energyEl());
    check('(6) energi +20: di tengah roll naik angka sudah BERGERAK (70 < tampil < 90)',
      Number.isFinite(midUp) && midUp > energy0 - 30 && midUp < energy0 - 10, `tampil=${midUp}`);
    await sleep(1000);
    check('(6) setelah roll naik selesai: #energy-num = energi akhir persis',
      energyEl() && energyEl().textContent === (energy0 - 10) + '/' + cap0, `teks=${energyEl()?.textContent} (harap ${energy0 - 10}/${cap0})`);

    // --- (7) prefers-reduced-motion: nilai akhir ditulis LANGSUNG ---
    const regB = await jarB(BASE + '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'energyroll-b@test.local', password: 'rahasia123', username: 'energy_roll_b' }),
    });
    check('daftar warga tes B berhasil', regB.status === 200, `status=${regB.status}`);
    const meB0 = await (await jarB(BASE + '/api/me')).json();
    const citizenB = meB0.citizen.id;
    const energyB0 = meB0.citizen.energy;
    const capB0 = meB0.citizen.energyCap;
    const bootB = await bootDom(jarB, true);
    domB = bootB.dom;
    const windowB = bootB.window;
    const documentB = bootB.document;
    const energyElB = () => documentB.querySelector('#energy-num');
    check('(7) reduced-motion: #energy-num = energi awal', energyElB() && energyElB().textContent === energyB0 + '/' + capB0, `teks=${energyElB()?.textContent} (harap ${energyB0}/${capB0})`);
    const dbB = new DatabaseSync(DB_PATH);
    dbB.exec('PRAGMA busy_timeout = 30000;');
    dbB.prepare('UPDATE citizens SET energy = energy + ? WHERE id = ?').run(-30, citizenB);
    dbB.close();
    await windowB.refreshMe();
    check('(7) reduced-motion: energi -30 langsung nilai akhir (tanpa roll)',
      energyElB() && energyElB().textContent === (energyB0 - 30) + '/' + capB0, `teks=${energyElB()?.textContent} (harap ${energyB0 - 30}/${capB0})`);
  } finally {
    stop();
    if (domA) domA.window.close();
    if (domB) domB.window.close();
  }

  console.log(`[energy-roll-dom] ${passed} lolos, ${failed} gagal`);
  if (failed) process.exitCode = 1;
}

main();
