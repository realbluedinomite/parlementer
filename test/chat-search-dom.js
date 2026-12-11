// Parlementer — tes DOM cari pesan di chat & DM (v8.1.58, Lane 10).
// Ruangan chat dan thread DM selama ini tidak bisa dicari — pesan lama
// hanya bisa ditemukan dengan scroll manual. Kini ada kolom "🔍 Cari
// pesan..." di atas daftar: mengetik kata kunci menyaring pesan yang
// tampil (isi + nama pengirim, tanpa membedakan huruf besar/kecil),
// menyembunyikan pembatas tanggal yang harinya tidak punya pesan cocok,
// dan menampilkan hitungan hasil; pesan baru dari polling ikut tersaring
// selama pencarian aktif.
// Membuktikan di UI sungguhan (jsdom + server):
//   (1) VERSI: /api/world melaporkan 8.1.58;
//   (2) index.html memuat chat-search.min.js ber-?v=8.1.98;
//   (3) chat: kolom cari muncul di atas #chat-list; cari "apel" → 2 dari
//       4 pesan terlihat + status "2 dari 4 pesan cocok"; "APEL" sama
//       (tanpa membedakan huruf); "zzz" → 0 terlihat + status "Tidak ada
//       pesan yang cocok"; tombol ✕ Bersihkan mengembalikan 4 pesan;
//   (4) cari nama pengirim ("cari_dua") → 3 pesan warga itu terlihat;
//   (5) cari "mangga" (hanya pesan kemarin) → pembatas "Hari ini"
//       tersembunyi, hanya "Kemarin" yang terlihat;
//   (6) polling: pesan baru yang cocok ("apel kuning") muncul walau
//       pencarian "apel" masih aktif (2 → 3 terlihat);
//   (7) DM: cari "apel" di thread → 1 dari 2 pesan terlihat;
//   (8) CSS: aturan .chat-search-row ada di style.css.
// Jalankan: flock /tmp/parl-test.lock node test/chat-search-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3594);
const DB_PATH = testDbPath('/tmp/parlementer-chat-search-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.1.98';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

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
const jarFetch = makeJar();
const jarFetch2 = makeJar();

// Pukul 20:00 lokal N hari lalu — aman dari batas tengah malam.
const atDay = (daysAgo) => {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  d.setHours(20, 0, 0, 0);
  return d.getTime();
};

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[chat-search-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'chat-search-dom-test-secret' },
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
    if (!up) { console.log('[chat-search-dom] server tidak menyala'); process.exitCode = 1; return; }

    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.1.98', world.version === EXPECTED_VERSION, `version=${world.version}`);

    const indexHtml = await (await fetch(BASE + '/')).text();
    check('index.html: chat-search.min.js ber-?v=8.1.98', indexHtml.includes('/js/chat-search.min.js?v=8.1.98'));

    const reg = await jarFetch(BASE + '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'cari1@test.local', password: 'rahasia123', username: 'cari_satu' }),
    });
    check('daftar warga tes 1 berhasil', reg.status === 200, `status=${reg.status}`);
    const me = await (await jarFetch(BASE + '/api/me')).json();
    const citizenId = me.citizen.id;
    const reg2 = await jarFetch2(BASE + '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'cari2@test.local', password: 'rahasia123', username: 'cari_dua' }),
    });
    check('daftar warga tes 2 berhasil', reg2.status === 200, `status=${reg2.status}`);
    const me2 = await (await jarFetch2(BASE + '/api/me')).json();
    const citizen2 = me2.citizen.id;
    check('warga tes punya citizen id', !!citizenId && !!citizen2, `c1=${citizenId} c2=${citizen2}`);

    const t1 = atDay(1);
    // Basis "hari ini" di MASA LALU (bukan Date.now() + offset ke depan):
    // pesan seed dengan created_at di masa depan membuat chatSince
    // melampaui Date.now() — pesan baru via API (created_at = sekarang)
    // lalu tidak pernah kembali lewat ?since= saat polling (jebakan yang
    // sama membuat cek polling chat-date-divider-dom.js lolos hampa:
    // ia hanya menghitung pembatas, bukan pesan barunya).
    const t0 = Date.now() - 120000;

    const htmlNoFonts = indexHtml
      .replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/g, '')
      .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>\s*/g, '');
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

    // [A] Chat global: seed 4 pesan (1 kemarin + 3 hari ini), lalu cari.
    window.location.hash = '#/chat';
    window.route();
    await sleep(1200);
    // Seed langsung ke DB SETELAH rute (pola chat-date-divider-dom.js).
    const db = new DatabaseSync(DB_PATH);
    db.exec('PRAGMA busy_timeout = 30000;');
    const ins = db.prepare('INSERT INTO chat_messages (citizen_id, room, content, created_at) VALUES (?,?,?,?)');
    ins.run(citizen2, 'global', 'mangga manis kemarin', t1);
    ins.run(citizen2, 'global', 'apel merah di pasar', t0);
    ins.run(citizen2, 'global', 'pisang goreng enak', t0 + 30000);
    ins.run(citizenId, 'global', 'apel hijau segar', t0 + 60000);
    db.close();
    for (let i = 0; i < 8 && !document.querySelectorAll('.msg-name').length; i++) {
      await window.renderChatRoom('global');
      await sleep(300);
    }
    const chatList = document.querySelector('#chat-list');
    check('halaman chat tampil (daftar #chat-list ada)', !!chatList);
    const msgs = [...(chatList?.querySelectorAll('.msg') || [])];
    check('chat: 4 pesan tampil sebelum mencari', msgs.length === 4, `n=${msgs.length}`);
    // Kolom cari dipasang modul chat-search.js via MutationObserver.
    let searchInput = null;
    for (let i = 0; i < 20 && !searchInput; i++) {
      searchInput = document.querySelector('.chat-search');
      if (!searchInput) await sleep(250);
    }
    check('chat: kolom cari .chat-search muncul di atas daftar', !!searchInput);
    const searchRow = document.querySelector('.chat-search-row');
    check('chat: baris cari tepat sebelum #chat-list', searchRow?.nextElementSibling?.id === 'chat-list');
    const statusEl = document.querySelector('.chat-search-status');
    const clearBtn = document.querySelector('.chat-search-clear');
    const visibleMsgs = () => [...chatList.querySelectorAll('.msg')].filter((m) => m.style.display !== 'none');
    const visibleDividers = () => [...chatList.querySelectorAll('.msg-date')].filter((d) => d.style.display !== 'none').map((d) => d.textContent.trim());
    const typeQuery = async (q) => {
      searchInput.value = q;
      searchInput.dispatchEvent(new window.Event('input', { bubbles: true }));
      await sleep(150);
    };

    await typeQuery('apel');
    check('chat: cari "apel" → 2 pesan terlihat', visibleMsgs().length === 2, `n=${visibleMsgs().length}`);
    check('chat: status "2 dari 4 pesan cocok"', statusEl.textContent.trim() === '2 dari 4 pesan cocok', JSON.stringify(statusEl.textContent.trim()));
    await typeQuery('APEL');
    check('chat: cari "APEL" sama (tanpa membedakan huruf)', visibleMsgs().length === 2, `n=${visibleMsgs().length}`);
    await typeQuery('zzz');
    check('chat: cari "zzz" → 0 pesan terlihat', visibleMsgs().length === 0, `n=${visibleMsgs().length}`);
    check('chat: status "Tidak ada pesan yang cocok"', statusEl.textContent.trim() === 'Tidak ada pesan yang cocok', JSON.stringify(statusEl.textContent.trim()));
    clearBtn.click();
    await sleep(150);
    check('chat: tombol ✕ Bersihkan mengembalikan 4 pesan', visibleMsgs().length === 4, `n=${visibleMsgs().length}`);
    check('chat: status kosong sesudah dibersihkan', statusEl.textContent.trim() === '', JSON.stringify(statusEl.textContent.trim()));

    // [B] Cari nama pengirim.
    await typeQuery('cari_dua');
    check('chat: cari nama pengirim "cari_dua" → 3 pesan warga itu', visibleMsgs().length === 3, `n=${visibleMsgs().length}`);
    await typeQuery('');
    check('chat: query kosong mengembalikan 4 pesan', visibleMsgs().length === 4, `n=${visibleMsgs().length}`);

    // [C] Pembatas tanggal ikut tersaring: "mangga" hanya ada kemarin.
    await typeQuery('mangga');
    check('chat: cari "mangga" → 1 pesan terlihat', visibleMsgs().length === 1, `n=${visibleMsgs().length}`);
    check('chat: hanya pembatas "Kemarin" yang terlihat', JSON.stringify(visibleDividers()) === JSON.stringify(['Kemarin']), JSON.stringify(visibleDividers()));
    await typeQuery('');

    // [D] Polling: pesan baru yang cocok muncul walau pencarian aktif.
    await typeQuery('apel');
    const postNew = await jarFetch2(BASE + '/api/chat/global', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: 'apel kuning manis' }),
    });
    check('warga kedua mengirim pesan baru "apel kuning"', postNew.status === 200, `status=${postNew.status}`);
    await window.renderChatRoom('global');
    await sleep(400);
    check('polling: pencarian "apel" kini 3 pesan terlihat', visibleMsgs().length === 3, `n=${visibleMsgs().length}`);
    check('polling: status "3 dari 5 pesan cocok"', statusEl.textContent.trim() === '3 dari 5 pesan cocok', JSON.stringify(statusEl.textContent.trim()));
    await typeQuery('');

    // [E] DM: cari di thread.
    const db2 = new DatabaseSync(DB_PATH);
    db2.exec('PRAGMA busy_timeout = 30000;');
    const insDm = db2.prepare('INSERT INTO dms (from_id, to_id, content, created_at) VALUES (?,?,?,?)');
    insDm.run(citizen2, citizenId, 'rapat besok pagi', t0);
    insDm.run(citizen2, citizenId, 'apel untuk sarapan', t0 + 30000);
    db2.close();
    window.location.hash = '#/messages/' + citizen2;
    window.route();
    await sleep(1200);
    const dmList = document.querySelector('#dm-list');
    check('halaman DM tampil (daftar #dm-list ada)', !!dmList);
    let dmSearch = null;
    for (let i = 0; i < 20 && !dmSearch; i++) {
      dmSearch = document.querySelector('.chat-search');
      if (!dmSearch) await sleep(250);
    }
    check('DM: kolom cari muncul di thread', !!dmSearch);
    const dmVisible = () => [...dmList.querySelectorAll('.msg')].filter((m) => m.style.display !== 'none');
    check('DM: 2 pesan tampil sebelum mencari', dmVisible().length === 2, `n=${dmVisible().length}`);
    dmSearch.value = 'apel';
    dmSearch.dispatchEvent(new window.Event('input', { bubbles: true }));
    await sleep(150);
    check('DM: cari "apel" → 1 pesan terlihat', dmVisible().length === 1, `n=${dmVisible().length}`);
    const dmStatus = document.querySelector('.chat-search-status');
    check('DM: status "1 dari 2 pesan cocok"', dmStatus.textContent.trim() === '1 dari 2 pesan cocok', JSON.stringify(dmStatus.textContent.trim()));

    // [F] CSS: aturan baris cari ada.
    const cssText = await (await fetch(BASE + '/css/style.css')).text();
    check('CSS: aturan .chat-search-row ada', cssText.includes('.chat-search-row'));

    dom.window.close();
    console.log(`\n[chat-search-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
    process.exitCode = failed ? 1 : 0;
  } finally {
    try { dom?.window.close(); } catch {}
    stop();
  }
}

main().catch((e) => { console.error('[chat-search-dom] ERROR:', e); process.exit(1); });
