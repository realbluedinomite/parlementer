// Parlementer — tes DOM bar energi berdenyut lembut saat energi penuh
// (v8.1.79, Lane 13).
// Poles Visual & Motion: toast "Energi penuh!" hanya muncul SEKALI per
// siklus pengisian (updateEnergyHud), jadi saat energi sudah penuh tidak
// ada lagi penanda visual yang menetap — padahal pemain yang kembali
// dari kerja/makan tidak tahu energinya sudah siap dipakai lagi. Kini
// renderHUD memasang kelas is-full di #energy-bar selama energi >= cap,
// dan CSS menghidupkan denyut lembut (keyframes energyFullPulse,
// brightness 1 → 1,45, 1,6 dtk) pada segmen yang terisi. Kelas dilepas
// begitu energi terpakai lagi. Hormati prefers-reduced-motion: denyut
// dimatikan di blok media query (kelas is-full tetap dipasang, tanpa
// animasi).
// Membuktikan (di jsdom + server sungguhan):
//   (1) /api/world melaporkan versi 8.1.98;
//   (2) aset min yang disajikan server sudah segar (app.min.js memuat
//       'is-full' + style.min.css memuat 'energyFullPulse' — tanpa
//       npm run build, tes ini gagal);
//   (3) warga A (energi = cap): setelah boot, #energy-bar punya kelas
//       is-full;
//   (4) energi -30 lewat DB + refreshMe() -> kelas is-full HILANG;
//   (5) energi +30 (kembali penuh) + refreshMe() -> kelas is-full
//       MUNCUL lagi;
//   (6) style.css sumber memuat @keyframes energyFullPulse + aturan
//       reduced-motion yang mematikan denyutnya.
// Catatan jujur: jsdom tidak menjalankan animasi CSS sungguhan, jadi
// "berdenyut" dibuktikan lewat kelas is-full + keberadaan keyframes di
// CSS sumber; periksa visual akhir di HP.
// Jalankan: node test/energy-full-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3597);
const DB_PATH = testDbPath('/tmp/parlementer-energy-full-dom.db');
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

  console.log('[energy-full-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'energy-full-dom-test-secret' },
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
    if (!up) { console.log('[energy-full-dom] server tidak menyala'); process.exitCode = 1; return; }

    const world = await (await fetch(BASE + '/api/world')).json();
    check(`API /api/world: versi ${EXPECTED_VERSION}`, world.version === EXPECTED_VERSION, `version=${world.version}`);

    // --- Daftar warga tes A ---
    const regA = await jarA(BASE + '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'energyfull-a@test.local', password: 'rahasia123', username: 'energy_full_a' }),
    });
    check('daftar warga tes A berhasil', regA.status === 200, `status=${regA.status}`);
    const meA0 = await (await jarA(BASE + '/api/me')).json();
    const citizenA = meA0.citizen.id;
    const cap0 = meA0.citizen.energyCap;
    check('warga tes punya citizen id + cap energi', !!citizenA && typeof cap0 === 'number', `cA=${citizenA} cap0=${cap0}`);
    // Pastikan energi penuh sebelum boot (bila pendaftaran tidak 100%).
    const setEnergy = (val) => {
      const db = new DatabaseSync(DB_PATH);
      db.exec('PRAGMA busy_timeout = 30000;');
      db.prepare('UPDATE citizens SET energy = ? WHERE id = ?').run(val, citizenA);
      db.close();
    };
    setEnergy(cap0);

    // --- (2) Aset min yang disajikan server sudah segar dari sumber ---
    const appMin = await (await fetch(BASE + '/js/app.min.js')).text();
    check("aset sajian: app.min.js memuat 'is-full' (build segar)",
      appMin.includes('is-full'));
    const styleMin = await (await fetch(BASE + '/css/style.min.css')).text();
    check("aset sajian: style.min.css memuat 'energyFullPulse' (build segar)",
      styleMin.includes('energyFullPulse'));

    // --- (3) Boot sebagai A (energi penuh): #energy-bar.is-full ---
    const bootA = await bootDom(jarA);
    domA = bootA.dom;
    const windowA = bootA.window;
    const documentA = bootA.document;
    check('aplikasi tampil setelah boot A (login lewat cookie)', documentA.querySelector('#app').hidden === false);
    const barEl = () => documentA.querySelector('#energy-bar');
    check('(3) #energy-bar ada', !!barEl());
    check('(3) energi penuh: #energy-bar punya kelas is-full',
      barEl() && barEl().classList.contains('is-full'));
    check('fungsi refreshMe tersedia di window', typeof windowA.refreshMe === 'function');

    const bumpEnergy = async (delta) => {
      const db = new DatabaseSync(DB_PATH);
      db.exec('PRAGMA busy_timeout = 30000;');
      db.prepare('UPDATE citizens SET energy = energy + ? WHERE id = ?').run(delta, citizenA);
      db.close();
      await windowA.refreshMe();
      await sleep(100);
    };

    // --- (4) Energi -30: kelas is-full HILANG ---
    await bumpEnergy(-30);
    check('(4) energi -30: #energy-bar TIDAK lagi is-full',
      barEl() && !barEl().classList.contains('is-full'));

    // --- (5) Energi +30 (kembali penuh): kelas is-full MUNCUL lagi ---
    await bumpEnergy(30);
    check('(5) energi kembali penuh: #energy-bar is-full lagi',
      barEl() && barEl().classList.contains('is-full'));

    // --- (6) CSS sumber: keyframes + reduced-motion ---
    const css = fs.readFileSync(new URL('../public/css/style.css', import.meta.url), 'utf8');
    check('(6) style.css memuat @keyframes energyFullPulse',
      /@keyframes energyFullPulse\s*\{[^}]*brightness\(1\)[^}]*\}[^}]*brightness\(1\.45\)/.test(css));
    check('(6) style.css: .energy-bar.is-full .energy-segs i.on memakai animasi energyFullPulse',
      /\.energy-bar\.is-full \.energy-segs i\.on\s*\{[^}]*animation:\s*energyFullPulse 1\.6s ease-in-out infinite/.test(css));
    const rm = css.match(/@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?)\n\}/g) || [];
    const rmAll = rm.join('\n');
    check('(6) reduced-motion: denyut bar energi penuh dimatikan',
      rmAll.includes('.energy-bar.is-full .energy-segs i.on { animation: none; }'));
  } finally {
    stop();
    if (domA) domA.window.close();
  }

  console.log(`[energy-full-dom] ${passed} lolos, ${failed} gagal`);
  if (failed) process.exitCode = 1;
}

main();
