// Parlementer — tes DOM salin pesan chat & DM (v8.1.92, Lane 10).
// Tombol 📋 di tiap pesan menyalin isi gelembung ke clipboard:
//   (1) VERSI: /api/world melaporkan 8.1.92;
//   (2) chat global: tiap .msg punya tombol [data-copy] di .msg-actions;
//       klik menyalin isi gelembung (via navigator.clipboard) + toast
//       "Pesan disalin.";
//   (3) pesan lanjutan (.msg-continued) juga punya tombol salin sendiri;
//   (4) pesan berisi @mention tersalin sebagai teks biasa (bukan HTML);
//   (5) fallback: tanpa Clipboard API, execCommand dipakai + toast sama;
//   (6) DM: thread #/messages/:id — tiap pesan punya tombol salin; klik
//       menyalin isi DM + toast; pesan baru lewat polling ikut terikat;
//   (7) panduan: entri sosial-25 ada, total 278.
// Jalankan: flock /tmp/parl-test.lock node test/chat-copy-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3583);
const DB_PATH = testDbPath('/tmp/parlementer-chat-copy-dom.db');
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

  console.log('[chat-copy-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'chat-copy-dom-test-secret' },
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
    if (!up) { console.log('[chat-copy-dom] server tidak menyala'); process.exitCode = 1; return; }

    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.1.98', world.version === EXPECTED_VERSION, `version=${world.version}`);

    const reg = await jarFetch(BASE + '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'copy1@test.local', password: 'rahasia123', username: 'chat_copy_a' }),
    });
    check('daftar warga tes 1 berhasil', reg.status === 200, `status=${reg.status}`);
    const me = await (await jarFetch(BASE + '/api/me')).json();
    const citizenId = me.citizen.id;
    const reg2 = await jarFetch2(BASE + '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'copy2@test.local', password: 'rahasia123', username: 'chat_copy_b' }),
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
    check('fungsi copyTextToClipboard tersedia di window', typeof window.copyTextToClipboard === 'function');
    check('fungsi bindMsgCopyButtons tersedia di window', typeof window.bindMsgCopyButtons === 'function');

    // Mock Clipboard API jsdom (tidak tersedia) — tangkap teks yang disalin.
    let copied = null;
    Object.defineProperty(window.navigator, 'clipboard', {
      value: { writeText: async (t) => { copied = t; } }, configurable: true,
    });
    const toastText = () => document.querySelector('#toast')?.textContent || '';

    // [A] Chat global: 3 pesan — biasa, lanjutan (<60 dtk), biasa + @mention.
    window.location.hash = '#/chat';
    window.route();
    await sleep(800);
    const db = new DatabaseSync(DB_PATH);
    const ins = db.prepare('INSERT INTO chat_messages (citizen_id, room, content, created_at) VALUES (?,?,?,?)');
    const base = Date.now() - 300000;
    ins.run(citizenId, 'global', 'pesan salin satu', base);
    ins.run(citizenId, 'global', 'pesan salin dua', base + 30000);
    ins.run(citizenId, 'global', '@chat_copy_b halo kawan', base + 120000);
    await window.renderChatRoom('global');
    const msgs = [...document.querySelectorAll('#chat-list .msg')];
    check('chat: 3 pesan tampil', msgs.length === 3, `n=${msgs.length}`);
    check('chat: pesan ke-2 jadi lanjutan, ke-3 bukan', msgs.length === 3 && msgs[1].classList.contains('msg-continued') && !msgs[2].classList.contains('msg-continued'));
    const copyBtns = [...document.querySelectorAll('#chat-list [data-copy]')];
    check('chat: tiap pesan punya tombol salin', copyBtns.length === 3, `n=${copyBtns.length}`);
    check('chat: tombol salin di dalam .msg-actions + berlabel', copyBtns.every((b) => b.closest('.msg-actions') && b.getAttribute('aria-label') === 'Salin pesan'));

    // [B] Klik salin pesan pertama → clipboard + toast.
    copied = null;
    copyBtns[0].click();
    await sleep(200);
    check('chat: klik salin menyalin isi gelembung', copied === 'pesan salin satu', `copied=${JSON.stringify(copied)}`);
    check('chat: toast "Pesan disalin." tampil', toastText() === 'Pesan disalin.', JSON.stringify(toastText()));

    // [C] Klik salin pesan lanjutan → isi pesannya sendiri, bukan pesan pertama.
    copied = null;
    copyBtns[1].click();
    await sleep(200);
    check('chat: salin pesan lanjutan menyalin isinya sendiri', copied === 'pesan salin dua', `copied=${JSON.stringify(copied)}`);

    // [D] Pesan berisi @mention tersalin sebagai teks biasa.
    copied = null;
    copyBtns[2].click();
    await sleep(200);
    check('chat: salin pesan @mention = teks biasa', copied === '@chat_copy_b halo kawan', `copied=${JSON.stringify(copied)}`);

    // [E] Fallback tanpa Clipboard API → execCommand + toast sama.
    Object.defineProperty(window.navigator, 'clipboard', { value: undefined, configurable: true });
    let execCmd = null;
    let execText = null;
    let execTaCount = -1;
    document.execCommand = (cmd) => { execCmd = cmd; const tas = [...document.querySelectorAll('textarea')]; execTaCount = tas.length; execText = tas.length ? tas[tas.length - 1].value : null; return true; };
    copied = null;
    copyBtns[0].click();
    await sleep(200);
    check('chat fallback: execCommand("copy") dipakai', execCmd === 'copy', `cmd=${execCmd}`);
    check('chat fallback: textarea berisi isi pesan', execText === 'pesan salin satu', `taCount=${execTaCount} text=${JSON.stringify(execText)}`);
    check('chat fallback: toast "Pesan disalin." tampil', toastText() === 'Pesan disalin.', JSON.stringify(toastText()));
    // Kembalikan mock clipboard untuk seksi DM.
    Object.defineProperty(window.navigator, 'clipboard', {
      value: { writeText: async (t) => { copied = t; } }, configurable: true,
    });
    db.close();

    // [F] DM: B mengirim 2 DM ke A, A membuka thread — tiap pesan bisa disalin.
    const scheduledIntervals = [];
    const origSetInterval = window.setInterval.bind(window);
    window.setInterval = (fn, ms, ...args) => {
      const id = origSetInterval(fn, ms, ...args);
      scheduledIntervals.push({ id, ms });
      return id;
    };
    const dm1 = await jarFetch2(BASE + '/api/dms/' + citizenId, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: 'DM salin satu' }) });
    check('B mengirim DM 1 ke A', dm1.status === 200, `status=${dm1.status}`);
    await sleep(15);
    const dm2 = await jarFetch2(BASE + '/api/dms/' + citizenId, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: 'DM salin dua' }) });
    check('B mengirim DM 2 ke A', dm2.status === 200, `status=${dm2.status}`);
    window.location.hash = '#/messages/' + citizen2;
    window.route();
    await sleep(1000);
    const dmInterval = scheduledIntervals.find((s) => s.ms === 5000);
    if (dmInterval) window.clearInterval(dmInterval.id);
    const dmMsgs = [...document.querySelectorAll('#dm-list .msg')];
    check('DM: 2 pesan tampil', dmMsgs.length === 2, `n=${dmMsgs.length}`);
    const dmCopyBtns = [...document.querySelectorAll('#dm-list [data-copy]')];
    check('DM: tiap pesan punya tombol salin', dmCopyBtns.length === 2, `n=${dmCopyBtns.length}`);
    copied = null;
    dmCopyBtns[0].click();
    await sleep(200);
    check('DM: klik salin menyalin isi DM', copied === 'DM salin satu', `copied=${JSON.stringify(copied)}`);
    check('DM: toast "Pesan disalin." tampil', toastText() === 'Pesan disalin.', JSON.stringify(toastText()));

    // [G] Pesan baru lewat polling ikut terikat tombol salin (tanpa duplikat ikatan).
    await sleep(15);
    const dm3 = await jarFetch2(BASE + '/api/dms/' + citizenId, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: 'DM salin tiga' }) });
    check('B mengirim DM 3 ke A', dm3.status === 200, `status=${dm3.status}`);
    await window.renderDmMessages(citizen2);
    const dmMsgs2 = [...document.querySelectorAll('#dm-list .msg')];
    check('DM polling: pesan ke-3 ditambahkan', dmMsgs2.length === 3, `n=${dmMsgs2.length}`);
    const dmCopyBtns2 = [...document.querySelectorAll('#dm-list [data-copy]')];
    check('DM polling: pesan baru punya tombol salin', dmCopyBtns2.length === 3, `n=${dmCopyBtns2.length}`);
    copied = null;
    dmCopyBtns2[2].click();
    await sleep(200);
    check('DM polling: salin pesan baru menyalin isinya', copied === 'DM salin tiga', `copied=${JSON.stringify(copied)}`);
    // Klik ulang tombol lama — ikatan tidak ganda (clipboard tetap 1× isi yang sama).
    copied = null;
    dmCopyBtns2[0].click();
    await sleep(200);
    check('DM: klik ulang tombol lama tetap menyalin sekali', copied === 'DM salin satu', `copied=${JSON.stringify(copied)}`);
    window.setInterval = origSetInterval;

    // [H] Panduan: entri sosial-25 ada, total 278.
    const guideJs = await (await fetch(BASE + '/js/guide-data.js')).text();
    const guideIds = guideJs.match(/\{ id: '[^']+', cat: '/g) || [];
    check("panduan: entri sosial-25 'Salin pesan chat & DM' ada (total 278)", guideJs.includes("id: 'sosial-25'") && guideJs.includes('Salin pesan chat & DM') && guideIds.length === 278, `total=${guideIds.length}`);
  } finally {
    if (dom) dom.window.close();
    stop();
  }
  console.log(`[chat-copy-dom] ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : 0;
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
