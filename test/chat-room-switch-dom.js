// Parlementer — tes DOM ganti ruangan chat cepat (v8.0.97, item DP #121).
// Laporan Dieckmann #bug-reports + DNR #meja-bantuan 7 Des 2026 21:28–
// 21:31 WIB: "chat Partai/Parlemen kadang nyambung ke Global (ruang
// chat tercampur)". Akar: ROUTES.chat async — saat pengguna pindah
// ruangan selagi await-nya (unread/leaderboard/muat awal) masih berjalan,
// render lama lanjut jalan SESUDAH halaman ruangan baru tampil: innerHTML
// halaman lama menimpa halaman baru + polling ruangan lama ikut hidup
// (interval lama tidak tertangkap karena variabel chatTimer ditimpa),
// sehingga pesan ruangan lama masuk ke daftar ruangan baru.
// Fix: generasi navigasi chatGen (naik tiap route()) + renderChatRoom
// membuang hasil fetch ruangan lama + polling bocor mematikan diri sendiri.
// Membuktikan (jsdom + server sungguhan, fetch pertama sengaja dilambatkan
// 600 ms supaya balapan terjadi deterministik):
//   (1) buka Global, lalu pindah ke Indonesia selagi muat Global masih
//       menunggu — halaman akhir tetap OBROLAN INDONESIA, daftarnya hanya
//       berisi pesan Indonesia (bukan Global);
//   (2) sesudah satu siklus polling (5 dtk), daftar tetap bersih dari
//       pesan Global (tidak ada polling bocor ruangan lama).
// Jalankan: node test/chat-room-switch-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';

const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3577);
const DB_PATH = testDbPath('/tmp/parlementer-chat-switch.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.1.98';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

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

// Lambatkan SATU fetch chat pertama sesudah di-arm (simulasi jaringan
// lambat di HP — balapan antar-ruangan jadi deterministik, bukan untung2an).
let armDelay = false;
async function slowJarFetch(url, opts = {}) {
  const u = String(url);
  if (armDelay && (u.includes('/api/chat/unread') || u.includes('/api/chat-leaderboard'))) {
    armDelay = false;
    await sleep(600);
  }
  return jarFetch(url, opts);
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[chat-room-switch-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'chat-switch-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/api/world'); up = r.ok; } catch { await sleep(250); }
    }
    check('server menyala dan /api/world merespons', up);
    if (!up) { process.exitCode = 1; return; }
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.1.98', world.version === EXPECTED_VERSION, `version=${world.version}`);

    const reg = await jarFetch(BASE + '/api/auth/register', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'chatswitch@test.local', password: 'rahasia123', username: 'chat_switch' }),
    });
    check('daftar warga tes berhasil', reg.status === 200 && !!cookie, `status=${reg.status}`);
    const me = await (await jarFetch(BASE + '/api/me')).json();
    const citizenId = me.citizen.id;
    check('warga tes punya citizen id', !!citizenId, `citizen=${citizenId}`);

    // Benih: satu pesan unik per ruangan, langsung ke DB (hindari cooldown
    // chat 5 detik antar-post).
    const db = new DatabaseSync(DB_PATH);
    const now = Date.now();
    db.prepare('INSERT INTO chat_messages (room, citizen_id, content, article_id, party_id, created_at) VALUES (?,?,?,?,?,?)')
      .run('global', citizenId, 'PESAN-GLOBAL-UNIK-121', null, null, now - 60000);
    db.prepare('INSERT INTO chat_messages (room, citizen_id, content, article_id, party_id, created_at) VALUES (?,?,?,?,?,?)')
      .run('indonesia', citizenId, 'PESAN-INDONESIA-UNIK-121', null, null, now - 30000);
    db.close();
    check('dua pesan benih dibuat (global + indonesia)', true);

    const html = await (await fetch(BASE + '/')).text();
    const htmlNoFonts = html.replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/g, '')
      .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>\s*/g, '');
    dom = new JSDOM(htmlNoFonts, {
      url: BASE + '/',
 resources: 'usable', runScripts: 'dangerously', pretendToBeVisual: true,
      beforeParse(window) { window.fetch = slowJarFetch; },
    });
    const { window } = dom;
    const { document } = window;
    await new Promise((resolve) => {
      if (document.readyState === 'complete') resolve();
      else window.addEventListener('load', resolve);
      setTimeout(resolve, 5000);
    });
    await sleep(800); // boot + dashboard selesai
    check('aplikasi termuat di jsdom', !!document.querySelector('#page'));

    // ---- Balapan: buka Global (fetch-nya dilambatkan), lalu cepat pindah
    // ke Indonesia selagi muat Global masih menunggu. ----
    armDelay = true;
    window.location.hash = '#/chat';
    await sleep(100); // ROUTES.chat Global sudah mulai, tertahan di unread
    window.location.hash = '#/chat/indonesia';
    await sleep(1200); // muat Indonesia selesai cepat; muat Global yang lambat selesai ~600 ms
    const title = document.querySelector('.chat-title')?.textContent || '';
    const listText = document.querySelector('#chat-list')?.textContent || '';
    check('Judul halaman akhir = OBROLAN INDONESIA', title.includes('OBROLAN INDONESIA'), `title=${title.trim()}`);
    check('Daftar berisi pesan Indonesia', listText.includes('PESAN-INDONESIA-UNIK-121'));
    check('Daftar TIDAK berisi pesan Global (ruangan tidak tercampur)', !listText.includes('PESAN-GLOBAL-UNIK-121'), listText.includes('PESAN-GLOBAL-UNIK-121') ? 'pesan Global ikut tampil!' : '');

    // ---- Satu siklus polling (5 dtk): polling bocor ruangan lama akan
    // menumpuk pesan Global ke daftar Indonesia bila masih hidup. ----
    await sleep(6500);
    const listText2 = document.querySelector('#chat-list')?.textContent || '';
    const title2 = document.querySelector('.chat-title')?.textContent || '';
    check('Sesudah polling: judul tetap OBROLAN INDONESIA', title2.includes('OBROLAN INDONESIA'), `title=${title2.trim()}`);
    check('Sesudah polling: daftar tetap tanpa pesan Global', !listText2.includes('PESAN-GLOBAL-UNIK-121'), listText2.includes('PESAN-GLOBAL-UNIK-121') ? 'polling bocor menumpuk pesan Global!' : '');
    check('Sesudah polling: pesan Indonesia masih ada', listText2.includes('PESAN-INDONESIA-UNIK-121'));

    dom.window.close();
    dom = null;
  } finally {
    if (dom) { try { dom.window.close(); } catch {} }
    stop();
  }
  console.log(`\n[chat-room-switch-dom] ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : 0;
}

main();
