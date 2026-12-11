// Parlementer — tes DOM Tarik Bahan Perusahaan ke Inventaris (v8.1.92,
// DP #137, jsdom + server sungguhan).
// Membuktikan:
//   (1) Pemilik mendirikan Pabrik + isi stok 10× Besi Mentah T1 dan
//       6× Besi Mentah T2 (stok BERTINGKAT).
//   (2) DOM: pemilik melihat tombol TARIK BAHAN ([data-withdrawco]) +
//       pilihan bahan menampilkan jumlah + tingkatan ("Besi Mentah T1
//       (10×)", "Besi Mentah T2 (6×)"); pemain lain TIDAK melihatnya.
//   (3) Guard: bukan pemilik tarik -> 403; tarik melebihi stok -> 400;
//       perusahaan tidak ada -> 404; stok tidak berubah setelah
//       penolakan itu.
//   (4) Pemilik tarik sebagian 4× T1 -> 200: stok 6, inventaris 84.
//   (5) Pemilik tarik sisa 6× T1 -> 200: baris stok T1 hilang,
//       inventaris kembali 90 (seperti sebelum isi stok).
//   (6) Pemilik tarik 6× T2 lewat KLIK tombol di DOM -> 200: stok T2
//       habis, inventaris T2 kembali; tombol TARIK BAHAN hilang karena
//       stok perusahaan kini kosong.
//   (7) Statis: app.js memuat data-withdrawco + endpoint
//       /api/companies/:id/withdraw-stock; panduan CARA KERJA menyebut
//       TARIK BAHAN; total panduan tetap 278 (tidak ada entri baru).
// Jalankan: node test/company-withdraw-stock-dom.js  (atau:
// npm run test:company-withdraw-stock-dom)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3518);
const DB_PATH = testDbPath('/tmp/parlementer-company-withdraw-stock-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.1.98';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

function makeJar(base) {
  let cookie = '';
  return async (url, opts = {}) => {
    const full = typeof url === 'string' && url.startsWith('/') ? base + url : url;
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

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[company-withdraw-stock-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'company-withdraw-stock-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  let domB = null;
  try {
    let up = false;
    for (let i = 0; i < 120 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[company-withdraw-stock-dom] server tidak menyala'); process.exitCode = 1; return; }

    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.1.98', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // --- (1) Daftarkan pemilik + pemain lain; siapkan emas + bahan ---
    const jarA = makeJar(BASE);
    const jarB = makeJar(BASE);
    let r = await api(jarA, '/api/auth/register', { email: 'domTarik@test.local', password: 'rahasia123', username: 'warga_tarik' });
    check('Daftar pemilik (API)', r.status === 200 && r.data.ok);
    r = await api(jarB, '/api/auth/register', { email: 'domLihat@test.local', password: 'rahasia123', username: 'warga_lihat' });
    check('Daftar pemain lain (API)', r.status === 200 && r.data.ok);
    const db = new DatabaseSync(DB_PATH);
    const aId = db.prepare("SELECT c.id FROM citizens c JOIN users u ON u.id = c.user_id WHERE u.username = 'warga_tarik'").get().id;
    db.prepare('UPDATE citizens SET gold = 500 WHERE id = ?').run(aId);
    for (const nm of ['Besi Mentah', 'Kayu', 'Batu Bara', 'Bahan Bangunan', 'Elektronik']) {
      const cid = db.prepare('SELECT id FROM commodities WHERE name = ?').get(nm)?.id;
      if (cid) db.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,1,100) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = qty + 100').run(aId, cid);
    }
    // Stok T2 untuk menguji tarik bertingkat: 6× Besi Mentah T2.
    const besiId = db.prepare("SELECT id FROM commodities WHERE name = 'Besi Mentah'").get().id;
    db.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,2,6)').run(aId, besiId);
    db.close();

    r = await api(jarA, '/api/companies', { type: 'factory', name: 'Pabrik Tarik', resource: 'Bahan Bangunan' });
    check('Pemilik mendirikan Pabrik Tarik (API)', r.status === 200 && !!r.data.companyId, `status=${r.status} ${r.data.error || ''}`);
    const coId = r.data.companyId;

    r = await api(jarA, `/api/companies/${coId}/stock`, { commodity: 'Besi Mentah', tier: 1, qty: 10 });
    check('Isi stok 10× Besi Mentah T1', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
    r = await api(jarA, `/api/companies/${coId}/stock`, { commodity: 'Besi Mentah', tier: 2, qty: 6 });
    check('Isi stok 6× Besi Mentah T2', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
    const db2 = new DatabaseSync(DB_PATH);
    check('DB: inventaris pemilik tinggal 80× Besi T1', db2.prepare('SELECT qty FROM inventory WHERE citizen_id = ? AND commodity_id = ? AND tier = 1').get(aId, besiId)?.qty === 80);
    check('DB: inventaris T2 pemilik habis (6 -> 0, baris terhapus)', !db2.prepare('SELECT qty FROM inventory WHERE citizen_id = ? AND commodity_id = ? AND tier = 2').get(aId, besiId));
    check('DB: stok perusahaan 10× Besi T1 + 6× Besi T2', db2.prepare('SELECT qty FROM company_stock WHERE company_id = ? AND commodity_id = ? AND tier = 1').get(coId, besiId)?.qty === 10
      && db2.prepare('SELECT qty FROM company_stock WHERE company_id = ? AND commodity_id = ? AND tier = 2').get(coId, besiId)?.qty === 6);
    db2.close();

    // --- (2) DOM: tombol + pilihan TARIK BAHAN hanya untuk pemilik ---
    dom = await bootDom(BASE + '/#/companies', jarA);
    const doc = dom.window.document;
    const pageTxt = doc.querySelector('#page')?.textContent || '';
    check('Pemilik: tombol TARIK BAHAN ada di kartunya', !!doc.querySelector('[data-withdrawco]'));
    const wSel = doc.querySelector('[id^="withdraw-commodity-"]');
    const wOpts = wSel ? [...wSel.options].map((o) => o.textContent) : [];
    check('Pemilik: pilihan menampilkan jumlah + tingkatan T1 (10×)', wOpts.some((t) => t.includes('Besi Mentah') && t.includes('T1') && t.includes('10')), wOpts.join(' | '));
    check('Pemilik: pilihan menampilkan jumlah + tingkatan T2 (6×)', wOpts.some((t) => t.includes('Besi Mentah') && t.includes('T2') && t.includes('6')), wOpts.join(' | '));
    check('Pemilik: melihat Pabrik Tarik di PERUSAHAANKU', pageTxt.includes('Pabrik Tarik'));
    check('Pemilik: penjelasan TARIK BAHAN ada di kartu', pageTxt.includes('TARIK BAHAN'));
    domB = await bootDom(BASE + '/#/companies', jarB);
    const docB = domB.window.document;
    check('Pemain lain: TIDAK ada tombol TARIK BAHAN', !docB.querySelector('[data-withdrawco]'));
    check('Pemain lain: melihat Pabrik Tarik di SEMUA PERUSAHAAN', (docB.querySelector('#page')?.textContent || '').includes('Pabrik Tarik'));

    // --- (3) Guard: 403 + 400 + 404 ---
    r = await api(jarB, `/api/companies/${coId}/withdraw-stock`, { commodity: 'Besi Mentah', tier: 1, qty: 1 });
    check('Bukan pemilik tarik -> 403', r.status === 403, `status=${r.status}`);
    r = await api(jarA, `/api/companies/${coId}/withdraw-stock`, { commodity: 'Besi Mentah', tier: 1, qty: 11 });
    check('Tarik melebihi stok (11 > 10) -> 400', r.status === 400, `status=${r.status} ${r.data.error || ''}`);
    r = await api(jarA, `/api/companies/${coId}/withdraw-stock`, { commodity: 'Besi Mentah', tier: 1, qty: 0 });
    check('Tarik 0 -> 400', r.status === 400, `status=${r.status}`);
    r = await api(jarA, '/api/companies/999999/withdraw-stock', { commodity: 'Besi Mentah', tier: 1, qty: 1 });
    check('Perusahaan tidak ada -> 404', r.status === 404, `status=${r.status}`);
    const db3 = new DatabaseSync(DB_PATH);
    check('DB: stok tetap 10× T1 + 6× T2 setelah penolakan', db3.prepare('SELECT qty FROM company_stock WHERE company_id = ? AND commodity_id = ? AND tier = 1').get(coId, besiId)?.qty === 10
      && db3.prepare('SELECT qty FROM company_stock WHERE company_id = ? AND commodity_id = ? AND tier = 2').get(coId, besiId)?.qty === 6);
    db3.close();

    // --- (4) Tarik sebagian 4× T1 ---
    r = await api(jarA, `/api/companies/${coId}/withdraw-stock`, { commodity: 'Besi Mentah', tier: 1, qty: 4 });
    check('Pemilik tarik 4× Besi T1 -> 200', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
    check('Respons: withdrawn 4× Besi Mentah T1', r.data.withdrawn?.commodity === 'Besi Mentah' && r.data.withdrawn?.tier === 1 && r.data.withdrawn?.qty === 4, JSON.stringify(r.data.withdrawn));
    check('Respons: stok terbaru 6× T1 + 6× T2', Array.isArray(r.data.stock) && r.data.stock.some((s) => s.tier === 1 && s.qty === 6) && r.data.stock.some((s) => s.tier === 2 && s.qty === 6), JSON.stringify(r.data.stock));
    const db4 = new DatabaseSync(DB_PATH);
    check('DB: stok T1 tinggal 6', db4.prepare('SELECT qty FROM company_stock WHERE company_id = ? AND commodity_id = ? AND tier = 1').get(coId, besiId)?.qty === 6);
    check('DB: inventaris pemilik kembali 84× Besi T1', db4.prepare('SELECT qty FROM inventory WHERE citizen_id = ? AND commodity_id = ? AND tier = 1').get(aId, besiId)?.qty === 84);
    db4.close();

    // --- (5) Tarik sisa 6× T1 (baris stok habis -> terhapus) ---
    r = await api(jarA, `/api/companies/${coId}/withdraw-stock`, { commodity: 'Besi Mentah', tier: 1, qty: 6 });
    check('Pemilik tarik sisa 6× Besi T1 -> 200', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
    check('Respons: stok terbaru hanya T2 6×', Array.isArray(r.data.stock) && r.data.stock.length === 1 && r.data.stock[0].tier === 2 && r.data.stock[0].qty === 6, JSON.stringify(r.data.stock));
    const db5 = new DatabaseSync(DB_PATH);
    check('DB: baris stok T1 terhapus', !db5.prepare('SELECT id FROM company_stock WHERE company_id = ? AND commodity_id = ? AND tier = 1').get(coId, besiId));
    check('DB: inventaris pemilik kembali 90× Besi T1', db5.prepare('SELECT qty FROM inventory WHERE citizen_id = ? AND commodity_id = ? AND tier = 1').get(aId, besiId)?.qty === 90);
    db5.close();

    // --- (6) Tarik 6× T2 lewat KLIK tombol di DOM ---
    dom.window.close(); dom = null;
    dom = await bootDom(BASE + '/#/companies', jarA);
    const doc2 = dom.window.document;
    const sel2 = doc2.querySelector('[id^="withdraw-commodity-"]');
    const qty2 = doc2.querySelector('[id^="withdraw-qty-"]');
    const btn2 = doc2.querySelector('[data-withdrawco]');
    check('DOM segar: tombol TARIK BAHAN masih ada (stok T2 tersisa)', !!btn2);
    if (sel2 && qty2 && btn2) {
      sel2.value = [...sel2.options].find((o) => o.value.endsWith('|2'))?.value || sel2.value;
      qty2.value = '6';
      btn2.click();
      await sleep(2000);
    }
    const afterClick = (await api(jarA, '/api/companies', undefined, 'GET')).data;
    const mineAfter = (afterClick.mine || []).find((c) => c.id === coId);
    check('Klik TARIK BAHAN: stok perusahaan kini kosong', Array.isArray(mineAfter?.stock) && mineAfter.stock.length === 0, JSON.stringify(mineAfter?.stock));
    const db6 = new DatabaseSync(DB_PATH);
    check('DB: inventaris T2 pemilik kembali 6× Besi Mentah', db6.prepare('SELECT qty FROM inventory WHERE citizen_id = ? AND commodity_id = ? AND tier = 2').get(aId, besiId)?.qty === 6);
    check('DB: tidak ada lagi baris stok perusahaan', !db6.prepare('SELECT id FROM company_stock WHERE company_id = ?').get(coId));
    db6.close();
    dom.window.close(); dom = null;
    dom = await bootDom(BASE + '/#/companies', jarA);
    check('DOM segar: tombol TARIK BAHAN hilang (stok kosong)', !dom.window.document.querySelector('[data-withdrawco]'));

    // --- (7) Statis ---
    const appJs = await (await fetch(BASE + '/js/app.js')).text();
    check('app.js: tombol data-withdrawco + endpoint withdraw-stock ada', appJs.includes('data-withdrawco') && appJs.includes('/api/companies/${id}/withdraw-stock'));
    check('app.js: pilihan tarik menampilkan jumlah + tingkatan', appJs.includes('withdraw-commodity-') && appJs.includes('fmt(s.qty)') && appJs.includes('T${s.tier}'));
    const guideJs = await (await fetch(BASE + '/js/guide-data.js')).text();
    const guideIds = guideJs.match(/id: '[a-z]+-\d+'/g) || [];
    check('Panduan: total tetap 278 (tidak ada entri baru)', guideIds.length === 278, `total=${guideIds.length}`);
    check('CARA KERJA: panduan menyebut TARIK BAHAN', appJs.includes('TARIK BAHAN'));
  } finally {
    if (dom) dom.window.close();
    if (domB) domB.window.close();
    stop();
  }

  console.log(`\n[company-withdraw-stock-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error('[company-withdraw-stock-dom] ERROR:', e); process.exit(1); });
