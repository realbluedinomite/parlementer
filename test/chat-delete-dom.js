// Parlementer — tes DOM hapus pesan sendiri di chat & DM (v8.1.92, Lane 10).
// Tombol 🗑️ di tiap pesan SENDIRI menghapusnya (server + DOM):
//   (1) VERSI: /api/world melaporkan 8.1.92;
//   (2) chat global: pesan sendiri punya tombol [data-delete-msg] di
//       .msg-actions; pesan orang lain TIDAK punya;
//   (3) klik hapus (confirm ya) → DELETE /api/chat/messages/:id → elemen
//       hilang dari DOM + toast "Pesan dihapus." + pesan hilang dari API;
//   (4) klik hapus lalu batal (confirm tidak) → pesan tetap tampil;
//   (5) API: hapus pesan orang lain → 403; hapus pesan tak ada → 404;
//       hapus pesan yang sudah dilaporkan → 200 + laporannya ikut hilang
//       (FK chat_reports tanpa ON DELETE CASCADE);
//   (6) DM: thread #/messages/:id — DM sendiri punya [data-delete-dm],
//       DM lawan TIDAK; klik hapus → hilang dari DOM + API; hapus DM
//       lawan via API → 403;
//   (7) DM polling: DM sendiri yang baru masuk ikut punya tombol hapus;
//   (8) panduan: entri sosial-28 ada, total 278.
// Jalankan: flock /tmp/parl-test.lock node test/chat-delete-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3586);
const DB_PATH = testDbPath('/tmp/parlementer-chat-delete-dom.db');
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

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[chat-delete-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'chat-delete-dom-test-secret' },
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
    if (!up) { console.log('[chat-delete-dom] server tidak menyala'); process.exitCode = 1; return; }

    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.1.98', world.version === EXPECTED_VERSION, `version=${world.version}`);

    const reg = await jarFetch(BASE + '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'del1@test.local', password: 'rahasia123', username: 'chat_del_a' }),
    });
    check('daftar warga tes 1 berhasil', reg.status === 200, `status=${reg.status}`);
    const me = await (await jarFetch(BASE + '/api/me')).json();
    const citizenId = me.citizen.id;
    const reg2 = await jarFetch2(BASE + '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'del2@test.local', password: 'rahasia123', username: 'chat_del_b' }),
    });
    check('daftar warga tes 2 berhasil', reg2.status === 200, `status=${reg2.status}`);
    const me2 = await (await jarFetch2(BASE + '/api/me')).json();
    const citizen2 = me2.citizen.id;
    check('warga tes punya citizen id', !!citizenId && !!citizen2, `c1=${citizenId} c2=${citizen2}`);

    const html = await (await fetch(BASE + '/')).text();
    const htmlNoFonts = html.replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/g, '')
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
    check('fungsi renderChatRoom tersedia di window', typeof window.renderChatRoom === 'function');
    check('fungsi bindDmDeleteButtons tersedia di window', typeof window.bindDmDeleteButtons === 'function');
    // jsdom: confirm() bawaan mengembalikan false — stub eksplisit supaya
    // klik hapus bisa diuji dua arah (ya / batal).
    window.confirm = () => true;
    const toastText = () => document.querySelector('#toast')?.textContent || '';

    // [A] Chat global: 3 pesan — A, B, A. Hanya pesan A punya tombol hapus.
    window.location.hash = '#/chat';
    window.route();
    await sleep(800);
    const db = new DatabaseSync(DB_PATH);
    const ins = db.prepare('INSERT INTO chat_messages (citizen_id, room, content, created_at) VALUES (?,?,?,?)');
    const base = Date.now() - 300000;
    const idA1 = Number(ins.run(citizenId, 'global', 'pesan hapus satu', base).lastInsertRowid);
    const idB1 = Number(ins.run(citizen2, 'global', 'pesan orang lain', base + 30000).lastInsertRowid);
    const idA2 = Number(ins.run(citizenId, 'global', 'pesan hapus dua', base + 120000).lastInsertRowid);
    check('3 pesan chat tersisip ke DB', idA1 > 0 && idB1 > 0 && idA2 > 0, `ids=${idA1},${idB1},${idA2}`);
    await window.renderChatRoom('global');
    const msgs = [...document.querySelectorAll('#chat-list .msg')];
    check('chat: 3 pesan tampil', msgs.length === 3, `n=${msgs.length}`);
    const delBtns = [...document.querySelectorAll('#chat-list [data-delete-msg]')];
    check('chat: hanya 2 pesan sendiri punya tombol hapus', delBtns.length === 2, `n=${delBtns.length}`);
    check('chat: tombol hapus di dalam .msg-actions + berlabel', delBtns.every((b) => b.closest('.msg-actions') && b.getAttribute('aria-label') === 'Hapus pesan'));
    check('chat: pesan orang lain tanpa tombol hapus', msgs.length === 3 && !msgs[1].querySelector('[data-delete-msg]'));

    // [B] Klik hapus pesan pertama A (confirm ya) → hilang dari DOM + API.
    delBtns[0].click();
    await sleep(300);
    const msgsAfter = [...document.querySelectorAll('#chat-list .msg')];
    check('chat: klik hapus menghapus elemen dari DOM', msgsAfter.length === 2, `n=${msgsAfter.length}`);
    check('chat: toast "Pesan dihapus." tampil', toastText() === 'Pesan dihapus.', JSON.stringify(toastText()));
    const chatApi = await (await jarFetch(BASE + '/api/chat/global')).json();
    check('chat: pesan terhapus hilang dari API', !chatApi.messages.some((m) => m.id === idA1), `n=${chatApi.messages.length}`);
    check('chat: pesan lain tetap ada di API', chatApi.messages.some((m) => m.id === idB1) && chatApi.messages.some((m) => m.id === idA2));
    const goneRow = db.prepare('SELECT id FROM chat_messages WHERE id = ?').get(idA1);
    check('chat: baris pesan terhapus hilang dari DB', !goneRow);

    // [C] Klik hapus lalu batal (confirm tidak) → pesan tetap tampil.
    window.confirm = () => false;
    const delBtns2 = [...document.querySelectorAll('#chat-list [data-delete-msg]')];
    check('chat: 1 tombol hapus tersisa (pesan A kedua)', delBtns2.length === 1, `n=${delBtns2.length}`);
    delBtns2[0].click();
    await sleep(300);
    const msgsKept = [...document.querySelectorAll('#chat-list .msg')];
    check('chat: batal hapus → pesan tetap tampil', msgsKept.length === 2, `n=${msgsKept.length}`);
    window.confirm = () => true;

    // [D] API: hapus pesan orang lain → 403; pesan tak ada → 404.
    const delOther = await jarFetch(BASE + '/api/chat/messages/' + idB1, { method: 'DELETE' });
    check('API chat: hapus pesan orang lain → 403', delOther.status === 403, `status=${delOther.status}`);
    const delMissing = await jarFetch(BASE + '/api/chat/messages/999999', { method: 'DELETE' });
    check('API chat: hapus pesan tak ada → 404', delMissing.status === 404, `status=${delMissing.status}`);

    // [E] Pesan yang sudah dilaporkan tetap bisa dihapus penulisnya;
    // laporan ikut hilang (bukan error FK 500).
    const rep = await jarFetch2(BASE + '/api/chat/report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message_id: idA2, reason: 'Spam', details: '' }),
    });
    check('B melaporkan pesan A kedua', rep.status === 200, `status=${rep.status}`);
    const repCount = db.prepare('SELECT COUNT(*) AS n FROM chat_reports WHERE message_id = ?').get(idA2);
    check('laporan tercatat di DB', Number(repCount.n) === 1, `n=${repCount.n}`);
    const delReported = await jarFetch(BASE + '/api/chat/messages/' + idA2, { method: 'DELETE' });
    check('API chat: hapus pesan yang dilaporkan → 200', delReported.status === 200, `status=${delReported.status}`);
    const repCountAfter = db.prepare('SELECT COUNT(*) AS n FROM chat_reports WHERE message_id = ?').get(idA2);
    check('laporan pesan terhapus ikut hilang', Number(repCountAfter.n) === 0, `n=${repCountAfter.n}`);
    db.close();

    // [F] DM: B mengirim 2 DM ke A, A mengirim 1 DM ke B — hanya DM A
    // yang punya tombol hapus; klik hapus → hilang dari DOM + API.
    const scheduledIntervals = [];
    const origSetInterval = window.setInterval.bind(window);
    window.setInterval = (fn, ms, ...args) => {
      const id = origSetInterval(fn, ms, ...args);
      scheduledIntervals.push({ id, ms });
      return id;
    };
    const dm1 = await jarFetch2(BASE + '/api/dms/' + citizenId, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: 'DM hapus lawan satu' }) });
    check('B mengirim DM 1 ke A', dm1.status === 200, `status=${dm1.status}`);
    await sleep(15);
    const dm2 = await jarFetch2(BASE + '/api/dms/' + citizenId, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: 'DM hapus lawan dua' }) });
    check('B mengirim DM 2 ke A', dm2.status === 200, `status=${dm2.status}`);
    await sleep(15);
    const dmMine = await jarFetch(BASE + '/api/dms/' + citizen2, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: 'DM hapus punyaku' }) });
    check('A mengirim DM ke B', dmMine.status === 200, `status=${dmMine.status}`);
    const dmMineId = (await dmMine.json()).messageId;
    window.location.hash = '#/messages/' + citizen2;
    window.route();
    await sleep(1000);
    const dmInterval = scheduledIntervals.find((s) => s.ms === 5000);
    if (dmInterval) window.clearInterval(dmInterval.id);
    const dmMsgs = [...document.querySelectorAll('#dm-list .msg')];
    check('DM: 3 pesan tampil', dmMsgs.length === 3, `n=${dmMsgs.length}`);
    const dmDelBtns = [...document.querySelectorAll('#dm-list [data-delete-dm]')];
    check('DM: hanya 1 DM sendiri punya tombol hapus', dmDelBtns.length === 1, `n=${dmDelBtns.length}`);
    check('DM: tombol hapus berlabel + di .msg-actions', dmDelBtns.every((b) => b.closest('.msg-actions') && b.getAttribute('aria-label') === 'Hapus pesan'));
    const dmBlockBtns = [...document.querySelectorAll('#dm-list [data-block]')];
    check('DM: 2 DM lawan tetap punya tombol blokir', dmBlockBtns.length === 2, `n=${dmBlockBtns.length}`);
    dmDelBtns[0].click();
    await sleep(300);
    const dmMsgsAfter = [...document.querySelectorAll('#dm-list .msg')];
    check('DM: klik hapus menghapus elemen dari DOM', dmMsgsAfter.length === 2, `n=${dmMsgsAfter.length}`);
    check('DM: toast "Pesan dihapus." tampil', toastText() === 'Pesan dihapus.', JSON.stringify(toastText()));
    const dmApi = await (await jarFetch(BASE + '/api/dms/' + citizen2)).json();
    check('DM: pesan terhapus hilang dari API', !dmApi.messages.some((m) => m.id === dmMineId), `n=${dmApi.messages.length}`);

    // [G] API DM: hapus DM lawan → 403; DM tak ada → 404. Polling: DM
    // sendiri yang baru masuk ikut punya tombol hapus.
    const otherDmId = dmApi.messages.find((m) => m.from_id === citizen2)?.id;
    check('DM lawan masih ada untuk uji 403', !!otherDmId, `id=${otherDmId}`);
    const delDmOther = await jarFetch(BASE + '/api/dms/' + otherDmId, { method: 'DELETE' });
    check('API DM: hapus DM lawan → 403', delDmOther.status === 403, `status=${delDmOther.status}`);
    const delDmMissing = await jarFetch(BASE + '/api/dms/999999', { method: 'DELETE' });
    check('API DM: hapus DM tak ada → 404', delDmMissing.status === 404, `status=${delDmMissing.status}`);
    await sleep(15);
    const dmMine2 = await jarFetch(BASE + '/api/dms/' + citizen2, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: 'DM hapus polling' }) });
    check('A mengirim DM baru ke B', dmMine2.status === 200, `status=${dmMine2.status}`);
    await window.renderDmMessages(citizen2);
    const dmMsgs2 = [...document.querySelectorAll('#dm-list .msg')];
    check('DM polling: pesan baru ditambahkan', dmMsgs2.length === 3, `n=${dmMsgs2.length}`);
    const dmDelBtns2 = [...document.querySelectorAll('#dm-list [data-delete-dm]')];
    check('DM polling: DM sendiri yang baru punya tombol hapus', dmDelBtns2.length === 1, `n=${dmDelBtns2.length}`);
    dmDelBtns2[0].click();
    await sleep(300);
    const dmMsgs3 = [...document.querySelectorAll('#dm-list .msg')];
    check('DM polling: hapus DM baru dari DOM', dmMsgs3.length === 2, `n=${dmMsgs3.length}`);
    window.setInterval = origSetInterval;

    // [H] Panduan: entri sosial-28 ada, total 278.
    const guideJs = await (await fetch(BASE + '/js/guide-data.js')).text();
    const guideIds = guideJs.match(/\{ id: '[^']+', cat: '/g) || [];
    check("panduan: entri sosial-28 'Hapus pesan sendiri di chat & DM' ada (total 278)", guideJs.includes("id: 'sosial-28'") && guideJs.includes('Hapus pesan sendiri di chat & DM') && guideIds.length === 278, `total=${guideIds.length}`);
  } finally {
    if (dom) dom.window.close();
    stop();
  }
  console.log(`[chat-delete-dom] ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : 0;
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
