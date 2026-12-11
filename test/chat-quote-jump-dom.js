// Parlementer — tes DOM lompat ke pesan asli dari kutipan balasan (v8.1.92, Lane 10).
// Tombol ⤴ di tiap pesan balasan melompat ke pesan asli + menyorotnya:
//   (1) VERSI: /api/world melaporkan 8.1.92;
//   (2) modul chat-quote-jump termuat (window.__chatQuoteJump + /js/chat-quote-jump.min.js 200);
//   (3) chat global: 6 pesan tampil; tombol [data-quote-jump] HANYA di 2 pesan
//       balasan yang aslinya tampil (bukan di pesan biasa, bukan di balasan
//       yang aslinya hilang);
//   (4) tombol di dalam .msg-actions + berlabel + memakai ⤴;
//   (5) klik tombol balasan pertama → pesan asli pertama mendapat .msg-flash;
//   (6) sorot hilang sendiri sesudah ~1,6 detik;
//   (7) balasan untuk pesan panjang (cuplikan terpotong '…') tetap melompat
//       ke pesan asli yang benar;
//   (8) parseQuote: kutipan valid diurai, teks biasa → null;
//   (9) DM: balasan di thread punya tombol lompat; klik → pesan asli DM tersorot;
//   (10) pesan DM baru lewat polling ikut punya tombol lompat;
//   (11) panduan: entri sosial-27 ada, total 278.
// Jalankan: flock /tmp/parl-test.lock node test/chat-quote-jump-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3596);
const DB_PATH = testDbPath('/tmp/parlementer-chat-quote-jump-dom.db');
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

  console.log('[chat-quote-jump-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'chat-quote-jump-dom-test-secret' },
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
    if (!up) { console.log('[chat-quote-jump-dom] server tidak menyala'); process.exitCode = 1; return; }

    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.1.98', world.version === EXPECTED_VERSION, `version=${world.version}`);
    const jumpJs = await fetch(BASE + '/js/chat-quote-jump.min.js');
    check('chat-quote-jump.min.js tersaji (build)', jumpJs.status === 200, `status=${jumpJs.status}`);

    const reg = await jarFetch(BASE + '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'quote1@test.local', password: 'rahasia123', username: 'chat_quote_a' }),
    });
    check('daftar warga tes 1 berhasil', reg.status === 200, `status=${reg.status}`);
    const me = await (await jarFetch(BASE + '/api/me')).json();
    const citizenId = me.citizen.id;
    const reg2 = await jarFetch2(BASE + '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'quote2@test.local', password: 'rahasia123', username: 'chat_quote_b' }),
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
    check('modul __chatQuoteJump tersedia di window', typeof window.__chatQuoteJump === 'object' && typeof window.__chatQuoteJump.parseQuote === 'function');

    // [A] Chat global: 6 pesan — 2 biasa, 1 balasan valid, 1 balasan yang
    // aslinya hilang, 1 asli panjang, 1 balasan untuk yang panjang.
    // Seed SESUDAH route() (pola chat-mention-dom.js) supaya render pertama
    // tidak menempel di daftar lama.
    window.location.hash = '#/chat';
    window.route();
    await sleep(800);
    const db = new DatabaseSync(DB_PATH);
    const ins = db.prepare('INSERT INTO chat_messages (citizen_id, room, content, created_at) VALUES (?,?,?,?)');
    const base = Date.now() - 300000;
    const longText = 'pesan asli panjang ' + 'y'.repeat(130);
    const longSnippet = longText.replace(/\s+/g, ' ').trim().slice(0, 79).trimEnd() + '…';
    ins.run(citizenId, 'global', 'pesan asli pertama', base);
    ins.run(citizen2, 'global', 'pesan lain dari B', base + 30000);
    ins.run(citizen2, 'global', '> @chat_quote_a: "pesan asli pertama" | setuju banget', base + 120000);
    ins.run(citizen2, 'global', '> @chat_quote_a: "pesan yang sudah hilang" | entahlah', base + 180000);
    ins.run(citizenId, 'global', longText, base + 240000);
    ins.run(citizen2, 'global', '> @chat_quote_a: "' + longSnippet + '" | balasan untuk yang panjang', base + 300000);
    await window.renderChatRoom('global');
    await sleep(300);
    const msgs = [...document.querySelectorAll('#chat-list .msg')];
    check('chat: 6 pesan tampil', msgs.length === 6, `n=${msgs.length}`);
    const jumpBtns = [...document.querySelectorAll('#chat-list [data-quote-jump]')];
    check('chat: tombol lompat HANYA di 2 balasan yang aslinya tampil', jumpBtns.length === 2, `n=${jumpBtns.length}`);
    check('chat: pesan biasa tidak punya tombol lompat', !msgs[0].querySelector('[data-quote-jump]') && !msgs[1].querySelector('[data-quote-jump]'));
    check('chat: balasan yang aslinya hilang tidak punya tombol lompat', !msgs[3].querySelector('[data-quote-jump]'));
    check('chat: tombol lompat di dalam .msg-actions + berlabel', jumpBtns.every((b) => b.closest('.msg-actions') && b.getAttribute('aria-label') === 'Lihat pesan asli'));
    check('chat: tombol lompat memakai ⤴', jumpBtns.every((b) => b.textContent === '⤴'));

    // [B] Klik tombol balasan pertama → pesan asli pertama tersorot.
    jumpBtns[0].click();
    await sleep(100);
    check('chat: klik lompat menyorot pesan asli pertama', msgs[0].classList.contains('msg-flash'));
    check('chat: pesan lain tidak ikut tersorot', !msgs[1].classList.contains('msg-flash') && !msgs[2].classList.contains('msg-flash'));
    await sleep(1900);
    check('chat: sorot hilang sendiri sesudah ~1,6 detik', !msgs[0].classList.contains('msg-flash'));

    // [C] Balasan untuk pesan panjang (cuplikan terpotong '…') → asli yang benar.
    jumpBtns[1].click();
    await sleep(100);
    check('chat: lompat cuplikan terpotong menyorot pesan asli panjang', msgs[4].classList.contains('msg-flash'));
    check('chat: lompat cuplikan terpotong bukan ke pesan pertama', !msgs[0].classList.contains('msg-flash'));

    // [D] parseQuote: unit langsung pada modul.
    const pq = window.__chatQuoteJump.parseQuote;
    const parsed = pq('> @chat_quote_a: "pesan asli pertama" | setuju');
    check('parseQuote: kutipan valid diurai', !!parsed && parsed.name === 'chat_quote_a' && parsed.snippet === 'pesan asli pertama', JSON.stringify(parsed));
    check('parseQuote: teks biasa → null', pq('halo semua') === null);
    check('parseQuote: kutipan tanpa penutup → null', pq('> @chat_quote_a: "tidak selesai') === null);
    check('parseQuote: kutipan tanpa nama → null', pq('> @: "x" | y') === null);
    db.close();

    // [E] DM: B mengirim pesan asli + balasan ke A, A membuka thread.
    const scheduledIntervals = [];
    const origSetInterval = window.setInterval.bind(window);
    window.setInterval = (fn, ms, ...args) => {
      const id = origSetInterval(fn, ms, ...args);
      scheduledIntervals.push({ id, ms });
      return id;
    };
    const dm1 = await jarFetch2(BASE + '/api/dms/' + citizenId, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: 'DM asli' }) });
    check('B mengirim DM asli ke A', dm1.status === 200, `status=${dm1.status}`);
    await sleep(15);
    const dm2 = await jarFetch2(BASE + '/api/dms/' + citizenId, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: '> @chat_quote_b: "DM asli" | iya' }) });
    check('B mengirim DM balasan ke A', dm2.status === 200, `status=${dm2.status}`);
    window.location.hash = '#/messages/' + citizen2;
    window.route();
    await sleep(1000);
    const dmInterval = scheduledIntervals.find((s) => s.ms === 5000);
    if (dmInterval) window.clearInterval(dmInterval.id);
    const dmMsgs = [...document.querySelectorAll('#dm-list .msg')];
    check('DM: 2 pesan tampil', dmMsgs.length === 2, `n=${dmMsgs.length}`);
    const dmJumpBtns = [...document.querySelectorAll('#dm-list [data-quote-jump]')];
    check('DM: balasan punya 1 tombol lompat', dmJumpBtns.length === 1, `n=${dmJumpBtns.length}`);
    dmJumpBtns[0].click();
    await sleep(100);
    check('DM: klik lompat menyorot DM asli', dmMsgs[0].classList.contains('msg-flash'));

    // [F] Pesan DM baru lewat polling ikut punya tombol lompat.
    await sleep(15);
    const dm3 = await jarFetch2(BASE + '/api/dms/' + citizenId, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: '> @chat_quote_b: "DM asli" | juga setuju' }) });
    check('B mengirim DM balasan ke-2 ke A', dm3.status === 200, `status=${dm3.status}`);
    await window.renderDmMessages(citizen2);
    await sleep(300);
    const dmMsgs2 = [...document.querySelectorAll('#dm-list .msg')];
    check('DM polling: pesan ke-3 ditambahkan', dmMsgs2.length === 3, `n=${dmMsgs2.length}`);
    const dmJumpBtns2 = [...document.querySelectorAll('#dm-list [data-quote-jump]')];
    check('DM polling: pesan baru punya tombol lompat', dmJumpBtns2.length === 2, `n=${dmJumpBtns2.length}`);
    window.setInterval = origSetInterval;

    // [G] Panduan: entri sosial-27 ada, total 278.
    const guideJs = await (await fetch(BASE + '/js/guide-data.js')).text();
    const guideIds = guideJs.match(/\{ id: '[^']+', cat: '/g) || [];
    check("panduan: entri sosial-27 'Lompat ke pesan yang dibalas' ada (total 278)", guideJs.includes("id: 'sosial-27'") && guideJs.includes('Lompat ke pesan yang dibalas') && guideIds.length === 278, `total=${guideIds.length}`);
  } finally {
    if (dom) dom.window.close();
    stop();
  }
  console.log(`[chat-quote-jump-dom] ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : 0;
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
