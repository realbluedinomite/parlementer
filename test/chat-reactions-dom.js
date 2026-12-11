// Parlementer — tes DOM reaksi emoji pada pesan chat & DM (v8.1.92, Lane 10, sosial-30).
// Tombol 😊 di tiap pesan membuka pemilih 8 emoji; pilih satu → POST toggle
// → chip reaksi di bawah gelembung diperbarui di tempat:
//   (1) VERSI: /api/world melaporkan 8.1.92; skema 77, tabel chat_reactions ada;
//   (2) API chat: reaksi ❤️ → 200 reacted=true count=1; tekan lagi →
//       reacted=false count=0; emoji di luar daftar → 400; pesan tak ada →
//       404; dua warga reaksi sama → count=2; GET /api/chat/global membawa
//       reactions [{ emoji, count, mine }] (mine=false bila pembaca belum bereaksi);
//   (3) DOM chat: tiap pesan punya [data-react] + wadah .msg-reactions;
//       klik 😊 → pemilih 8 emoji muncul; pilih ❤️ → chip '❤️ 1' .mine
//       tampil; klik chip → chip hilang; Esc menutup pemilih;
//   (4) API DM: reaksi di DM → 200; warga ketiga (bukan peserta) → 404;
//       GET /api/dms/:id membawa reactions;
//   (5) DOM DM: thread DM punya tombol reaksi; pilih 👍 → chip tampil;
//   (6) hapus pesan (chat + DM) → reaksinya ikut hilang dari DB;
//   (7) panduan: entri sosial-30 ada, total 278.
// Jalankan: flock /tmp/parl-test.lock node test/chat-reactions-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3599);
const DB_PATH = testDbPath('/tmp/parlementer-chat-reactions-dom.db');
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
const jarFetch3 = makeJar();
const postJson = (jar, url, body) => jar(url, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[chat-reactions-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'chat-reactions-dom-test-secret' },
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
    if (!up) { console.log('[chat-reactions-dom] server tidak menyala'); process.exitCode = 1; return; }

    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.1.98', world.version === EXPECTED_VERSION, `version=${world.version}`);

    const reg = await jarFetch(BASE + '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'rea1@test.local', password: 'rahasia123', username: 'chat_react_a' }),
    });
    check('daftar warga tes 1 berhasil', reg.status === 200, `status=${reg.status}`);
    const me = await (await jarFetch(BASE + '/api/me')).json();
    const citizenId = me.citizen.id;
    const reg2 = await jarFetch2(BASE + '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'rea2@test.local', password: 'rahasia123', username: 'chat_react_b' }),
    });
    check('daftar warga tes 2 berhasil', reg2.status === 200, `status=${reg2.status}`);
    const me2 = await (await jarFetch2(BASE + '/api/me')).json();
    const citizen2 = me2.citizen.id;
    const reg3 = await jarFetch3(BASE + '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'rea3@test.local', password: 'rahasia123', username: 'chat_react_c' }),
    });
    check('daftar warga tes 3 berhasil', reg3.status === 200, `status=${reg3.status}`);
    const me3 = await (await jarFetch3(BASE + '/api/me')).json();
    const citizen3 = me3.citizen.id;
    check('warga tes punya citizen id', !!citizenId && !!citizen2 && !!citizen3, `c1=${citizenId} c2=${citizen2} c3=${citizen3}`);

    // Skema 78 + tabel reaksi (pola bug #101: naik skema harus terverifikasi).
    const db = new DatabaseSync(DB_PATH);
    const schemaRow = db.prepare("SELECT value FROM db_meta WHERE key = 'schema_version'").get();
    check('Skema 78: db_meta schema_version = 78', schemaRow?.value === '78', `schema=${schemaRow?.value}`);
    const tbl = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'chat_reactions'").get();
    check('tabel chat_reactions ada di DB segar', !!tbl);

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
    check('modul chat-reactions termuat (window.__chatReactions, 8 emoji)', !!window.__chatReactions && window.__chatReactions.EMOJIS?.length === 8, `n=${window.__chatReactions?.EMOJIS?.length}`);
    const toastText = () => document.querySelector('#toast')?.textContent || '';

    // [A] API chat: toggle, validasi, hitungan, mine.
    const ins = db.prepare('INSERT INTO chat_messages (citizen_id, room, content, created_at) VALUES (?,?,?,?)');
    const base = Date.now() - 300000;
    const idA1 = Number(ins.run(citizenId, 'global', 'pesan reaksi satu', base).lastInsertRowid);
    const idB1 = Number(ins.run(citizen2, 'global', 'pesan reaksi lawan', base + 30000).lastInsertRowid);
    const idA2 = Number(ins.run(citizenId, 'global', 'pesan reaksi dua', base + 120000).lastInsertRowid);
    check('3 pesan chat tersisip ke DB', idA1 > 0 && idB1 > 0 && idA2 > 0, `ids=${idA1},${idB1},${idA2}`);
    const r1 = await postJson(jarFetch, BASE + '/api/chat/messages/' + idA1 + '/reactions', { emoji: '❤️' });
    const r1j = await r1.json();
    check('API chat: reaksi ❤️ → 200 reacted=true count=1', r1.status === 200 && r1j.reacted === true && r1j.count === 1, `status=${r1.status} ${JSON.stringify(r1j)}`);
    const r1b = await postJson(jarFetch, BASE + '/api/chat/messages/' + idA1 + '/reactions', { emoji: '❤️' });
    const r1bj = await r1b.json();
    check('API chat: reaksi sama lagi → reacted=false count=0 (toggle cabut)', r1b.status === 200 && r1bj.reacted === false && r1bj.count === 0, `status=${r1b.status} ${JSON.stringify(r1bj)}`);
    const rBad = await postJson(jarFetch, BASE + '/api/chat/messages/' + idA1 + '/reactions', { emoji: '🚀' });
    check('API chat: emoji di luar daftar → 400', rBad.status === 400, `status=${rBad.status}`);
    const rMiss = await postJson(jarFetch, BASE + '/api/chat/messages/999999/reactions', { emoji: '❤️' });
    check('API chat: reaksi ke pesan tak ada → 404', rMiss.status === 404, `status=${rMiss.status}`);
    const rA = await postJson(jarFetch, BASE + '/api/chat/messages/' + idA1 + '/reactions', { emoji: '❤️' });
    const rB = await postJson(jarFetch2, BASE + '/api/chat/messages/' + idA1 + '/reactions', { emoji: '❤️' });
    const rBj = await rB.json();
    check('API chat: dua warga ❤️ → count=2', rA.status === 200 && rBj.count === 2, `count=${rBj.count}`);
    await postJson(jarFetch2, BASE + '/api/chat/messages/' + idA2 + '/reactions', { emoji: '👍' });
    const chatApi = await (await jarFetch(BASE + '/api/chat/global')).json();
    const mA1 = chatApi.messages.find((m) => m.id === idA1);
    const mA2 = chatApi.messages.find((m) => m.id === idA2);
    const mB1 = chatApi.messages.find((m) => m.id === idB1);
    check('GET chat: reaksi ❤️ count=2 mine=true untuk A', !!mA1 && mA1.reactions?.length === 1 && mA1.reactions[0].emoji === '❤️' && mA1.reactions[0].count === 2 && mA1.reactions[0].mine === true, JSON.stringify(mA1?.reactions));
    check('GET chat: 👍 dari B saja → mine=false untuk A', !!mA2 && mA2.reactions?.length === 1 && mA2.reactions[0].emoji === '👍' && mA2.reactions[0].count === 1 && mA2.reactions[0].mine === false, JSON.stringify(mA2?.reactions));
    check('GET chat: pesan tanpa reaksi membawa reactions=[]', !!mB1 && Array.isArray(mB1.reactions) && mB1.reactions.length === 0, JSON.stringify(mB1?.reactions));

    // [B] DOM chat: tombol reaksi + pemilih + chip + cabut + Esc.
    window.location.hash = '#/chat';
    window.route();
    await sleep(800);
    await window.renderChatRoom('global');
    const msgs = [...document.querySelectorAll('#chat-list .msg')];
    check('chat: 3 pesan tampil', msgs.length === 3, `n=${msgs.length}`);
    const reactBtns = [...document.querySelectorAll('#chat-list [data-react]')];
    check('chat: semua pesan (termasuk lawan) punya tombol reaksi 😊', reactBtns.length === 3, `n=${reactBtns.length}`);
    check('chat: tombol reaksi berlabel + di .msg-actions', reactBtns.every((b) => b.closest('.msg-actions') && b.getAttribute('aria-label') === 'Beri reaksi'));
    const wraps = [...document.querySelectorAll('#chat-list .msg-reactions')];
    check('chat: tiap pesan punya wadah .msg-reactions', wraps.length === 3, `n=${wraps.length}`);
    const chipsA1 = [...document.querySelectorAll(`#chat-list .msg-reactions[data-mid="${idA1}"] .reaction-chip`)];
    check('chat: chip ❤️ 2 sudah tampil dari API (mine)', chipsA1.length === 1 && chipsA1[0].textContent.includes('❤️') && chipsA1[0].textContent.includes('2') && chipsA1[0].classList.contains('mine'), chipsA1.map((c) => c.textContent).join(','));
    reactBtns[2].click();
    await sleep(200);
    const picker = document.querySelector('.reaction-picker');
    check('chat: klik 😊 membuka pemilih reaksi', !!picker, picker ? 'ada' : 'tidak ada');
    const picks = picker ? [...picker.querySelectorAll('.reaction-pick')] : [];
    check('chat: pemilih berisi 8 emoji', picks.length === 8, `n=${picks.length}`);
    const pickFire = picks.find((p) => p.dataset.emoji === '🔥');
    check('chat: pemilih memuat 🔥', !!pickFire);
    pickFire.click();
    await sleep(300);
    check('chat: pemilih tertutup sesudah memilih', !document.querySelector('.reaction-picker'));
    const chipsA2 = [...document.querySelectorAll(`#chat-list .msg-reactions[data-mid="${idA2}"] .reaction-chip`)];
    check('chat: pilih 🔥 → chip 🔥 1 .mine tampil di pesan itu', chipsA2.some((c) => c.textContent.includes('🔥') && c.textContent.includes('1') && c.classList.contains('mine')), chipsA2.map((c) => c.textContent).join(','));
    const fireChip = chipsA2.find((c) => c.textContent.includes('🔥'));
    fireChip.click();
    await sleep(300);
    const chipsA2After = [...document.querySelectorAll(`#chat-list .msg-reactions[data-mid="${idA2}"] .reaction-chip`)];
    check('chat: klik chip .mine mencabut reaksi (chip 🔥 hilang)', !chipsA2After.some((c) => c.textContent.includes('🔥')), chipsA2After.map((c) => c.textContent).join(','));
    reactBtns[0].click();
    await sleep(200);
    check('chat: pemilih terbuka lagi', !!document.querySelector('.reaction-picker'));
    document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await sleep(100);
    check('chat: Esc menutup pemilih', !document.querySelector('.reaction-picker'));

    // [C] API DM: reaksi, peserta saja, GET membawa reactions.
    const dm1 = await jarFetch(BASE + '/api/dms/' + citizen2, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: 'DM reaksi satu' }) });
    check('A mengirim DM ke B', dm1.status === 200, `status=${dm1.status}`);
    const dm1Id = (await dm1.json()).messageId;
    const dm2 = await jarFetch2(BASE + '/api/dms/' + citizenId, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: 'DM reaksi lawan' }) });
    const dm2Id = (await dm2.json()).messageId;
    check('B mengirim DM ke A', dm2.status === 200, `status=${dm2.status}`);
    const dr1 = await postJson(jarFetch2, BASE + '/api/dms/' + dm1Id + '/reactions', { emoji: '👍' });
    const dr1j = await dr1.json();
    check('API DM: B bereaksi 👍 pada DM A → 200 count=1', dr1.status === 200 && dr1j.reacted === true && dr1j.count === 1, `status=${dr1.status} ${JSON.stringify(dr1j)}`);
    const drC = await postJson(jarFetch3, BASE + '/api/dms/' + dm1Id + '/reactions', { emoji: '❤️' });
    check('API DM: warga ketiga (bukan peserta) → 404', drC.status === 404, `status=${drC.status}`);
    const drBad = await postJson(jarFetch, BASE + '/api/dms/' + dm1Id + '/reactions', { emoji: 'xx' });
    check('API DM: emoji tidak dikenal → 400', drBad.status === 400, `status=${drBad.status}`);
    const dmApi = await (await jarFetch(BASE + '/api/dms/' + citizen2)).json();
    const d1 = dmApi.messages.find((m) => m.id === dm1Id);
    check('GET DM: reaksi 👍 count=1 mine=false untuk A', !!d1 && d1.reactions?.length === 1 && d1.reactions[0].emoji === '👍' && d1.reactions[0].count === 1 && d1.reactions[0].mine === false, JSON.stringify(d1?.reactions));

    // [D] DOM DM: tombol reaksi + chip + hapus DM menghapus reaksinya.
    const scheduledIntervals = [];
    const origSetInterval = window.setInterval.bind(window);
    window.setInterval = (fn, ms, ...args) => {
      const id = origSetInterval(fn, ms, ...args);
      scheduledIntervals.push({ id, ms });
      return id;
    };
    window.location.hash = '#/messages/' + citizen2;
    window.route();
    await sleep(1000);
    const dmInterval = scheduledIntervals.find((s) => s.ms === 5000);
    if (dmInterval) window.clearInterval(dmInterval.id);
    const dmMsgs = [...document.querySelectorAll('#dm-list .msg')];
    check('DM: 2 pesan tampil', dmMsgs.length === 2, `n=${dmMsgs.length}`);
    const dmReactBtns = [...document.querySelectorAll('#dm-list [data-react]')];
    check('DM: tiap pesan punya tombol reaksi', dmReactBtns.length === 2, `n=${dmReactBtns.length}`);
    const dmChips = [...document.querySelectorAll(`#dm-list .msg-reactions[data-mid="${dm1Id}"] .reaction-chip`)];
    check('DM: chip 👍 dari B sudah tampil', dmChips.length === 1 && dmChips[0].textContent.includes('👍'), dmChips.map((c) => c.textContent).join(','));
    dmReactBtns[1].click();
    await sleep(200);
    const dmPicker = document.querySelector('.reaction-picker');
    check('DM: klik 😊 membuka pemilih', !!dmPicker);
    const dmPick = dmPicker ? [...dmPicker.querySelectorAll('.reaction-pick')].find((p) => p.dataset.emoji === '😂') : null;
    dmPick.click();
    await sleep(300);
    const dmChips2 = [...document.querySelectorAll(`#dm-list .msg-reactions[data-mid="${dm2Id}"] .reaction-chip`)];
    check('DM: pilih 😂 → chip 😂 1 .mine tampil', dmChips2.some((c) => c.textContent.includes('😂') && c.classList.contains('mine')), dmChips2.map((c) => c.textContent).join(','));
    window.setInterval = origSetInterval;

    // [E] Hapus pesan → reaksinya ikut hilang (chat + DM).
    const delChat = await jarFetch(BASE + '/api/chat/messages/' + idA1, { method: 'DELETE' });
    check('API chat: hapus pesan berreaksi → 200', delChat.status === 200, `status=${delChat.status}`);
    const reactLeft = db.prepare("SELECT COUNT(*) AS n FROM chat_reactions WHERE kind = 'chat' AND message_id = ?").get(idA1);
    check('chat: reaksi pesan terhapus ikut hilang dari DB', Number(reactLeft.n) === 0, `n=${reactLeft.n}`);
    const delDm = await jarFetch(BASE + '/api/dms/' + dm1Id, { method: 'DELETE' });
    check('API DM: hapus DM berreaksi → 200', delDm.status === 200, `status=${delDm.status}`);
    const dmReactLeft = db.prepare("SELECT COUNT(*) AS n FROM chat_reactions WHERE kind = 'dm' AND message_id = ?").get(dm1Id);
    check('DM: reaksi DM terhapus ikut hilang dari DB', Number(dmReactLeft.n) === 0, `n=${dmReactLeft.n}`);
    db.close();

    // [F] Panduan: entri sosial-30 ada, total 278.
    const guideJs = await (await fetch(BASE + '/js/guide-data.js')).text();
    const guideIds = guideJs.match(/\{ id: '[^']+', cat: '/g) || [];
    check("panduan: entri sosial-30 'Reaksi emoji pada pesan chat & DM' ada (total 278)", guideJs.includes("id: 'sosial-30'") && guideJs.includes('Reaksi emoji pada pesan chat & DM') && guideIds.length === 278, `total=${guideIds.length}`);
  } finally {
    if (dom) dom.window.close();
    stop();
  }
  console.log(`[chat-reactions-dom] ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : 0;
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
