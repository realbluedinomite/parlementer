// Parlementer — tes DOM badge berdenyut saat ada yang belum dibaca
// (v8.1.36, Lane 13).
// Poles Visual & Motion: lencana angka di ikon HUD selama ini diam saja,
// jadi notifikasi/DM baru mudah terlewat. Kini lencana berdenyut lembut
// (scale 1 -> 1.18, 1,6 dtk, infinite) selama ada yang belum dibaca —
// notifikasi, chat/DM, CS — dan peti harian yang belum diklaim. Denyut
// berhenti saat sudah dibaca/diklaim (kelas badge-pulse dicabut JS).
// Membuktikan (di jsdom + server sungguhan):
//   (1) /api/world melaporkan versi 8.1.98;
//   (2) CSS: @keyframes badgePulse (scale 1 -> 1.18) + aturan
//       .badge.badge-pulse (animasi 1.6s ease-in-out infinite) +
//       prefers-reduced-motion mematikan animasi .badge.badge-pulse;
//   (3) aset min yang disajikan server sudah segar (style.min.css memuat
//       'badgePulse', app.min.js memuat 'badge-pulse' — tanpa
//       npm run build, tes ini gagal);
//   (4) warga A (3 notifikasi belum dibaca — sambutan daftar + notifikasi
//       'Pesan baru' dari DM + 1 sisipan uji — dan 1 DM belum dibaca):
//       #badge-notif tampil '3' + berdenyut, #badge-chat + #badge-chat2
//       tampil '1' + berdenyut, #badge-crate tampil '1' + berdenyut
//       (peti harian belum diklaim);
//   (5) warga A: #badge-cs tersembunyi + TIDAK berdenyut (0 balasan CS
//       belum dibaca — updateCsBadge() dipanggil langsung, cabang n=0);
//   (6) kontrol negatif warga C (semua sudah dibaca, 0 DM): #badge-notif,
//       #badge-chat, #badge-chat2 tersembunyi + TIDAK berdenyut.
// Catatan jujur: jsdom tidak menjalankan animasi sungguhan, jadi "denyut"
// dibuktikan lewat nilai CSS-nya (durasi + keyframes) dan lewat ada /
// tidaknya kelas badge-pulse di tiap keadaan. Periksa visual akhir di HP.
// Jalankan: node test/badge-pulse-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3592);
const DB_PATH = testDbPath('/tmp/parlementer-badge-pulse-dom.db');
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
const jarC = makeJar();

