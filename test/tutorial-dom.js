// Parlementer — tes DOM tutorial awal (overlay pemain baru, v5.2.0).
// Membuktikan (di jsdom + server sungguhan):
//   (1) Warga BARU: overlay #tutorial-modal muncul otomatis saat login
//       pertama, langkah 1 dari 7, tombol "Lewati" selalu ada; modal
//       pengumuman tidak menumpuk di atasnya.
//   (2) "Lewati" ada di TIAP langkah (1–7); tombol Lanjut di langkah
//       terakhir berubah jadi "BUKA CHAT GLOBAL" (v8.1.29; dulu
//       "MULAI BERMAIN").
//   (3) Menyelesaikan semua langkah menutup permanen: /api/me
//       tutorial_done = 1; login ulang (DOM baru) → overlay TIDAK muncul.
//   (4) Warga baru lain: klik "Lewati" di langkah 1 → tertutup;
//       /api/me tutorial_done = 1; login ulang → tidak muncul.
//   (5) "Lihat Tutorial Lagi" di Buku Panduan (#/book) membuka ulang
//       overlay (replay); menutupnya tidak mengubah tutorial_done (tetap 1).
//   (6) Tombol replay yang sama ada di Pengaturan (#/settings).
//   (7) Regresi: pemain baru yang masuk lewat deep link (bukan dashboard)
//       TIDAK dibajak — overlay tidak muncul di halaman lain, dan baru
//       muncul begitu ia sampai di dashboard.
//   (8) v5.7.13 (saran Vrix): tombol ✕ menutup permanen — klik ✕ menandai
//       tutorial_done = 1 di server; login ulang → overlay TIDAK muncul.
//   (9) v5.7.13: klik latar modal (backdrop) juga menutup permanen —
//       tutorial_done = 1; login ulang → overlay TIDAK muncul lagi.
//   (10) v7.0.35 (Lane 9, poles onboarding — ARIA APG: Escape menutup
//       dialog modal): tombol Escape menutup overlay tutorial — sama
//       seperti ✕/klik latar: tutorial_done = 1; login ulang → overlay
//       TIDAK muncul lagi. Escape saat replay juga menutup (tetap 1).
//   (11) v8.0.0 (Lane 9, poles onboarding — "completed steps
//       clickable"): tombol "Kembali" mundur satu langkah (tersembunyi
//       di langkah 1, muncul dari langkah 2); titik progres yang sudah
//       dilewati bisa diklik untuk lompat kembali; titik depan tidak
//       bisa diklik; navigasi mundur TIDAK mengubah tutorial_done.
//   (11b) Menyelesaikan tur setelah bolak-balik tetap menutup permanen
//       (tutorial_done = 1; login ulang diam).
//   (12) v8.0.0 (Lane 9, poles onboarding — navigasi keyboard panah):
//       ArrowRight = lanjut (di langkah 7 = selesai, sama seperti
//       "BUKA CHAT GLOBAL"), ArrowLeft = kembali (di langkah 1 diam);
//       tombol Lanjut/Kembali ber-title petunjuk "→"/"←"; navigasi
//       panah TIDAK mengubah tutorial_done; panah saat overlay
//       tertutup tidak membuka apa pun.
//   (13) v8.0.0 (Lane 9, poles onboarding — geser sentuh + aksesibilitas
//       titik): swipe kiri = lanjut, swipe kanan = kembali (ambang 40px,
//       harus dominan horizontal — geser kecil/vertikal diabaikan); swipe
//       di langkah 7 = selesai (tutorial_done = 1); swipe saat overlay
//       tertutup tidak membuka apa pun; wadah titik bukan lagi
//       aria-hidden (role="group"), titik selesai ber-aria-label,
//       titik aktif ber-aria-current="step".
//   (14) v8.0.0 (Lane 9, poles onboarding — fokus dialog ARIA APG):
//       saat tutorial dibuka, fokus pindah ke tombol "Lanjut"
//       (pengguna keyboard/pembaca layar langsung di dalam dialog);
//       fokus tetap di "Lanjut" saat pindah langkah (route di belakang
//       tidak mencuri fokus selama modal terbuka); saat ditutup, fokus
//       kembali ke elemen pemicu bila masih ada, kalau tidak ke judul
//       halaman (#page h2) — pemicu replay tidak selamat karena langkah
//       1 memindahkan halaman ke #/dashboard.
//   (15) v8.1.02 (Lane 9, poles onboarding — perangkap fokus ARIA APG):
//       Tab melingkar di dalam dialog (tidak keluar ke halaman di
//       belakang modal): Tab di elemen terakhir → elemen pertama,
//       Shift+Tab di elemen pertama → elemen terakhir; Tab di tengah
//       tidak dicegat; Tab saat overlay tertutup tidak berpengaruh;
//       perangkap fokus TIDAK mengubah tutorial_done.
//   (16) v8.1.18 (Lane 9, poles onboarding — pengumuman langkah ARIA
//       APG): isi langkah (judul + label + teks) ada di dalam live
//       region #tutorial-step (aria-live="polite", aria-atomic="true");
//       isi live region ikut berubah tiap pindah langkah — lewat
//       tombol Lanjut/Kembali, panah keyboard, maupun klik titik;
//       navigasi TIDAK mengubah tutorial_done.
//   (17) v8.1.21 (Lane 9, poles onboarding — tutorial mengingat langkah
//       terakhir): langkah terakhir disimpan di localStorage
//       `parlementer_tutorial_step` tiap pindah langkah; tampil
//       otomatis (login/refresh) dilanjutkan dari langkah tersimpan
//       — bukan mengulang dari langkah 1; replay ("Lihat Tutorial
//       Lagi" di Buku Panduan) SELALU mulai dari langkah 1; nilai
//       tersimpan yang rusak/di luar jangkauan diabaikan (langkah 1);
//       selesai/lepas menutup menghapus kunci tersimpan;
//       navigasi TIDAK mengubah tutorial_done.
//   (18) 8.1.25 (Lane 9, poles onboarding — langkah terakhir
//       menjelaskan gerbang chat): teks langkah 7 menyebut kirim
//       1 pesan di chat global untuk mengaktifkan akun — supaya
//       pemain baru paham spanduk "AKUNMU BELUM AKTIF" di dashboard
//       sesudah tur; instruksi HANYA di langkah 7 (langkah 6 tidak
//       menyebut chat); isi ikut diumumkan live region #tutorial-step;
//       menyelesaikan dari langkah 7 tetap menandai tutorial_done = 1.
//   (19) v8.1.29 (Lane 9, poles onboarding — langkah terakhir
//       mengantar ke chat global): tombol utama langkah 7 menjadi
//       "BUKA CHAT GLOBAL" (teks langkah 7 menyebutnya); pemain BARU
//       yang menyelesaikannya mendarat di #/chat (kolom #chat-text
//       ter-render) — bukan #/profile; "Lewati" tetap ada di langkah
//       7 (jalan keluar lain, tanpa mengantar); tutorial_done = 1;
//       replay (tutorial_done sudah 1) tidak mengantar.
// Jalankan: node test/tutorial-dom.js  (atau: npm run test:tutorial)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3475);
const DB_PATH = testDbPath('/tmp/parlementer-tutorial-dom.db');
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
async function api(jar, path, body) {
  const res = await jar(path, body === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

async function bootDom(url, jarFetchFn) {
  const html = await (await fetch(BASE + '/')).text();
  const htmlNoFonts = html.replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/g, '')
    .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>/g, '');
  const dom = new JSDOM(htmlNoFonts, {
    url,
    resources: 'usable',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) { window.fetch = jarFetchFn; },
  });
  const { window } = dom;
  await new Promise((resolve) => {
    if (window.document.readyState === 'complete') resolve();
    else window.addEventListener('load', resolve);
    setTimeout(resolve, 5000);
  });
  await sleep(1800);
  return dom;
}
const pageText = (dom) => dom.window.document.querySelector('#page')?.textContent || '';
const tutVisible = (dom) => {
  const m = dom.window.document.querySelector('#tutorial-modal');
  return !!m && !m.hidden;
};
const tutLabel = (dom) => dom.window.document.querySelector('#tutorial-step-label')?.textContent || '';
const skipVisible = (dom) => {
  const b = dom.window.document.querySelector('#tutorial-skip');
  return tutVisible(dom) && !!b && b.textContent.trim() === 'Lewati';
};
const backVisible = (dom) => {
  const b = dom.window.document.querySelector('#tutorial-back');
  return tutVisible(dom) && !!b && !b.hidden;
};

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[tutorial-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'tutorial-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  let dom2 = null;
  try {
    await sleep(1200);

    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: 8.1.25', world.version === EXPECTED_VERSION, `version=${world.version}`);
    // --- (1) Warga baru: overlay muncul otomatis saat login pertama.
    const jar = makeJar();
    const r = await api(jar, '/api/auth/register', { email: 'domTut@test.local', password: 'rahasia123', username: 'warga_tut' });
    check('Daftar warga_tut (API)', r.status === 200 && r.data.ok);
    const me0 = (await api(jar, '/api/me')).data.citizen;
    check('Warga baru: /api/me tutorial_done = 0', me0?.tutorial_done === 0, `tutorial_done=${me0?.tutorial_done}`);
    dom = await bootDom(BASE + '/#/dashboard', jar);
    const doc = dom.window.document;
    check('Warga baru: overlay #tutorial-modal MUNCUL otomatis', tutVisible(dom));
    check('Warga baru: langkah 1 dari 7', tutLabel(dom).includes('Langkah 1 dari 7'), tutLabel(dom));
    check('Warga baru: judul langkah 1 "Selamat datang di Parlementer!"',
      (doc.querySelector('#tutorial-title')?.textContent || '').includes('Selamat datang di Parlementer!'));
    check('Warga baru: tombol "Lewati" ada di langkah 1', skipVisible(dom));
    check('Warga baru: tombol Lanjut bertuliskan "Lanjut" di langkah 1',
      (doc.querySelector('#tutorial-next')?.textContent || '').trim() === 'Lanjut');
    check('Warga baru: 7 titik progres, titik 1 aktif',
      doc.querySelectorAll('#tutorial-dots .tutorial-dot').length === 7
      && !!doc.querySelector('#tutorial-dots .tutorial-dot.active'));
    check('Warga baru: modal pengumuman TIDAK menumpuk di atas tutorial',
      !!doc.querySelector('#announce-modal')?.hidden);

    // --- (2) Lewati ada di tiap langkah; langkah terakhir = BUKA CHAT GLOBAL.
    for (let step = 2; step <= 7; step++) {
      doc.querySelector('#tutorial-next').click();
      await sleep(700);
      check(`Langkah ${step}: label "Langkah ${step} dari 7"`, tutLabel(dom).includes(`Langkah ${step} dari 7`), tutLabel(dom));
      check(`Langkah ${step}: tombol "Lewati" tetap ada`, skipVisible(dom));
    }
    check('Langkah 7: tombol berubah jadi "BUKA CHAT GLOBAL"',
      (doc.querySelector('#tutorial-next')?.textContent || '').trim() === 'BUKA CHAT GLOBAL');
    check('Langkah 7: judul tentang partai/negara',
      (doc.querySelector('#tutorial-title')?.textContent || '').includes('dirikan negara'));

    // --- (3) Selesaikan semua langkah → permanen (server) + login ulang diam.
    doc.querySelector('#tutorial-next').click();
    await sleep(700);
    check('Selesai: overlay tertutup', !tutVisible(dom));
    const me1 = (await api(jar, '/api/me')).data.citizen;
    check('Selesai: /api/me tutorial_done = 1 (tersimpan di server)', me1?.tutorial_done === 1, `tutorial_done=${me1?.tutorial_done}`);
    dom2 = await bootDom(BASE + '/#/dashboard', jar);
    check('Login ulang: overlay TIDAK muncul lagi untuk pemain yang sudah selesai', !tutVisible(dom2));
    dom2.window.close(); dom2 = null;

    // --- (4) Warga baru lain: Lewati di langkah 1 → permanen juga.
    const jar2 = makeJar();
    const r2 = await api(jar2, '/api/auth/register', { email: 'domTut2@test.local', password: 'rahasia123', username: 'warga_tut2' });
    check('Daftar warga_tut2 (API)', r2.status === 200 && r2.data.ok);
    dom2 = await bootDom(BASE + '/#/dashboard', jar2);
    check('Warga baru 2: overlay muncul', tutVisible(dom2));
    dom2.window.document.querySelector('#tutorial-skip').click();
    await sleep(700);
    check('Lewati: overlay tertutup', !tutVisible(dom2));
    const me2 = (await api(jar2, '/api/me')).data.citizen;
    check('Lewati: /api/me tutorial_done = 1', me2?.tutorial_done === 1, `tutorial_done=${me2?.tutorial_done}`);
    dom2.window.close(); dom2 = null;
    dom2 = await bootDom(BASE + '/#/dashboard', jar2);
    check('Login ulang warga 2: overlay TIDAK muncul lagi', !tutVisible(dom2));
    dom2.window.close(); dom2 = null;

    // --- (5) Replay dari Buku Panduan.
    dom.window.location.hash = '#/book';
    await sleep(900);
    check('Buku Panduan: tombol "LIHAT TUTORIAL LAGI" ada',
      !!doc.querySelector('[data-replay-tutorial]'));
    doc.querySelector('[data-replay-tutorial]').click();
    await sleep(500);
    check('Replay: overlay muncul lagi dari Buku Panduan', tutVisible(dom));
    check('Replay: kembali ke langkah 1', tutLabel(dom).includes('Langkah 1 dari 7'), tutLabel(dom));
    doc.querySelector('#tutorial-skip').click();
    await sleep(700);
    check('Replay: Lewati menutup overlay', !tutVisible(dom));
    const me3 = (await api(jar, '/api/me')).data.citizen;
    check('Replay: tutorial_done tetap 1', me3?.tutorial_done === 1, `tutorial_done=${me3?.tutorial_done}`);

    // --- (6) Tombol replay juga ada di Pengaturan.
    dom.window.location.hash = '#/settings';
    await sleep(900);
    check('Pengaturan: tombol "LIHAT TUTORIAL LAGI" ada',
      !!doc.querySelector('[data-replay-tutorial]'));
    check('Pengaturan: halaman memuat panel TUTORIAL AWAL',
      pageText(dom).includes('TUTORIAL AWAL'));

    // --- (7) Regresi: pemain baru yang masuk lewat deep link (bukan
    // dashboard) TIDAK dibajak — overlay tidak muncul di halaman lain,
    // dan baru muncul begitu ia sampai di dashboard.
    const jar3 = makeJar();
    const r3 = await api(jar3, '/api/auth/register', { email: 'domTut3@test.local', password: 'rahasia123', username: 'warga_tut3' });
    check('Daftar warga_tut3 (API)', r3.status === 200 && r3.data.ok);
    dom2 = await bootDom(BASE + '/#/companies', jar3);
    await sleep(900);
    check('Deep link #/companies: overlay TIDAK muncul otomatis', !tutVisible(dom2));
    check('Deep link #/companies: rute tetap di perusahaan (tidak dibajak ke dashboard)',
      (dom2.window.location.hash || '') === '#/companies', dom2.window.location.hash);
    dom2.window.location.hash = '#/dashboard';
    await sleep(900);
    check('Pindah ke dashboard: overlay muncul (tertunda, bukan hilang)', tutVisible(dom2));
    dom2.window.close(); dom2 = null;

    // --- (8) v5.7.13: tombol ✕ menutup permanen (saran Vrix).
    const jar4 = makeJar();
    const r4 = await api(jar4, '/api/auth/register', { email: 'domTut4@test.local', password: 'rahasia123', username: 'warga_tut4' });
    check('Daftar warga_tut4 (API)', r4.status === 200 && r4.data.ok);
    dom2 = await bootDom(BASE + '/#/dashboard', jar4);
    check('Warga baru 4: overlay muncul', tutVisible(dom2));
    check('Warga baru 4: tombol ✕ (#tutorial-close) ada + terlihat',
      !!dom2.window.document.querySelector('#tutorial-close'));
    dom2.window.document.querySelector('#tutorial-close').click();
    await sleep(700);
    check('Tutup ✕: overlay tertutup', !tutVisible(dom2));
    const me4 = (await api(jar4, '/api/me')).data.citizen;
    check('Tutup ✕: /api/me tutorial_done = 1', me4?.tutorial_done === 1, `tutorial_done=${me4?.tutorial_done}`);
    dom2.window.close(); dom2 = null;
    dom2 = await bootDom(BASE + '/#/dashboard', jar4);
    check('Login ulang warga 4: overlay TIDAK muncul lagi setelah ditutup ✕', !tutVisible(dom2));
    dom2.window.close(); dom2 = null;

    // --- (9) v5.7.13: klik latar modal (backdrop) juga menutup permanen.
    const jar5 = makeJar();
    const r5 = await api(jar5, '/api/auth/register', { email: 'domTut5@test.local', password: 'rahasia123', username: 'warga_tut5' });
    check('Daftar warga_tut5 (API)', r5.status === 200 && r5.data.ok);
    dom2 = await bootDom(BASE + '/#/dashboard', jar5);
    check('Warga baru 5: overlay muncul', tutVisible(dom2));
    dom2.window.document.querySelector('#tutorial-modal').click();
    await sleep(700);
    check('Klik latar: overlay tertutup', !tutVisible(dom2));
    const me5 = (await api(jar5, '/api/me')).data.citizen;
    check('Klik latar: /api/me tutorial_done = 1', me5?.tutorial_done === 1, `tutorial_done=${me5?.tutorial_done}`);
    dom2.window.close(); dom2 = null;
    dom2 = await bootDom(BASE + '/#/dashboard', jar5);
    check('Login ulang warga 5: overlay TIDAK muncul lagi setelah klik latar', !tutVisible(dom2));
    dom2.window.close(); dom2 = null;
    // --- (10) v7.0.35: tombol Escape menutup overlay tutorial (sama
    // seperti ✕/klik latar: tutorial_done = 1, login ulang diam).
    const jar6 = makeJar();
    const r6 = await api(jar6, '/api/auth/register', { email: 'domTut6@test.local', password: 'rahasia123', username: 'warga_tut6' });
    check('Daftar warga_tut6 (API)', r6.status === 200 && r6.data.ok);
    dom2 = await bootDom(BASE + '/#/dashboard', jar6);
    check('Warga baru 6: overlay muncul', tutVisible(dom2));
    dom2.window.document.dispatchEvent(new dom2.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await sleep(700);
    check('Escape: overlay tertutup', !tutVisible(dom2));
    const me6 = (await api(jar6, '/api/me')).data.citizen;
    check('Escape: /api/me tutorial_done = 1', me6?.tutorial_done === 1, `tutorial_done=${me6?.tutorial_done}`);
    dom2.window.close(); dom2 = null;
    dom2 = await bootDom(BASE + '/#/dashboard', jar6);
    check('Login ulang warga 6: overlay TIDAK muncul lagi setelah Escape', !tutVisible(dom2));
    dom2.window.close(); dom2 = null;

    // --- (10b) Escape saat replay (Buku Panduan) juga menutup; done tetap 1.
    dom.window.location.hash = '#/book';
    await sleep(900);
    doc.querySelector('[data-replay-tutorial]').click();
    await sleep(500);
    check('Replay (Escape): overlay muncul lagi dari Buku Panduan', tutVisible(dom));
    dom.window.document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await sleep(700);
    check('Replay (Escape): overlay tertutup lewat Escape', !tutVisible(dom));
    const me6b = (await api(jar, '/api/me')).data.citizen;
    check('Replay (Escape): tutorial_done tetap 1', me6b?.tutorial_done === 1, `tutorial_done=${me6b?.tutorial_done}`);

    // --- (10c) Escape saat overlay SUDAH tertutup: tidak membuka apa pun,
    // tidak error — dashboard tetap jalan (overlay tetap tertutup).
    dom.window.document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await sleep(300);
    check('Escape tanpa overlay: overlay tetap tertutup', !tutVisible(dom));

    // --- (11) v8.0.0: tombol "Kembali" + titik selesai bisa diklik.
    const jar7 = makeJar();
    const r7 = await api(jar7, '/api/auth/register', { email: 'domTut7@test.local', password: 'rahasia123', username: 'warga_tut7' });
    check('Daftar warga_tut7 (API)', r7.status === 200 && r7.data.ok);
    dom2 = await bootDom(BASE + '/#/dashboard', jar7);
    const doc7 = dom2.window.document;
    check('Warga baru 7: overlay muncul', tutVisible(dom2));
    check('Langkah 1: tombol "Kembali" ada tapi TERSEMBUNYI',
      !!doc7.querySelector('#tutorial-back') && doc7.querySelector('#tutorial-back').hidden);
    doc7.querySelector('#tutorial-next').click();
    await sleep(700);
    check('Langkah 2: label "Langkah 2 dari 7"', tutLabel(dom2).includes('Langkah 2 dari 7'), tutLabel(dom2));
    check('Langkah 2: tombol "Kembali" MUNCUL', backVisible(dom2));
    doc7.querySelector('#tutorial-next').click();
    await sleep(700);
    check('Langkah 3: label "Langkah 3 dari 7"', tutLabel(dom2).includes('Langkah 3 dari 7'), tutLabel(dom2));
    check('Langkah 3: 2 titik selesai (tombol, bisa diklik)',
      doc7.querySelectorAll('#tutorial-dots button.tutorial-dot.done').length === 2);
    doc7.querySelector('#tutorial-back').click();
    await sleep(700);
    check('Kembali: mundur ke "Langkah 2 dari 7"', tutLabel(dom2).includes('Langkah 2 dari 7'), tutLabel(dom2));
    check('Kembali: judul langkah 2 tentang energi',
      (doc7.querySelector('#tutorial-title')?.textContent || '').includes('Energi adalah bahan bakarmu'));
    doc7.querySelector('#tutorial-back').click();
    await sleep(700);
    check('Kembali: mundur ke "Langkah 1 dari 7"', tutLabel(dom2).includes('Langkah 1 dari 7'), tutLabel(dom2));
    check('Langkah 1 lagi: tombol "Kembali" TERSEMBUNYI', !backVisible(dom2));
    const me7a = (await api(jar7, '/api/me')).data.citizen;
    check('Navigasi mundur: tutorial_done tetap 0 (belum selesai)', me7a?.tutorial_done === 0, `tutorial_done=${me7a?.tutorial_done}`);
    // --- (11b) Titik selesai bisa diklik; titik depan tidak.
    doc7.querySelector('#tutorial-next').click();
    await sleep(700);
    doc7.querySelector('#tutorial-next').click();
    await sleep(700);
    check('Langkah 3 lagi: label "Langkah 3 dari 7"', tutLabel(dom2).includes('Langkah 3 dari 7'), tutLabel(dom2));
    doc7.querySelector('#tutorial-dots button.tutorial-dot.done').click();
    await sleep(700);
    check('Klik titik 1 (selesai): lompat kembali ke "Langkah 1 dari 7"', tutLabel(dom2).includes('Langkah 1 dari 7'), tutLabel(dom2));
    const futureDot = doc7.querySelector('#tutorial-dots .tutorial-dot:not(.done):not(.active)');
    check('Titik depan ada (bukan tombol)', !!futureDot && futureDot.tagName !== 'BUTTON');
    futureDot.click();
    await sleep(500);
    check('Klik titik depan: tetap di "Langkah 1 dari 7"', tutLabel(dom2).includes('Langkah 1 dari 7'), tutLabel(dom2));
    // --- (11c) Selesaikan tur setelah bolak-balik → tetap permanen.
    for (let step = 2; step <= 7; step++) {
      doc7.querySelector('#tutorial-next').click();
      await sleep(700);
    }
    check('Langkah 7 (setelah bolak-balik): tombol "BUKA CHAT GLOBAL"',
      (doc7.querySelector('#tutorial-next')?.textContent || '').trim() === 'BUKA CHAT GLOBAL');
    doc7.querySelector('#tutorial-next').click();
    await sleep(700);
    check('Selesai (setelah bolak-balik): overlay tertutup', !tutVisible(dom2));
    const me7b = (await api(jar7, '/api/me')).data.citizen;
    check('Selesai (setelah bolak-balik): tutorial_done = 1', me7b?.tutorial_done === 1, `tutorial_done=${me7b?.tutorial_done}`);
    dom2.window.close(); dom2 = null;
    dom2 = await bootDom(BASE + '/#/dashboard', jar7);
    check('Login ulang warga 7: overlay TIDAK muncul lagi', !tutVisible(dom2));
    dom2.window.close(); dom2 = null;

    // --- (12) v8.0.0: navigasi keyboard panah (→ lanjut, ← kembali).
    const jar8 = makeJar();
    const r8 = await api(jar8, '/api/auth/register', { email: 'domTut8@test.local', password: 'rahasia123', username: 'warga_tut8' });
    check('Daftar warga_tut8 (API)', r8.status === 200 && r8.data.ok);
    dom2 = await bootDom(BASE + '/#/dashboard', jar8);
    const doc8 = dom2.window.document;
    const arrow = (key) => dom2.window.document.dispatchEvent(new dom2.window.KeyboardEvent('keydown', { key, bubbles: true }));
    check('Warga baru 8: overlay muncul', tutVisible(dom2));
    check('Panah: tombol Lanjut ber-title petunjuk "→"',
      (doc8.querySelector('#tutorial-next')?.title || '').includes('→'));
    check('Panah: tombol Kembali ber-title petunjuk "←"',
      (doc8.querySelector('#tutorial-back')?.title || '').includes('←'));
    arrow('ArrowRight');
    await sleep(700);
    check('ArrowRight: maju ke "Langkah 2 dari 7"', tutLabel(dom2).includes('Langkah 2 dari 7'), tutLabel(dom2));
    arrow('ArrowRight');
    await sleep(700);
    check('ArrowRight: maju ke "Langkah 3 dari 7"', tutLabel(dom2).includes('Langkah 3 dari 7'), tutLabel(dom2));
    arrow('ArrowLeft');
    await sleep(700);
    check('ArrowLeft: mundur ke "Langkah 2 dari 7"', tutLabel(dom2).includes('Langkah 2 dari 7'), tutLabel(dom2));
    arrow('ArrowLeft');
    await sleep(700);
    check('ArrowLeft: mundur ke "Langkah 1 dari 7"', tutLabel(dom2).includes('Langkah 1 dari 7'), tutLabel(dom2));
    arrow('ArrowLeft');
    await sleep(500);
    check('ArrowLeft di langkah 1: tetap di "Langkah 1 dari 7"', tutLabel(dom2).includes('Langkah 1 dari 7'), tutLabel(dom2));
    const me8a = (await api(jar8, '/api/me')).data.citizen;
    check('Navigasi panah: tutorial_done tetap 0 (belum selesai)', me8a?.tutorial_done === 0, `tutorial_done=${me8a?.tutorial_done}`);
    // --- (12b) ArrowRight di langkah terakhir = selesai (BUKA CHAT GLOBAL).
    for (let step = 2; step <= 7; step++) { arrow('ArrowRight'); await sleep(700); }
    check('Langkah 7 (panah): tombol "BUKA CHAT GLOBAL"',
      (doc8.querySelector('#tutorial-next')?.textContent || '').trim() === 'BUKA CHAT GLOBAL');
    arrow('ArrowRight');
    await sleep(700);
    check('ArrowRight di langkah 7: overlay tertutup (selesai)', !tutVisible(dom2));
    const me8b = (await api(jar8, '/api/me')).data.citizen;
    check('ArrowRight di langkah 7: tutorial_done = 1', me8b?.tutorial_done === 1, `tutorial_done=${me8b?.tutorial_done}`);
    dom2.window.close(); dom2 = null;
    dom2 = await bootDom(BASE + '/#/dashboard', jar8);
    check('Login ulang warga 8: overlay TIDAK muncul lagi', !tutVisible(dom2));
    // --- (12c) Panah saat overlay tertutup: tidak membuka apa pun.
    arrow('ArrowRight');
    await sleep(300);
    check('Panah tanpa overlay: overlay tetap tertutup', !tutVisible(dom2));
    dom2.window.close(); dom2 = null;

    // --- (13) v8.0.0: geser sentuh (swipe) + aksesibilitas titik.
    const jar9 = makeJar();
    const r9 = await api(jar9, '/api/auth/register', { email: 'domTut9@test.local', password: 'rahasia123', username: 'warga_tut9' });
    check('Daftar warga_tut9 (API)', r9.status === 200 && r9.data.ok);
    dom2 = await bootDom(BASE + '/#/dashboard', jar9);
    const doc9 = dom2.window.document;
    // jsdom tidak punya Touch — tiru sentuhan lewat Event + changedTouches.
    const swipe = (x0, y0, x1, y1) => {
      const modal = doc9.querySelector('#tutorial-modal');
      for (const [type, x, y] of [['touchstart', x0, y0], ['touchend', x1, y1]]) {
        const ev = new dom2.window.Event(type, { bubbles: true, cancelable: true });
        Object.defineProperty(ev, 'changedTouches', { value: [{ clientX: x, clientY: y }] });
        modal.dispatchEvent(ev);
      }
    };
    check('Warga baru 9: overlay muncul', tutVisible(dom2));
    const dots9 = doc9.querySelector('#tutorial-dots');
    check('Titik: wadah BUKAN aria-hidden (isinya ada tombol)',
      dots9.getAttribute('aria-hidden') === null);
    check('Titik: wadah role="group" + aria-label "Langkah tutorial"',
      dots9.getAttribute('role') === 'group' && (dots9.getAttribute('aria-label') || '').includes('Langkah tutorial'));
    check('Titik: titik aktif ber-aria-current="step"',
      doc9.querySelector('#tutorial-dots .tutorial-dot.active')?.getAttribute('aria-current') === 'step');
    swipe(200, 100, 100, 100);
    await sleep(700);
    check('Swipe kiri: maju ke "Langkah 2 dari 7"', tutLabel(dom2).includes('Langkah 2 dari 7'), tutLabel(dom2));
    check('Titik: titik selesai ber-aria-label "Kembali ke langkah 1"',
      doc9.querySelector('#tutorial-dots button.tutorial-dot.done')?.getAttribute('aria-label') === 'Kembali ke langkah 1');
    swipe(100, 100, 200, 100);
    await sleep(700);
    check('Swipe kanan: mundur ke "Langkah 1 dari 7"', tutLabel(dom2).includes('Langkah 1 dari 7'), tutLabel(dom2));
    swipe(100, 100, 200, 100);
    await sleep(500);
    check('Swipe kanan di langkah 1: tetap di "Langkah 1 dari 7"', tutLabel(dom2).includes('Langkah 1 dari 7'), tutLabel(dom2));
    swipe(200, 100, 180, 100);
    await sleep(500);
    check('Swipe kecil (<40px): tetap di "Langkah 1 dari 7"', tutLabel(dom2).includes('Langkah 1 dari 7'), tutLabel(dom2));
    swipe(100, 200, 100, 100);
    await sleep(500);
    check('Swipe vertikal: tetap di "Langkah 1 dari 7"', tutLabel(dom2).includes('Langkah 1 dari 7'), tutLabel(dom2));
    const me9a = (await api(jar9, '/api/me')).data.citizen;
    check('Navigasi swipe: tutorial_done tetap 0 (belum selesai)', me9a?.tutorial_done === 0, `tutorial_done=${me9a?.tutorial_done}`);
    // --- (13b) Swipe kiri sampai langkah 7 = selesai.
    for (let step = 2; step <= 7; step++) { swipe(200, 100, 100, 100); await sleep(700); }
    check('Langkah 7 (swipe): tombol "BUKA CHAT GLOBAL"',
      (doc9.querySelector('#tutorial-next')?.textContent || '').trim() === 'BUKA CHAT GLOBAL');
    swipe(200, 100, 100, 100);
    await sleep(700);
    check('Swipe kiri di langkah 7: overlay tertutup (selesai)', !tutVisible(dom2));
    const me9b = (await api(jar9, '/api/me')).data.citizen;
    check('Swipe kiri di langkah 7: tutorial_done = 1', me9b?.tutorial_done === 1, `tutorial_done=${me9b?.tutorial_done}`);
    dom2.window.close(); dom2 = null;
    dom2 = await bootDom(BASE + '/#/dashboard', jar9);
    check('Login ulang warga 9: overlay TIDAK muncul lagi', !tutVisible(dom2));
    // --- (13c) Swipe saat overlay tertutup: tidak membuka apa pun.
    swipe(200, 100, 100, 100);
    await sleep(300);
    check('Swipe tanpa overlay: overlay tetap tertutup', !tutVisible(dom2));
    dom2.window.close(); dom2 = null;

    // --- (14) v8.0.0: fokus dialog (ARIA APG) — fokus masuk ke tombol
    // "Lanjut" saat dibuka, kembali ke pemicu saat ditutup.
    const jar10 = makeJar();
    const r10 = await api(jar10, '/api/auth/register', { email: 'domTut10@test.local', password: 'rahasia123', username: 'warga_tut10' });
    check('Daftar warga_tut10 (API)', r10.status === 200 && r10.data.ok);
    dom2 = await bootDom(BASE + '/#/dashboard', jar10);
    const doc10 = dom2.window.document;
    check('Warga baru 10: overlay muncul', tutVisible(dom2));
    check('Fokus: saat dibuka, fokus ada di tombol "Lanjut" (#tutorial-next)',
      doc10.activeElement === doc10.querySelector('#tutorial-next'));
    doc10.querySelector('#tutorial-next').click();
    await sleep(700);
    check('Fokus: setelah maju ke langkah 2, fokus TETAP di tombol "Lanjut"',
      doc10.activeElement === doc10.querySelector('#tutorial-next'));
    doc10.querySelector('#tutorial-skip').click();
    await sleep(700);
    check('Tutup (Lewati): overlay tertutup', !tutVisible(dom2));
    check('Fokus: setelah ditutup (buka otomatis), fokus ke judul halaman dashboard (#page h2)',
      doc10.activeElement === doc10.querySelector('#page h2'));
    const me10 = (await api(jar10, '/api/me')).data.citizen;
    check('Tutup (Lewati): tutorial_done = 1', me10?.tutorial_done === 1, `tutorial_done=${me10?.tutorial_done}`);
    dom2.window.close(); dom2 = null;
    // --- (14b) Replay: fokus kembali ke tombol pemicu saat ditutup (Escape).
    dom.window.location.hash = '#/book';
    await sleep(900);
    const replayBtn = doc.querySelector('[data-replay-tutorial]');
    check('Replay (fokus): tombol "LIHAT TUTORIAL LAGI" ada', !!replayBtn);
    replayBtn.focus();
    check('Replay (fokus): tombol pemicu bisa difokuskan', doc.activeElement === replayBtn);
    replayBtn.click();
    await sleep(500);
    check('Replay (fokus): overlay muncul lagi', tutVisible(dom));
    check('Replay (fokus): fokus pindah ke tombol "Lanjut"',
      doc.activeElement === doc.querySelector('#tutorial-next'));
    dom.window.document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await sleep(700);
    check('Replay (fokus): Escape menutup overlay', !tutVisible(dom));
    // Pemicu replay sudah tidak ada (langkah 1 memindahkan halaman ke
    // #/dashboard) — rantai kembali jatuh ke judul halaman dashboard.
    check('Replay (fokus): fokus ke judul halaman dashboard (#page h2, pemicu sudah tidak ada)',
      doc.activeElement === doc.querySelector('#page h2'));
    const me10b = (await api(jar, '/api/me')).data.citizen;
    check('Replay (fokus): tutorial_done tetap 1', me10b?.tutorial_done === 1, `tutorial_done=${me10b?.tutorial_done}`);
    dom.window.close(); dom = null;

    // --- (15) v8.1.02: perangkap fokus (focus trap, ARIA APG) — Tab
    // melingkar di dalam dialog, tidak keluar ke halaman belakang.
    const jar11 = makeJar();
    const r11 = await api(jar11, '/api/auth/register', { email: 'domTut11@test.local', password: 'rahasia123', username: 'warga_tut11' });
    check('Daftar warga_tut11 (API)', r11.status === 200 && r11.data.ok);
    dom2 = await bootDom(BASE + '/#/dashboard', jar11);
    const doc11 = dom2.window.document;
    const tab = (shift = false) => {
      const ev = new dom2.window.KeyboardEvent('keydown', { key: 'Tab', shiftKey: shift, bubbles: true, cancelable: true });
      dom2.window.document.dispatchEvent(ev);
      return ev;
    };
    check('Warga baru 11: overlay muncul', tutVisible(dom2));
    check('Trap: saat dibuka, fokus di tombol "Lanjut" (elemen terakhir langkah 1)',
      doc11.activeElement === doc11.querySelector('#tutorial-next'));
    const evTab1 = tab();
    check('Trap: Tab di "Lanjut" (terakhir) dicegat (preventDefault)',
      evTab1.defaultPrevented);
    check('Trap: Tab di "Lanjut" (terakhir) melingkar ke tombol ✕ (pertama)',
      doc11.activeElement === doc11.querySelector('#tutorial-close'));
    const evShift1 = tab(true);
    check('Trap: Shift+Tab di tombol ✕ (pertama) dicegat (preventDefault)',
      evShift1.defaultPrevented);
    check('Trap: Shift+Tab di tombol ✕ (pertama) melingkar ke "Lanjut" (terakhir)',
      doc11.activeElement === doc11.querySelector('#tutorial-next'));
    doc11.querySelector('#tutorial-skip').focus();
    const evTabMid = tab();
    check('Trap: Tab di tengah ("Lewati") TIDAK dicegat',
      !evTabMid.defaultPrevented);
    check('Trap: Tab di tengah ("Lewati") fokus tetap di tempat',
      doc11.activeElement === doc11.querySelector('#tutorial-skip'));
    // Langkah 2: elemen fokus bertambah (titik langkah 1 + "Kembali").
    doc11.querySelector('#tutorial-next').click();
    await sleep(700);
    check('Trap: maju ke "Langkah 2 dari 7"', tutLabel(dom2).includes('Langkah 2 dari 7'), tutLabel(dom2));
    doc11.querySelector('#tutorial-next').focus();
    const evTab2 = tab();
    check('Trap (langkah 2): Tab di "Lanjut" dicegat + melingkar ke tombol ✕',
      evTab2.defaultPrevented && doc11.activeElement === doc11.querySelector('#tutorial-close'));
    doc11.querySelector('#tutorial-close').focus();
    const evShift2 = tab(true);
    check('Trap (langkah 2): Shift+Tab di tombol ✕ dicegat + melingkar ke "Lanjut"',
      evShift2.defaultPrevented && doc11.activeElement === doc11.querySelector('#tutorial-next'));
    const me11a = (await api(jar11, '/api/me')).data.citizen;
    check('Trap: navigasi Tab TIDAK mengubah tutorial_done (tetap 0)',
      me11a?.tutorial_done === 0, `tutorial_done=${me11a?.tutorial_done}`);
    // --- (15b) Tab saat overlay tertutup: tidak dicegat, tidak membuka apa pun.
    doc11.querySelector('#tutorial-skip').click();
    await sleep(700);
    check('Trap: Lewati menutup overlay', !tutVisible(dom2));
    const evTabClosed = tab();
    check('Trap: Tab saat overlay tertutup TIDAK dicegat',
      !evTabClosed.defaultPrevented);
    check('Trap: Tab saat overlay tertutup tidak membuka overlay', !tutVisible(dom2));
    // --- (16) v8.1.18: pengumuman langkah (live region ARIA APG) —
    // isi langkah diumumkan pembaca layar saat pindah langkah.
    const jar12 = makeJar();
    const r12 = await api(jar12, '/api/auth/register', { email: 'domTut12@test.local', password: 'rahasia123', username: 'warga_tut12' });
    check('Daftar warga_tut12 (API)', r12.status === 200 && r12.data.ok);
    dom2 = await bootDom(BASE + '/#/dashboard', jar12);
    const doc12 = dom2.window.document;
    const liveEl = () => doc12.querySelector('#tutorial-step');
    const liveText = () => liveEl()?.textContent || '';
    check('Warga baru 12: overlay muncul', tutVisible(dom2));
    check('Live region: #tutorial-step ada', !!liveEl());
    check('Live region: aria-live="polite"', liveEl()?.getAttribute('aria-live') === 'polite',
      `aria-live=${liveEl()?.getAttribute('aria-live')}`);
    check('Live region: aria-atomic="true"', liveEl()?.getAttribute('aria-atomic') === 'true',
      `aria-atomic=${liveEl()?.getAttribute('aria-atomic')}`);
    check('Live region: judul + label + teks ada DI DALAM live region',
      !!liveEl()?.querySelector('#tutorial-title') && !!liveEl()?.querySelector('#tutorial-step-label') && !!liveEl()?.querySelector('#tutorial-text'));
    check('Live region (langkah 1): berisi judul langkah 1',
      liveText().includes('Selamat datang di Parlementer!'), liveText().slice(0, 80));
    check('Live region (langkah 1): berisi "Langkah 1 dari 7"',
      liveText().includes('Langkah 1 dari 7'), tutLabel(dom2));
    doc12.querySelector('#tutorial-next').click();
    await sleep(700);
    check('Live region (langkah 2, tombol Lanjut): berisi judul langkah 2',
      liveText().includes('Energi adalah bahan bakarmu'), liveText().slice(0, 80));
    check('Live region (langkah 2): berisi "Langkah 2 dari 7"',
      liveText().includes('Langkah 2 dari 7'), tutLabel(dom2));
    const arrow12 = (key) => dom2.window.document.dispatchEvent(new dom2.window.KeyboardEvent('keydown', { key, bubbles: true }));
    arrow12('ArrowRight');
    await sleep(700);
    check('Live region (langkah 3, ArrowRight): berisi judul langkah 3',
      liveText().includes('Ambil pasokan harianmu'), liveText().slice(0, 80));
    check('Live region (langkah 3): berisi "Langkah 3 dari 7"',
      liveText().includes('Langkah 3 dari 7'), tutLabel(dom2));
    arrow12('ArrowLeft');
    await sleep(700);
    check('Live region (langkah 2, ArrowLeft): kembali berisi judul langkah 2',
      liveText().includes('Energi adalah bahan bakarmu'), liveText().slice(0, 80));
    doc12.querySelector('#tutorial-back').click();
    await sleep(700);
    check('Live region (langkah 1, tombol Kembali): kembali berisi judul langkah 1',
      liveText().includes('Selamat datang di Parlementer!'), liveText().slice(0, 80));
    check('Live region (langkah 1): berisi "Langkah 1 dari 7"',
      liveText().includes('Langkah 1 dari 7'), tutLabel(dom2));
    const me12a = (await api(jar12, '/api/me')).data.citizen;
    check('Live region: navigasi langkah TIDAK mengubah tutorial_done (tetap 0)',
      me12a?.tutorial_done === 0, `tutorial_done=${me12a?.tutorial_done}`);
    doc12.querySelector('#tutorial-skip').click();
    await sleep(700);
    check('Live region: Lewati menutup overlay', !tutVisible(dom2));
    const me12b = (await api(jar12, '/api/me')).data.citizen;
    check('Live region: Lewati menandai tutorial_done = 1', me12b?.tutorial_done === 1, `tutorial_done=${me12b?.tutorial_done}`);
    dom2.window.close(); dom2 = null;

    // --- (17) v8.1.21: tutorial mengingat langkah terakhir — tampil
    // otomatis dilanjutkan dari langkah tersimpan; replay dari langkah 1.
    const jar13 = makeJar();
    const r13 = await api(jar13, '/api/auth/register', { email: 'domTut13@test.local', password: 'rahasia123', username: 'warga_tut13' });
    check('Daftar warga_tut13 (API)', r13.status === 200 && r13.data.ok);
    dom2 = await bootDom(BASE + '/#/dashboard', jar13);
    const doc13 = dom2.window.document;
    const ls13 = () => dom2.window.localStorage.getItem('parlementer_tutorial_step');
    check('Warga baru 13: overlay muncul', tutVisible(dom2));
    check('Resume: langkah 1 tersimpan di localStorage ("0")', ls13() === '0', `saved=${ls13()}`);
    doc13.querySelector('#tutorial-next').click();
    await sleep(700);
    doc13.querySelector('#tutorial-next').click();
    await sleep(700);
    check('Resume: maju ke "Langkah 3 dari 7"', tutLabel(dom2).includes('Langkah 3 dari 7'), tutLabel(dom2));
    check('Resume: langkah 3 tersimpan di localStorage ("2")', ls13() === '2', `saved=${ls13()}`);
    const me13a = (await api(jar13, '/api/me')).data.citizen;
    check('Resume: navigasi TIDAK mengubah tutorial_done (tetap 0)',
      me13a?.tutorial_done === 0, `tutorial_done=${me13a?.tutorial_done}`);
    // Simulasi refresh/tab tertutup di tengah tur (jsdom: localStorage
    // tidak terbawa ke JSDOM baru, jadi sembunyikan modal lalu panggil
    // showTutorial() lagi — jalur yang sama dipakai tampil otomatis).
    check('Resume: showTutorial tersedia di window', typeof dom2.window.showTutorial === 'function');
    doc13.querySelector('#tutorial-modal').hidden = true;
    dom2.window.showTutorial();
    await sleep(500);
    check('Resume: tampil lagi dari langkah tersimpan ("Langkah 3 dari 7")',
      tutVisible(dom2) && tutLabel(dom2).includes('Langkah 3 dari 7'), tutLabel(dom2));
    doc13.querySelector('#tutorial-next').click();
    await sleep(700);
    check('Resume: lanjut ke "Langkah 4 dari 7"', tutLabel(dom2).includes('Langkah 4 dari 7'), tutLabel(dom2));
    check('Resume: langkah 4 tersimpan di localStorage ("3")', ls13() === '3', `saved=${ls13()}`);
    // Replay dari Buku Panduan SELALU mulai dari langkah 1.
    dom2.window.location.hash = '#/book';
    await sleep(900);
    const replay13 = doc13.querySelector('[data-replay-tutorial]');
    check('Resume (replay): tombol "LIHAT TUTORIAL LAGI" ada di Buku Panduan', !!replay13);
    replay13.click();
    await sleep(500);
    check('Resume (replay): overlay muncul lagi', tutVisible(dom2));
    check('Resume (replay): mulai dari "Langkah 1 dari 7" (bukan langkah tersimpan)',
      tutLabel(dom2).includes('Langkah 1 dari 7'), tutLabel(dom2));
    check('Resume (replay): langkah tersimpan ikut direset ("0")', ls13() === '0', `saved=${ls13()}`);
    // Nilai tersimpan yang rusak/di luar jangkauan → langkah 1.
    dom2.window.localStorage.setItem('parlementer_tutorial_step', '99');
    doc13.querySelector('#tutorial-modal').hidden = true;
    dom2.window.showTutorial();
    await sleep(500);
    check('Resume (nilai 99): diabaikan, kembali ke "Langkah 1 dari 7"',
      tutLabel(dom2).includes('Langkah 1 dari 7'), tutLabel(dom2));
    dom2.window.localStorage.setItem('parlementer_tutorial_step', 'bukan-angka');
    doc13.querySelector('#tutorial-modal').hidden = true;
    dom2.window.showTutorial();
    await sleep(500);
    check('Resume (nilai "bukan-angka"): diabaikan, kembali ke "Langkah 1 dari 7"',
      tutLabel(dom2).includes('Langkah 1 dari 7'), tutLabel(dom2));
    doc13.querySelector('#tutorial-skip').click();
    await sleep(700);
    check('Resume: Lewati menutup overlay', !tutVisible(dom2));
    check('Resume: selesai menutup menghapus kunci tersimpan (null)', ls13() === null, `saved=${ls13()}`);
    const me13b = (await api(jar13, '/api/me')).data.citizen;
    check('Resume: Lewati menandai tutorial_done = 1', me13b?.tutorial_done === 1, `tutorial_done=${me13b?.tutorial_done}`);
    dom2.window.close(); dom2 = null;

    // --- (18) 8.1.25: langkah terakhir menjelaskan gerbang chat.
    const jar14 = makeJar();
    const r14 = await api(jar14, '/api/auth/register', { email: 'domTut14@test.local', password: 'rahasia123', username: 'warga_tut14' });
    check('Daftar warga_tut14 (API)', r14.status === 200 && r14.data.ok);
    dom2 = await bootDom(BASE + '/#/dashboard', jar14);
    const doc14 = dom2.window.document;
    const tutText14 = () => doc14.querySelector('#tutorial-text')?.textContent || '';
    const liveText14 = () => doc14.querySelector('#tutorial-step')?.textContent || '';
    check('Warga baru 14: overlay muncul', tutVisible(dom2));
    for (let step = 2; step <= 6; step++) {
      doc14.querySelector('#tutorial-next').click();
      await sleep(700);
    }
    check('Langkah 6: label "Langkah 6 dari 7"', tutLabel(dom2).includes('Langkah 6 dari 7'), tutLabel(dom2));
    check('Langkah 6: teks TIDAK menyebut chat global',
      !tutText14().toLowerCase().includes('chat global'), tutText14().slice(0, 80));
    doc14.querySelector('#tutorial-next').click();
    await sleep(700);
    check('Langkah 7: label "Langkah 7 dari 7"', tutLabel(dom2).includes('Langkah 7 dari 7'), tutLabel(dom2));
    check('Langkah 7: tombol "BUKA CHAT GLOBAL"',
      (doc14.querySelector('#tutorial-next')?.textContent || '').trim() === 'BUKA CHAT GLOBAL');
    check('Langkah 7: teks menyebut "chat global"', tutText14().includes('chat global'), tutText14().slice(0, 120));
    check('Langkah 7: teks menyebut "1 pesan"', tutText14().includes('1 pesan'), tutText14().slice(0, 120));
    check('Langkah 7: teks menyebut mengaktifkan akun',
      tutText14().includes('mengaktifkan akun'), tutText14().slice(0, 120));
    check('Langkah 7: judul tetap tentang partai/negara',
      (doc14.querySelector('#tutorial-title')?.textContent || '').includes('dirikan negara'));
    check('Langkah 7: live region mengumumkan instruksi chat',
      liveText14().includes('chat global') && liveText14().includes('Langkah 7 dari 7'), liveText14().slice(0, 120));
    const me14a = (await api(jar14, '/api/me')).data.citizen;
    check('Gerbang chat: navigasi TIDAK mengubah tutorial_done (tetap 0)',
      me14a?.tutorial_done === 0, `tutorial_done=${me14a?.tutorial_done}`);
    doc14.querySelector('#tutorial-next').click();
    await sleep(700);
    check('Gerbang chat: BUKA CHAT GLOBAL menutup overlay', !tutVisible(dom2));
    const me14b = (await api(jar14, '/api/me')).data.citizen;
    check('Gerbang chat: selesai menandai tutorial_done = 1', me14b?.tutorial_done === 1, `tutorial_done=${me14b?.tutorial_done}`);
    dom2.window.close(); dom2 = null;

    // --- (19) v8.1.29: langkah terakhir mengantar pemain baru ke chat global.
    const jar15 = makeJar();
    const r15 = await api(jar15, '/api/auth/register', { email: 'domTut15@test.local', password: 'rahasia123', username: 'warga_tut15' });
    check('Daftar warga_tut15 (API)', r15.status === 200 && r15.data.ok);
    dom2 = await bootDom(BASE + '/#/dashboard', jar15);
    const doc15 = dom2.window.document;
    const tutText15 = () => doc15.querySelector('#tutorial-text')?.textContent || '';
    check('Warga baru 15: overlay muncul', tutVisible(dom2));
    for (let step = 2; step <= 7; step++) {
      doc15.querySelector('#tutorial-next').click();
      await sleep(700);
    }
    check('Langkah 7: tombol utama "BUKA CHAT GLOBAL"',
      (doc15.querySelector('#tutorial-next')?.textContent || '').trim() === 'BUKA CHAT GLOBAL');
    check('Langkah 7: teks menyebut "BUKA CHAT GLOBAL"', tutText15().includes('BUKA CHAT GLOBAL'), tutText15().slice(0, 120));
    check('Langkah 7: "Lewati" tetap ada (jalan keluar lain, tanpa mengantar)', skipVisible(dom2));
    doc15.querySelector('#tutorial-next').click();
    await sleep(900);
    check('BUKA CHAT GLOBAL: overlay tertutup', !tutVisible(dom2));
    check('BUKA CHAT GLOBAL: halaman pindah ke #/chat',
      dom2.window.location.hash === '#/chat', dom2.window.location.hash);
    check('BUKA CHAT GLOBAL: halaman chat ter-render (kolom #chat-text ada)',
      !!doc15.querySelector('#chat-text'));
    const me15 = (await api(jar15, '/api/me')).data.citizen;
    check('BUKA CHAT GLOBAL: tutorial_done = 1', me15?.tutorial_done === 1, `tutorial_done=${me15?.tutorial_done}`);
    dom2.window.close(); dom2 = null;
  } finally {
    if (dom) dom.window.close();
    if (dom2) dom2.window.close();
    stop();
  }
  console.log(`\n[tutorial-dom] ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
