// Parlementer — tes DOM ubah pesan sendiri di chat & DM (v8.1.92, Lane 10).
// Tombol ✏️ di tiap pesan SENDIRI membuka editor sebaris (server + DOM):
//   (1) VERSI: /api/world melaporkan 8.1.92;
//   (2) chat global: pesan sendiri punya tombol [data-edit-msg] di
//       .msg-actions; pesan orang lain TIDAK punya;
//   (3) klik ubah → textarea berisi isi mentah + tombol Simpan/Batal;
//       Simpan → PATCH /api/chat/messages/:id → gelembung menampilkan
//       teks baru + penanda "(diedit)" di jam + toast "Pesan diubah."
//       + isi baru tampil di API + DB; @mention tetap tersorot;
//   (4) klik ubah lalu Batal → teks lama kembali, API tidak berubah;
//   (5) API: ubah pesan orang lain → 403; pesan tak ada → 404; isi
//       kosong → 400; isi 501 karakter → 400; laporan terhadap pesan
//       yang diubah TETAP tercatat (tidak ikut terhapus);
//   (6) DM: thread #/messages/:id — DM sendiri punya [data-edit-dm],
//       DM lawan TIDAK; klik ubah → Simpan → teks baru + "(diedit)" di
//       DOM + API; ubah DM lawan via API → 403; DM tak ada → 404;
//   (7) DM polling: DM sendiri yang baru masuk ikut punya tombol ubah;
//   (8) modul chat-edit.js termuat (window.__chatEdit) + .min memuat
//       "Pesan diubah." + style.min.css memuat .msg-edit-input;
//   (9) panduan: entri sosial-29 ada, total 278.
// Jalankan: flock /tmp/parl-test.lock node test/chat-edit-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3587);
const DB_PATH = testDbPath('/tmp/parlementer-chat-edit-dom.db');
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

  console.log('[chat-edit-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'chat-edit-dom-test-secret' },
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
    if (!up) { console.log('[chat-edit-dom] server tidak menyala'); process.exitCode = 1; return; }

    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.1.98', world.version === EXPECTED_VERSION, `version=${world.version}`);

    const reg = await jarFetch(BASE + '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'edit1@test.local', password: 'rahasia123', username: 'chat_edit_a' }),
    });
    check('daftar warga tes 1 berhasil', reg.status === 200, `status=${reg.status}`);
    const me = await (await jarFetch(BASE + '/api/me')).json();
    const citizenId = me.citizen.id;
    const reg2 = await jarFetch2(BASE + '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'edit2@test.local', password: 'rahasia123', username: 'chat_edit_b' }),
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
    check('modul chat-edit termuat (window.__chatEdit)', !!window.__chatEdit && window.__chatEdit.MAX_LEN === 500);
    const toastText = () => document.querySelector('#toast')?.textContent || '';

    // [A] Chat global: 3 pesan — A (dengan @mention), B, A. Hanya pesan
    // A punya tombol ubah.
    window.location.hash = '#/chat';
    window.route();
    await sleep(800);
    const db = new DatabaseSync(DB_PATH);
    const ins = db.prepare('INSERT INTO chat_messages (citizen_id, room, content, created_at) VALUES (?,?,?,?)');
    const base = Date.now() - 300000;
    const idA1 = Number(ins.run(citizenId, 'global', '@chat_edit_b halo semua', base).lastInsertRowid);
    const idB1 = Number(ins.run(citizen2, 'global', 'pesan orang lain', base + 30000).lastInsertRowid);
    const idA2 = Number(ins.run(citizenId, 'global', 'pesan ubah dua', base + 120000).lastInsertRowid);
    check('3 pesan chat tersisip ke DB', idA1 > 0 && idB1 > 0 && idA2 > 0, `ids=${idA1},${idB1},${idA2}`);
    await window.renderChatRoom('global');
    const msgs = [...document.querySelectorAll('#chat-list .msg')];
    check('chat: 3 pesan tampil', msgs.length === 3, `n=${msgs.length}`);
    const editBtns = [...document.querySelectorAll('#chat-list [data-edit-msg]')];
    check('chat: hanya 2 pesan sendiri punya tombol ubah', editBtns.length === 2, `n=${editBtns.length}`);
    check('chat: tombol ubah di dalam .msg-actions + berlabel', editBtns.every((b) => b.closest('.msg-actions') && b.getAttribute('aria-label') === 'Ubah pesan'));
    check('chat: pesan orang lain tanpa tombol ubah', msgs.length === 3 && !msgs[1].querySelector('[data-edit-msg]'));
    check('chat: @mention tersorot di pesan pertama', !!msgs[0].querySelector('.msg-bubble .mention'));

    // [B] Klik ubah pesan pertama A → editor muncul berisi isi mentah;
    // ubah isi → Simpan → teks baru + "(diedit)" + toast + API + DB.
    editBtns[0].click();
    await sleep(200);
    const editor = document.querySelector('#chat-list .msg-edit-input');
    check('chat: klik ubah membuka editor sebaris', !!editor, editor ? 'ada' : 'tidak ada');
    check('chat: editor berisi isi mentah pesan', editor && editor.value === '@chat_edit_b halo semua', editor ? JSON.stringify(editor.value) : '-');
    editor.value = '@chat_edit_b halo semua, sudah diubah';
    document.querySelector('#chat-list [data-save-edit]').click();
    await sleep(400);
    const msgsAfter = [...document.querySelectorAll('#chat-list .msg')];
    check('chat: simpan menutup editor', !document.querySelector('#chat-list .msg-edit-input'));
    check('chat: gelembung menampilkan teks baru', msgsAfter[0].querySelector('.msg-bubble').textContent.includes('sudah diubah'), JSON.stringify(msgsAfter[0].querySelector('.msg-bubble').textContent));
    check('chat: @mention tetap tersorot sesudah diubah', !!msgsAfter[0].querySelector('.msg-bubble .mention'));
    check('chat: penanda "(diedit)" tampil di jam pesan', (msgsAfter[0].querySelector('.msg-time')?.textContent || '').includes('(diedit)'), JSON.stringify(msgsAfter[0].querySelector('.msg-time')?.textContent));
    check('chat: toast "Pesan diubah." tampil', toastText() === 'Pesan diubah.', JSON.stringify(toastText()));
    const chatApi = await (await jarFetch(BASE + '/api/chat/global')).json();
    check('chat: isi baru tampil di API', chatApi.messages.some((m) => m.id === idA1 && m.content === '@chat_edit_b halo semua, sudah diubah'));
    const rowAfter = db.prepare('SELECT content FROM chat_messages WHERE id = ?').get(idA1);
    check('chat: isi baru tersimpan di DB', rowAfter && rowAfter.content === '@chat_edit_b halo semua, sudah diubah');

    // [C] Klik ubah pesan A kedua lalu Batal → teks lama kembali.
    const editBtns2 = [...document.querySelectorAll('#chat-list [data-edit-msg]')];
    check('chat: 2 tombol ubah tetap ada sesudah simpan', editBtns2.length === 2, `n=${editBtns2.length}`);
    editBtns2[1].click();
    await sleep(200);
    const editor2 = document.querySelector('#chat-list .msg-edit-input');
    check('chat: editor kedua berisi isi mentah', editor2 && editor2.value === 'pesan ubah dua', editor2 ? JSON.stringify(editor2.value) : '-');
    editor2.value = 'ini tidak jadi disimpan';
    document.querySelector('#chat-list [data-cancel-edit]').click();
    await sleep(200);
    check('chat: batal menutup editor', !document.querySelector('#chat-list .msg-edit-input'));
    const msgsKept = [...document.querySelectorAll('#chat-list .msg')];
    check('chat: batal ubah → teks lama kembali', msgsKept[2].querySelector('.msg-bubble').textContent.includes('pesan ubah dua'));
    const chatApi2 = await (await jarFetch(BASE + '/api/chat/global')).json();
    check('chat: batal ubah → API tidak berubah', chatApi2.messages.some((m) => m.id === idA2 && m.content === 'pesan ubah dua'));

    // [D] API: ubah pesan orang lain → 403; pesan tak ada → 404; isi
    // kosong → 400; isi 501 karakter → 400.
    const patchOther = await jarFetch(BASE + '/api/chat/messages/' + idB1, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: 'coba ubah' }) });
    check('API chat: ubah pesan orang lain → 403', patchOther.status === 403, `status=${patchOther.status}`);
    const patchMissing = await jarFetch(BASE + '/api/chat/messages/999999', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: 'coba ubah' }) });
    check('API chat: ubah pesan tak ada → 404', patchMissing.status === 404, `status=${patchMissing.status}`);
    const patchEmpty = await jarFetch(BASE + '/api/chat/messages/' + idA2, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: '   ' }) });
    check('API chat: ubah isi kosong → 400', patchEmpty.status === 400, `status=${patchEmpty.status}`);
    const patchLong = await jarFetch(BASE + '/api/chat/messages/' + idA2, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: 'x'.repeat(501) }) });
    check('API chat: ubah isi 501 karakter → 400', patchLong.status === 400, `status=${patchLong.status}`);

    // [E] Pesan yang sudah dilaporkan tetap bisa diubah penulisnya;
    // laporan tetap tercatat (tidak ikut terhapus seperti saat hapus).
    const rep = await jarFetch2(BASE + '/api/chat/report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message_id: idA2, reason: 'Spam', details: '' }),
    });
    check('B melaporkan pesan A kedua', rep.status === 200, `status=${rep.status}`);
    const patchReported = await jarFetch(BASE + '/api/chat/messages/' + idA2, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: 'pesan ubah dua, sudah dikoreksi' }) });
    check('API chat: ubah pesan yang dilaporkan → 200', patchReported.status === 200, `status=${patchReported.status}`);
    const repCountAfter = db.prepare('SELECT COUNT(*) AS n FROM chat_reports WHERE message_id = ?').get(idA2);
    check('laporan pesan yang diubah tetap tercatat', Number(repCountAfter.n) === 1, `n=${repCountAfter.n}`);
    db.close();

    // [F] DM: B mengirim 2 DM ke A, A mengirim 1 DM ke B — hanya DM A
    // yang punya tombol ubah; klik ubah → Simpan → teks baru + "(diedit)".
    const scheduledIntervals = [];
    const origSetInterval = window.setInterval.bind(window);
    window.setInterval = (fn, ms, ...args) => {
      const id = origSetInterval(fn, ms, ...args);
      scheduledIntervals.push({ id, ms });
      return id;
    };
    const dm1 = await jarFetch2(BASE + '/api/dms/' + citizenId, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: 'DM ubah lawan satu' }) });
    check('B mengirim DM 1 ke A', dm1.status === 200, `status=${dm1.status}`);
    await sleep(15);
    const dm2 = await jarFetch2(BASE + '/api/dms/' + citizenId, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: 'DM ubah lawan dua' }) });
    check('B mengirim DM 2 ke A', dm2.status === 200, `status=${dm2.status}`);
    await sleep(15);
    const dmMine = await jarFetch(BASE + '/api/dms/' + citizen2, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: 'DM ubah punyaku' }) });
    check('A mengirim DM ke B', dmMine.status === 200, `status=${dmMine.status}`);
    const dmMineId = (await dmMine.json()).messageId;
    window.location.hash = '#/messages/' + citizen2;
    window.route();
    await sleep(1000);
    const dmInterval = scheduledIntervals.find((s) => s.ms === 5000);
    if (dmInterval) window.clearInterval(dmInterval.id);
    const dmMsgs = [...document.querySelectorAll('#dm-list .msg')];
    check('DM: 3 pesan tampil', dmMsgs.length === 3, `n=${dmMsgs.length}`);
    const dmEditBtns = [...document.querySelectorAll('#dm-list [data-edit-dm]')];
    check('DM: hanya 1 DM sendiri punya tombol ubah', dmEditBtns.length === 1, `n=${dmEditBtns.length}`);
    check('DM: tombol ubah berlabel + di .msg-actions', dmEditBtns.every((b) => b.closest('.msg-actions') && b.getAttribute('aria-label') === 'Ubah pesan'));
    const dmBlockBtns = [...document.querySelectorAll('#dm-list [data-block]')];
    check('DM: 2 DM lawan tetap punya tombol blokir', dmBlockBtns.length === 2, `n=${dmBlockBtns.length}`);
    dmEditBtns[0].click();
    await sleep(200);
    const dmEditor = document.querySelector('#dm-list .msg-edit-input');
    check('DM: klik ubah membuka editor berisi isi mentah', dmEditor && dmEditor.value === 'DM ubah punyaku', dmEditor ? JSON.stringify(dmEditor.value) : '-');
    dmEditor.value = 'DM ubah punyaku, sudah dikoreksi';
    document.querySelector('#dm-list [data-save-edit]').click();
    await sleep(400);
    const dmMsgsAfter = [...document.querySelectorAll('#dm-list .msg')];
    check('DM: simpan menutup editor', !document.querySelector('#dm-list .msg-edit-input'));
    check('DM: gelembung menampilkan teks baru', dmMsgsAfter[2].querySelector('.msg-bubble').textContent.includes('sudah dikoreksi'));
    check('DM: penanda "(diedit)" tampil di jam pesan', (dmMsgsAfter[2].querySelector('.msg-time')?.textContent || '').includes('(diedit)'));
    check('DM: toast "Pesan diubah." tampil', toastText() === 'Pesan diubah.', JSON.stringify(toastText()));
    const dmApi = await (await jarFetch(BASE + '/api/dms/' + citizen2)).json();
    check('DM: isi baru tampil di API', dmApi.messages.some((m) => m.id === dmMineId && m.content === 'DM ubah punyaku, sudah dikoreksi'));

    // [G] API DM: ubah DM lawan → 403; DM tak ada → 404. Polling: DM
    // sendiri yang baru masuk ikut punya tombol ubah.
    const otherDmId = dmApi.messages.find((m) => m.from_id === citizen2)?.id;
    check('DM lawan masih ada untuk uji 403', !!otherDmId, `id=${otherDmId}`);
    const patchDmOther = await jarFetch(BASE + '/api/dms/' + otherDmId, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: 'coba ubah' }) });
    check('API DM: ubah DM lawan → 403', patchDmOther.status === 403, `status=${patchDmOther.status}`);
    const patchDmMissing = await jarFetch(BASE + '/api/dms/999999', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: 'coba ubah' }) });
    check('API DM: ubah DM tak ada → 404', patchDmMissing.status === 404, `status=${patchDmMissing.status}`);
    await sleep(15);
    const dmMine2 = await jarFetch(BASE + '/api/dms/' + citizen2, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: 'DM ubah polling' }) });
    check('A mengirim DM baru ke B', dmMine2.status === 200, `status=${dmMine2.status}`);
    await window.renderDmMessages(citizen2);
    const dmMsgs2 = [...document.querySelectorAll('#dm-list .msg')];
    check('DM polling: pesan baru ditambahkan', dmMsgs2.length === 4, `n=${dmMsgs2.length}`);
    const dmEditBtns2 = [...document.querySelectorAll('#dm-list [data-edit-dm]')];
    check('DM polling: DM sendiri yang baru punya tombol ubah', dmEditBtns2.length === 2, `n=${dmEditBtns2.length}`);
    window.setInterval = origSetInterval;

    // [H] Build + panduan: .min memuat string fitur, CSS memuat kelas
    // editor, entri sosial-29 ada, total 278.
    const editMin = await (await fetch(BASE + '/js/chat-edit.min.js')).text();
    check('build: chat-edit.min.js memuat "Pesan diubah."', editMin.includes('Pesan diubah.'));
    const cssMin = await (await fetch(BASE + '/css/style.min.css')).text();
    check('build: style.min.css memuat .msg-edit-input', cssMin.includes('.msg-edit-input'));
    const guideJs = await (await fetch(BASE + '/js/guide-data.js')).text();
    const guideIds = guideJs.match(/\{ id: '[^']+', cat: '/g) || [];
    check("panduan: entri sosial-29 'Ubah pesan sendiri di chat & DM' ada (total 278)", guideJs.includes("id: 'sosial-29'") && guideJs.includes('Ubah pesan sendiri di chat & DM') && guideIds.length === 278, `total=${guideIds.length}`);
  } finally {
    if (dom) dom.window.close();
    stop();
  }
  console.log(`[chat-edit-dom] ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : 0;
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