async function waitFor(fn, timeoutMs = 15000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const v = fn();
    if (v) return v;
    await sleep(100);
  }
  return fn();
}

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

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[badge-pulse-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'badge-pulse-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let domA = null;
  let domC = null;

  try {
    let up = false;
    for (let i = 0; i < 120 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[badge-pulse-dom] server tidak menyala'); process.exitCode = 1; return; }

    const world = await (await fetch(BASE + '/api/world')).json();
    check(`API /api/world: versi ${EXPECTED_VERSION}`, world.version === EXPECTED_VERSION, `version=${world.version}`);

    // --- Daftar 3 warga tes ---
    const regA = await jarA(BASE + '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'badgepulse-a@test.local', password: 'rahasia123', username: 'badge_pulse_a' }),
    });
    check('daftar warga tes A berhasil', regA.status === 200, `status=${regA.status}`);
    const meA0 = await (await jarA(BASE + '/api/me')).json();
    const citizenA = meA0.citizen.id;
    const regB = await jarB(BASE + '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'badgepulse-b@test.local', password: 'rahasia123', username: 'badge_pulse_b' }),
    });
    check('daftar warga tes B berhasil', regB.status === 200, `status=${regB.status}`);
    const regC = await jarC(BASE + '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'badgepulse-c@test.local', password: 'rahasia123', username: 'badge_pulse_c' }),
    });
    check('daftar warga tes C berhasil', regC.status === 200, `status=${regC.status}`);
    check('warga tes punya citizen id', !!citizenA, `cA=${citizenA}`);

    // --- (4) Siapkan keadaan A: 1 DM dari B + 1 notifikasi di DB ---
    const dm = await jarB(BASE + '/api/dms/' + citizenA, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: 'Halo A, ini DM uji denyut badge' }),
    });
    check('B mengirim 1 DM ke A', dm.status === 200, `status=${dm.status}`);
    // Baseline SEBELUM sisipan uji: daftar memberi A notifikasi sambutan
    // ('Selamat datang di Parlementer!', api-core.js) + DM dari B memberi
    // notifikasi 'Pesan baru' (api-civic.js) — jadi sudah 2 belum dibaca.
    const meApre = await (await jarA(BASE + '/api/me')).json();
    check('A: baseline /api/me unread = 2 (sambutan + notifikasi DM)', meApre.unread === 2, `unread=${meApre.unread}`);
    const db = new DatabaseSync(DB_PATH);
    db.exec('PRAGMA busy_timeout = 30000;');
    db.prepare('INSERT INTO notifications (citizen_id, category, title, content, created_at) VALUES (?,?,?,?,?)')
      .run(citizenA, 'SISTEM', 'Uji Denyut', 'Notifikasi uji badge berdenyut.', Date.now());
    db.close();
    const meA = await (await jarA(BASE + '/api/me')).json();
    check('A: /api/me unread = baseline + 1 (notifikasi uji)', meA.unread === meApre.unread + 1, `unread=${meA.unread}`);
    check('A: /api/me unreadDm = 1 (DM)', meA.unreadDm === 1, `unreadDm=${meA.unreadDm}`);

    // --- (2) CSS sumber: keyframes + aturan + reduced-motion ---
    const css = fs.readFileSync(new URL('../public/css/style.css', import.meta.url), 'utf8');
    check('CSS: keyframes badgePulse ada (scale 1 -> 1.18)',
      css.includes('@keyframes badgePulse') && css.includes('transform: scale(1);') && css.includes('transform: scale(1.18);'));
    check('CSS: aturan .badge.badge-pulse ada (animasi 1.6s ease-in-out infinite)',
      css.includes('.badge.badge-pulse { animation: badgePulse 1.6s ease-in-out infinite; }'));
    const rm = css.match(/@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?)\n\}/g) || [];
    const rmAll = rm.join('\n');
    check('CSS: reduced-motion mematikan animasi .badge.badge-pulse',
      rmAll.includes('.badge.badge-pulse { animation: none; }'));

    // --- (3) Aset min yang disajikan server sudah segar dari sumber ---
    const cssMin = await (await fetch(BASE + '/css/style.min.css')).text();
    check("aset sajian: style.min.css memuat 'badgePulse' (build segar)",
      cssMin.includes('badgePulse'));
    const appMin = await (await fetch(BASE + '/js/app.min.js')).text();
    check("aset sajian: app.min.js memuat 'badge-pulse' (build segar)",
      appMin.includes('badge-pulse'));

    // --- (4) Boot sebagai A: badge tampil + berdenyut ---
    const bootA = await bootDom(jarA);
    domA = bootA.dom;
    const windowA = bootA.window;
    const documentA = bootA.document;
    check('aplikasi tampil setelah boot A (login lewat cookie)', documentA.querySelector('#app').hidden === false);
    const badge = (id) => documentA.querySelector(id);
    const notif = badge('#badge-notif');
    check('(4) #badge-notif tampil', notif && !notif.hidden, `hidden=${notif?.hidden}`);
    check("(4) #badge-notif teks = jumlah belum dibaca", notif && notif.textContent === String(meA.unread), `teks=${notif?.textContent} (unread=${meA.unread})`);
    check('(4) #badge-notif BERDENYUT (kelas badge-pulse)', notif && notif.classList.contains('badge-pulse'));
    const chat = badge('#badge-chat');
    check('(4) #badge-chat tampil', chat && !chat.hidden, `hidden=${chat?.hidden}`);
    check("(4) #badge-chat teks '1'", chat && chat.textContent === '1', `teks=${chat?.textContent}`);
    check('(4) #badge-chat BERDENYUT (kelas badge-pulse)', chat && chat.classList.contains('badge-pulse'));
    const chat2 = badge('#badge-chat2');
    check('(4) #badge-chat2 tampil', chat2 && !chat2.hidden, `hidden=${chat2?.hidden}`);
    check('(4) #badge-chat2 BERDENYUT (kelas badge-pulse)', chat2 && chat2.classList.contains('badge-pulse'));
    const crate = badge('#badge-crate');
    check('(4) #badge-crate tampil (peti belum diklaim)', crate && !crate.hidden, `hidden=${crate?.hidden}`);
    check("(4) #badge-crate teks '1'", crate && crate.textContent === '1', `teks=${crate?.textContent}`);
    check('(4) #badge-crate BERDENYUT (kelas badge-pulse)', crate && crate.classList.contains('badge-pulse'));

    // --- (5) A: badge CS 0 belum dibaca -> tersembunyi + tidak berdenyut ---
    check('fungsi updateCsBadge tersedia di window', typeof windowA.updateCsBadge === 'function');
    if (typeof windowA.updateCsBadge === 'function') {
      await windowA.updateCsBadge();
      await sleep(200);
    }
    const cs = badge('#badge-cs');
    check('(5) #badge-cs tersembunyi (0 belum dibaca)', cs && cs.hidden, `hidden=${cs?.hidden}`);
    check('(5) #badge-cs TIDAK berdenyut (cabang n=0)', cs && !cs.classList.contains('badge-pulse'));

    // --- (6) Kontrol negatif C: tandai semua sudah dibaca, lalu boot ---
    const readN = await jarC(BASE + '/api/notifications/read', { method: 'POST' });
    check('C: tandai notifikasi sudah dibaca', readN.status === 200, `status=${readN.status}`);
    const readAnn = await jarC(BASE + '/api/announcements/read', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ all: true }),
    });
    check('C: tandai pengumuman sudah dibaca', readAnn.status === 200, `status=${readAnn.status}`);
    const meC = await (await jarC(BASE + '/api/me')).json();
    check('C: /api/me unread = 0', meC.unread === 0, `unread=${meC.unread}`);
    check('C: /api/me unreadDm = 0', meC.unreadDm === 0, `unreadDm=${meC.unreadDm}`);
    const bootC = await bootDom(jarC);
    domC = bootC.dom;
    const documentC = bootC.document;
    check('aplikasi tampil setelah boot C (login lewat cookie)', documentC.querySelector('#app').hidden === false);
    const notifC = documentC.querySelector('#badge-notif');
    check('(6) C: #badge-notif tersembunyi (0 belum dibaca)', notifC && notifC.hidden, `hidden=${notifC?.hidden}`);
    check('(6) C: #badge-notif TIDAK berdenyut', notifC && !notifC.classList.contains('badge-pulse'));
    const chatC = documentC.querySelector('#badge-chat');
    check('(6) C: #badge-chat tersembunyi (0 DM)', chatC && chatC.hidden, `hidden=${chatC?.hidden}`);
    check('(6) C: #badge-chat TIDAK berdenyut', chatC && !chatC.classList.contains('badge-pulse'));
    const chat2C = documentC.querySelector('#badge-chat2');
    check('(6) C: #badge-chat2 tersembunyi (0 DM)', chat2C && chat2C.hidden, `hidden=${chat2C?.hidden}`);
    check('(6) C: #badge-chat2 TIDAK berdenyut', chat2C && !chat2C.classList.contains('badge-pulse'));
  } finally {
    stop();
    if (domA) domA.window.close();
    if (domC) domC.window.close();
  }

  console.log(`[badge-pulse-dom] ${passed} lolos, ${failed} gagal`);
  if (failed) process.exitCode = 1;
}

main();
