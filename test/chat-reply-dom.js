// Parlementer — tes DOM balas pesan chat & DM (v8.1.92, Lane 10).
// Tombol ↩ di tiap pesan mengutip pesan itu ke kolom:
//   (1) VERSI: /api/world melaporkan 8.1.92;
//   (2) modul chat-reply termuat (window.__chatReply + /js/chat-reply.min.js 200);
//   (3) chat global: tiap .msg punya tombol [data-reply] di .msg-actions;
//   (4) klik balas → kolom terisi `> @nama: "isi" | ` + bar "Membalas @nama"
//       tampil + penghitung karakter ikut berubah;
//   (5) balas pesan lain → kutipan lama diganti kutipan baru;
//   (6) ketik dulu lalu balas → kutipan di depan, ketikan terjaga;
//   (7) tombol ✕ pada bar → kutipan dibuang, bar hilang;
//   (8) hapus kutipan manual → bar hilang;
//   (9) pesan panjang (>80 karakter) → kutipan dipotong + "…";
//   (10) kirim balasan → pesan terkirim membawa kutipan + bar hilang;
//   (11) DM: tiap pesan punya tombol balas; klik → kolom DM terisi kutipan;
//   (12) pesan DM baru lewat polling ikut punya tombol balas;
//   (13) panduan: entri sosial-26 ada, total 278.
// Jalankan: flock /tmp/parl-test.lock node test/chat-reply-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3595);
const DB_PATH = testDbPath('/tmp/parlementer-chat-reply-dom.db');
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

  console.log('[chat-reply-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'chat-reply-dom-test-secret' },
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
    if (!up) { console.log('[chat-reply-dom] server tidak menyala'); process.exitCode = 1; return; }

    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.1.98', world.version === EXPECTED_VERSION, `version=${world.version}`);
    const replyJs = await fetch(BASE + '/js/chat-reply.min.js');
    check('chat-reply.min.js tersaji (build)', replyJs.status === 200, `status=${replyJs.status}`);

    const reg = await jarFetch(BASE + '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'reply1@test.local', password: 'rahasia123', username: 'chat_reply_a' }),
    });
    check('daftar warga tes 1 berhasil', reg.status === 200, `status=${reg.status}`);
    const me = await (await jarFetch(BASE + '/api/me')).json();
    const citizenId = me.citizen.id;
    const reg2 = await jarFetch2(BASE + '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'reply2@test.local', password: 'rahasia123', username: 'chat_reply_b' }),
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
    check('modul __chatReply tersedia di window', typeof window.__chatReply === 'object' && typeof window.__chatReply.buildQuote === 'function');
    const chipOf = () => document.querySelector('.chat-reply-chip');
    const setInput = (input, value) => {
      input.value = value;
      input.dispatchEvent(new window.Event('input', { bubbles: true }));
    };

    // [A] Chat global: 3 pesan — biasa, lanjutan (<60 dtk), panjang + @mention.
    // Seed SESUDAH route() (pola chat-mention-dom.js) supaya render pertama
    // tidak menempel di daftar lama.
    window.location.hash = '#/chat';
    window.route();
    await sleep(800);
    const db = new DatabaseSync(DB_PATH);
    const ins = db.prepare('INSERT INTO chat_messages (citizen_id, room, content, created_at) VALUES (?,?,?,?)');
    const base = Date.now() - 300000;
    ins.run(citizenId, 'global', 'pesan balas satu', base);
    ins.run(citizenId, 'global', 'pesan balas dua', base + 30000);
    ins.run(citizenId, 'global', 'pesan balas panjang ' + 'x'.repeat(130) + ' @chat_reply_b', base + 120000);
    await window.renderChatRoom('global');
    await sleep(300);
    const msgs = [...document.querySelectorAll('#chat-list .msg')];
    check('chat: 3 pesan tampil', msgs.length === 3, `n=${msgs.length}`);
    const replyBtns = [...document.querySelectorAll('#chat-list [data-reply]')];
    check('chat: tiap pesan punya tombol balas', replyBtns.length === 3, `n=${replyBtns.length}`);
    check('chat: tombol balas di dalam .msg-actions + berlabel', replyBtns.every((b) => b.closest('.msg-actions') && b.getAttribute('aria-label') === 'Balas pesan'));
    check('chat: tombol balas memakai ↩', replyBtns.every((b) => b.textContent === '↩'));

    // [B] Klik balas pesan pertama → kolom terisi kutipan + bar tampil.
    const input = document.querySelector('#chat-text');
    const counter = () => document.querySelector('.chat-char-count')?.textContent || '';
    replyBtns[0].click();
    await sleep(200);
    const quote1 = '> @chat_reply_a: "pesan balas satu" | ';
    check('chat: klik balas mengisi kolom dengan kutipan', input.value === quote1, `value=${JSON.stringify(input.value)}`);
    check('chat: bar "Membalas @chat_reply_a" tampil', chipOf() && !chipOf().hidden && chipOf().textContent.includes('Membalas') && chipOf().textContent.includes('@chat_reply_a'), chipOf() ? JSON.stringify(chipOf().textContent) : 'tidak ada bar');
    check('chat: penghitung karakter ikut berubah', counter() === `${quote1.length}/500`, `counter=${counter()}`);
    check('chat: kolom terfokus setelah balas', document.activeElement === input);

    // [C] Balas pesan panjang → kutipan lama diganti, cuplikan dipotong.
    replyBtns[2].click();
    await sleep(200);
    check('chat: balas pesan lain mengganti kutipan lama', !input.value.includes('pesan balas satu') && input.value.startsWith('> @chat_reply_a: "pesan balas panjang '), `value=${JSON.stringify(input.value.slice(0, 60))}`);
    check('chat: kutipan pesan panjang dipotong + "…"', input.value.includes('…') && !input.value.includes('x'.repeat(130)), `len=${input.value.length}`);
    check('chat: kutipan pesan panjang tidak membawa teks penuh', input.value.length < 130, `len=${input.value.length}`);

    // [D] Ketik dulu lalu balas → kutipan di depan, ketikan terjaga.
    setInput(input, 'oke siap');
    check('chat: ketik manual menyembunyikan bar (kutipan terhapus)', chipOf().hidden === true);
    replyBtns[1].click();
    await sleep(200);
    const quote2 = '> @chat_reply_a: "pesan balas dua" | ';
    check('chat: balas setelah mengetik → kutipan di depan ketikan', input.value === quote2 + 'oke siap', `value=${JSON.stringify(input.value)}`);

    // [E] Tombol ✕ pada bar → kutipan dibuang, ketikan tersisa, bar hilang.
    chipOf().querySelector('button').click();
    await sleep(200);
    check('chat: ✕ membuang kutipan saja', input.value === 'oke siap', `value=${JSON.stringify(input.value)}`);
    check('chat: ✕ menyembunyikan bar', chipOf().hidden === true);

    // [F] Hapus kutipan manual → bar hilang.
    replyBtns[0].click();
    await sleep(200);
    check('chat: balas lagi menampilkan bar', chipOf().hidden === false);
    setInput(input, '');
    check('chat: kosongkan kolom manual → bar hilang', chipOf().hidden === true);

    // [G] Kirim balasan → pesan terkirim membawa kutipan + bar hilang.
    replyBtns[0].click();
    await sleep(200);
    setInput(input, quote1 + 'oke siap setuju');
    document.querySelector('#btn-send').click();
    await sleep(1000);
    const chatApi = await (await jarFetch(BASE + '/api/chat/global')).json();
    const last = (chatApi.messages || [])[(chatApi.messages || []).length - 1];
    check('chat: balasan terkirim membawa kutipan', !!last && last.content === quote1 + 'oke siap setuju', `last=${JSON.stringify(last?.content)}`);
    check('chat: bar hilang setelah kirim', chipOf().hidden === true);
    check('chat: kolom kosong setelah kirim', input.value === '');
    db.close();

    // [H] DM: B mengirim 2 DM ke A, A membuka thread — tiap pesan bisa dibalas.
    const scheduledIntervals = [];
    const origSetInterval = window.setInterval.bind(window);
    window.setInterval = (fn, ms, ...args) => {
      const id = origSetInterval(fn, ms, ...args);
      scheduledIntervals.push({ id, ms });
      return id;
    };
    const dm1 = await jarFetch2(BASE + '/api/dms/' + citizenId, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: 'DM balas satu' }) });
    check('B mengirim DM 1 ke A', dm1.status === 200, `status=${dm1.status}`);
    await sleep(15);
    const dm2 = await jarFetch2(BASE + '/api/dms/' + citizenId, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: 'DM balas dua' }) });
    check('B mengirim DM 2 ke A', dm2.status === 200, `status=${dm2.status}`);
    window.location.hash = '#/messages/' + citizen2;
    window.route();
    await sleep(1000);
    const dmInterval = scheduledIntervals.find((s) => s.ms === 5000);
    if (dmInterval) window.clearInterval(dmInterval.id);
    const dmMsgs = [...document.querySelectorAll('#dm-list .msg')];
    check('DM: 2 pesan tampil', dmMsgs.length === 2, `n=${dmMsgs.length}`);
    const dmReplyBtns = [...document.querySelectorAll('#dm-list [data-reply]')];
    check('DM: tiap pesan punya tombol balas', dmReplyBtns.length === 2, `n=${dmReplyBtns.length}`);
    const dmInput = document.querySelector('#dm-text');
    dmReplyBtns[0].click();
    await sleep(200);
    const dmQuote1 = '> @chat_reply_b: "DM balas satu" | ';
    check('DM: klik balas mengisi kolom DM dengan kutipan', dmInput.value === dmQuote1, `value=${JSON.stringify(dmInput.value)}`);
    check('DM: bar "Membalas @chat_reply_b" tampil', chipOf() && !chipOf().hidden && chipOf().textContent.includes('@chat_reply_b'), chipOf() ? JSON.stringify(chipOf().textContent) : 'tidak ada bar');

    // [I] Pesan DM baru lewat polling ikut punya tombol balas.
    await sleep(15);
    const dm3 = await jarFetch2(BASE + '/api/dms/' + citizenId, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: 'DM balas tiga' }) });
    check('B mengirim DM 3 ke A', dm3.status === 200, `status=${dm3.status}`);
    await window.renderDmMessages(citizen2);
    await sleep(300);
    const dmMsgs2 = [...document.querySelectorAll('#dm-list .msg')];
    check('DM polling: pesan ke-3 ditambahkan', dmMsgs2.length === 3, `n=${dmMsgs2.length}`);
    const dmReplyBtns2 = [...document.querySelectorAll('#dm-list [data-reply]')];
    check('DM polling: pesan baru punya tombol balas', dmReplyBtns2.length === 3, `n=${dmReplyBtns2.length}`);
    dmReplyBtns2[2].click();
    await sleep(200);
    check('DM polling: balas pesan baru mengganti kutipan', dmInput.value === '> @chat_reply_b: "DM balas tiga" | ', `value=${JSON.stringify(dmInput.value)}`);
    // Klik ulang tombol lama — ikatan tidak ganda (kutipan tetap 1×, bukan 2×).
    dmReplyBtns2[0].click();
    await sleep(200);
    check('DM: klik ulang tombol lama mengganti kutipan (bukan menumpuk)', dmInput.value === dmQuote1, `value=${JSON.stringify(dmInput.value)}`);
    window.setInterval = origSetInterval;

    // [J] Panduan: entri sosial-26 ada, total 278.
    const guideJs = await (await fetch(BASE + '/js/guide-data.js')).text();
    const guideIds = guideJs.match(/\{ id: '[^']+', cat: '/g) || [];
    check("panduan: entri sosial-26 'Balas pesan chat & DM' ada (total 278)", guideJs.includes("id: 'sosial-26'") && guideJs.includes('Balas pesan chat & DM') && guideIds.length === 278, `total=${guideIds.length}`);
  } finally {
    if (dom) dom.window.close();
    stop();
  }
  console.log(`[chat-reply-dom] ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : 0;
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
