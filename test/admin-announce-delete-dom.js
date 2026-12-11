// Parlementer — tes DOM hapus pengumuman Panel Admin pakai dialog konfirmasi kustom (v8.1.30, Lane 15).
// Membuktikan di API + UI (bukan cuma salah satu):
//   (1) Klik HAPUS membuka dialog kustom #confirm-modal (judul HAPUS
//       PENGUMUMAN, pesan + tombol YA, HAPUS) — TANPA window.confirm.
//   (2) BATAL menutup dialog, pengumuman tetap ada (API + daftar).
//   (3) YA, HAPUS menghapus pengumuman (API + daftar ter-render ulang).
//   (4) Escape menutup dialog, pengumuman tetap ada.
//   (5) Klik backdrop menutup dialog, pengumuman tetap ada.
// SENGAJA tanpa stub window.confirm di beforeParse: jsdom mengembalikan
// false untuk confirm() — bila kode masih memanggil confirm(), hapus
// diam-diam batal dan cek (3) gagal. Ini inti regresinya: tombol HAPUS
// pengumuman mati total di browser otomatis, pengumuman duplikat #343
// tidak bisa dihapus otomasi (8 Des 2026; pola yang sama dengan tombol
// BAN, bug #91).
// Jalankan: scripts/test-lane.sh node test/admin-announce-delete-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3489);
const DB_PATH = testDbPath('/tmp/parlementer-admin-announce-delete-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.1.98';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

// Cookie jar per pemain (node fetch tidak menyimpan cookie sendiri).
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
async function api(jar, path, body, method) {
  const res = await jar(path, body === undefined && !method ? undefined : { method: method || 'POST', headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

async function bootDom(url, jarFetchFn) {
  const html = await (await fetch(BASE + '/')).text();
  const htmlNoFonts = html.replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/g, '')
    .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>\s*/g, '');
  const dom = new JSDOM(htmlNoFonts, {
    url,
    resources: 'usable',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) {
      // SENGAJA tanpa window.confirm = () => true (beda dari suite
      // admin lain): hapus pengumuman TIDAK BOLEH lagi bergantung pada
      // confirm() — lihat komentar kepala file.
      window.fetch = jarFetchFn;
    },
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

async function goto(dom, hash) {
  dom.window.location.hash = hash;
  dom.window.route();
  await sleep(1300);
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[admin-announce-delete-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'admin-ann-del-dom-test-secret', ADMIN_BOOTSTRAP_CODE: 'admin-ann-del-dom-bootstrap' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  try {
    await sleep(1200);

    const jarADM = makeJar();
    let r = await api(jarADM, '/api/auth/register', { email: 'anndel_admin@test.local', password: 'rahasia123', username: 'admin_anndel', admin_code: 'admin-ann-del-dom-bootstrap' });
    check('Daftar admin (kode bootstrap)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarADM, '/api/me');
    check('Akun bootstrap menjadi admin', r.data.user.is_admin === true, `is_admin=${r.data.user.is_admin}`);

    r = await api(jarADM, '/api/world');
    check('API /api/world: versi 8.1.98', r.data.version === EXPECTED_VERSION, `version=${r.data.version}`);

    // Dua pengumuman: satu untuk jalur BATAL/Escape/backdrop, satu untuk jalur HAPUS.
    r = await api(jarADM, '/api/admin/announcements', { title: 'Pengumuman Batal', body: 'Isi pengumuman batal.' });
    check('Buat pengumuman 1 (API)', r.status === 200 && r.data.ok && Number.isInteger(r.data.id), `status=${r.status} id=${r.data.id}`);
    const annBatalId = r.data.id;
    r = await api(jarADM, '/api/admin/announcements', { title: 'Pengumuman Hapus', body: 'Isi pengumuman hapus.' });
    check('Buat pengumuman 2 (API)', r.status === 200 && r.data.ok && Number.isInteger(r.data.id), `status=${r.status} id=${r.data.id}`);
    const annHapusId = r.data.id;
    r = await api(jarADM, '/api/admin/announcements');
    // DB segar sudah berisi pengumuman seed (2) — hitung hanya 2 yang
    // dibuat tes ini (berdasarkan id), bukan total daftar.
    const hasBoth = (list) => [annBatalId, annHapusId].every((id) => (list || []).some((a) => a.id === id));
    check('Daftar admin: 2 pengumuman tes ada', r.status === 200 && hasBoth(r.data.announcements), `jumlah=${(r.data.announcements || []).length}`);

    // --- DOM: halaman #/admin/announcements ---
    dom = await bootDom(BASE + '/#/admin/announcements', jarADM);
    const doc = dom.window.document;
    const modal = () => doc.querySelector('#confirm-modal');
    const delButtons = () => [...doc.querySelectorAll('[data-ann-del]')];
    const listTitles = () => [...doc.querySelectorAll('#page .kv b')].map((b) => b.textContent.trim());
    const myDelButtons = () => delButtons().filter((b) => [annBatalId, annHapusId].includes(Number(b.dataset.annDel)));
    check('Halaman pengumuman: 2 tombol HAPUS tes tampil', myDelButtons().length === 2, `tombol=${myDelButtons().length}`);
    check('Halaman pengumuman: kedua judul tampil', listTitles().includes('Pengumuman Batal') && listTitles().includes('Pengumuman Hapus'), listTitles().join('|'));
    check('Dialog konfirmasi: markup #confirm-modal ada + tersembunyi di awal', !!modal() && modal().hidden === true, `hidden=${modal()?.hidden}`);
    check('Dialog konfirmasi: tombol BATAL + YA ada', !!doc.querySelector('#confirm-modal-cancel') && !!doc.querySelector('#confirm-modal-ok'));

    // (1) Klik HAPUS pengumuman 1 → dialog terbuka (tanpa confirm()).
    const btnBatal = delButtons().find((b) => Number(b.dataset.annDel) === annBatalId);
    check('Tombol HAPUS pengumuman 1 ditemukan', !!btnBatal, `id=${annBatalId}`);
    btnBatal.click();
    await sleep(300);
    check('Dialog: terbuka sesudah klik HAPUS', modal().hidden === false, `hidden=${modal().hidden}`);
    check('Dialog: judul HAPUS PENGUMUMAN', doc.querySelector('#confirm-modal-title')?.textContent.trim() === 'HAPUS PENGUMUMAN', doc.querySelector('#confirm-modal-title')?.textContent.trim());
    check('Dialog: pesan hapus pengumuman tampil', (doc.querySelector('#confirm-modal-msg')?.textContent || '').includes('Hapus pengumuman ini?'), doc.querySelector('#confirm-modal-msg')?.textContent);
    check('Dialog: tombol aksi berlabel YA, HAPUS', doc.querySelector('#confirm-modal-ok')?.textContent.trim() === 'YA, HAPUS', doc.querySelector('#confirm-modal-ok')?.textContent.trim());

    // (2) BATAL → dialog tertutup, pengumuman tetap ada.
    doc.querySelector('#confirm-modal-cancel').click();
    await sleep(400);
    check('Dialog: tertutup sesudah BATAL', modal().hidden === true, `hidden=${modal().hidden}`);
    r = await api(jarADM, '/api/admin/announcements');
    check('BATAL: 2 pengumuman tes tetap ada (API)', hasBoth(r.data.announcements), `jumlah=${(r.data.announcements || []).length}`);

    // (4) Escape → dialog tertutup, pengumuman tetap ada.
    delButtons().find((b) => Number(b.dataset.annDel) === annBatalId).click();
    await sleep(300);
    check('Dialog: terbuka lagi sesudah klik HAPUS ke-2', modal().hidden === false, `hidden=${modal().hidden}`);
    doc.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await sleep(400);
    check('Dialog: tertutup sesudah Escape', modal().hidden === true, `hidden=${modal().hidden}`);
    r = await api(jarADM, '/api/admin/announcements');
    check('Escape: 2 pengumuman tes tetap ada (API)', hasBoth(r.data.announcements), `jumlah=${(r.data.announcements || []).length}`);

    // (5) Klik backdrop → dialog tertutup, pengumuman tetap ada.
    delButtons().find((b) => Number(b.dataset.annDel) === annBatalId).click();
    await sleep(300);
    check('Dialog: terbuka lagi sesudah klik HAPUS ke-3', modal().hidden === false, `hidden=${modal().hidden}`);
    modal().dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));
    await sleep(400);
    check('Dialog: tertutup sesudah klik backdrop', modal().hidden === true, `hidden=${modal().hidden}`);
    r = await api(jarADM, '/api/admin/announcements');
    check('Backdrop: 2 pengumuman tes tetap ada (API)', hasBoth(r.data.announcements), `jumlah=${(r.data.announcements || []).length}`);

    // (3) YA, HAPUS pada pengumuman 2 → terhapus (API + daftar).
    delButtons().find((b) => Number(b.dataset.annDel) === annHapusId).click();
    await sleep(300);
    check('Dialog: terbuka sesudah klik HAPUS pengumuman 2', modal().hidden === false, `hidden=${modal().hidden}`);
    doc.querySelector('#confirm-modal-ok').click();
    await sleep(1500);
    r = await api(jarADM, '/api/admin/announcements');
    const remainingMine = (r.data.announcements || []).filter((a) => [annBatalId, annHapusId].includes(a.id));
    check('YA, HAPUS: tinggal 1 pengumuman tes (API)', remainingMine.length === 1, `jumlah=${remainingMine.length}`);
    check('YA, HAPUS: yang tersisa pengumuman 1', remainingMine[0]?.id === annBatalId, `id=${remainingMine[0]?.id}`);
    check('YA, HAPUS: daftar ter-render ulang tanpa judul yang dihapus', myDelButtons().length === 1 && !listTitles().includes('Pengumuman Hapus') && listTitles().includes('Pengumuman Batal'), `tombol=${myDelButtons().length} judul=${listTitles().join('|')}`);
    r = await api(jarADM, `/api/admin/announcements/${annHapusId}/delete`, {});
    check('Hapus pengumuman yang sama lagi → 404', r.status === 404, `status=${r.status}`);
  } finally {
    if (dom) { try { dom.window.close(); } catch {} }
    stop();
  }
  console.log(`\n[admin-announce-delete-dom] ${passed} lolos, ${failed} gagal.`);
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
