// Parlementer — tes DOM pencarian nama perusahaan di tab Perusahaan (v8.1.24, DP #135).
// Membuktikan (di jsdom + server sungguhan):
//   (1) UI: ada kolom cari "🔍 Cari nama perusahaan…" + hitungan "N perusahaan
//       terdaftar." di panel SEMUA PERUSAHAAN (#/companies).
//   (2) Filter live: ketik sebagian nama → hanya baris yang namanya cocok yang
//       tampil (case-insensitive); hitungan berubah "Menampilkan X dari N
//       perusahaan."; kosongkan lagi → semua tampil + hitungan awal kembali.
//   (3) Filter HANYA per nama perusahaan: kata yang hanya ada di nama PEMILIK
//       (username "warga_cari_a") TIDAK memunculkan baris — pesan "Tidak ada
//       perusahaan yang cocok" tampil.
// Jalankan: node test/company-search-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3474);
const DB_PATH = testDbPath('/tmp/parlementer-company-search-dom.db');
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
  const res = await jar(path, body === undefined && !method ? undefined : { method: method || 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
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

  console.log('[company-search-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'company-search-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stderr.on('data', (d) => { /* server log diabaikan kecuali crash */ });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  try {
    // Tunggu server nyala (poll /api/world, maks ~10 dtk) — sleep tetap
    // 1200 ms rapuh: boot server ~1500 ms, lebih lama saat CPU padat.
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/api/world'); up = r.ok; } catch { await sleep(250); }
    }
    check('server menyala dan /api/world merespons', up);
    if (!up) { process.exitCode = 1; return; }

    const w = await api(makeJar(), '/api/world');
    check('API /api/world: versi 8.1.98', w.data.version === EXPECTED_VERSION, `version=${w.data.version}`);

    // Username sengaja mengandung "cari" — pembeda cek (3): pencarian
    // TIDAK boleh cocok dengan nama pemilik, hanya nama perusahaan.
    const jarA = makeJar();
    let r = await api(jarA, '/api/auth/register', { email: 'domCariA@test.local', password: 'rahasia123', username: 'warga_cari_a' });
    check('Daftar pemilik A (API)', r.status === 200 && r.data.ok);
    const jarB = makeJar();
    r = await api(jarB, '/api/auth/register', { email: 'domCariB@test.local', password: 'rahasia123', username: 'warga_cari_b' });
    check('Daftar pemilik B (API)', r.status === 200 && r.data.ok);

    // Emas + bahan konstruksi untuk mendirikan.
    const db = new DatabaseSync(DB_PATH);
    db.exec('PRAGMA busy_timeout = 30000;');
    for (const name of ['warga_cari_a', 'warga_cari_b']) {
      const oid = db.prepare("SELECT c.id FROM citizens c JOIN users u ON u.id = c.user_id WHERE u.username = ?").get(name).id;
      db.prepare('UPDATE citizens SET gold = 500, usd = 100000000 WHERE id = ?').run(oid);
      for (const nm of ['Besi Mentah', 'Kayu', 'Batu Bara', 'Bahan Bangunan', 'Elektronik']) {
        const cid = db.prepare('SELECT id FROM commodities WHERE name = ?').get(nm)?.id;
        if (cid) db.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,1,100) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = qty + 100').run(oid, cid);
      }
    }
    db.close();

    r = await api(jarA, '/api/companies', { type: 'resource', name: 'Tambang Mentari', resource: 'Besi Mentah' });
    check('Pemilik A mendirikan Tambang Mentari (API)', r.status === 200 && !!r.data.companyId, `status=${r.status}`);
    r = await api(jarB, '/api/companies', { type: 'resource', name: 'Tambang Kopi Sore', resource: 'Kayu' });
    check('Pemilik B mendirikan Tambang Kopi Sore (API)', r.status === 200 && !!r.data.companyId, `status=${r.status}`);

    // --- UI: #/companies ---
    dom = await bootDom(BASE + '/#/companies', jarA);
    const { window } = dom;
    const doc = window.document;
    const search = doc.querySelector('#company-search');
    check('UI: kolom #company-search ada', !!search);
    check('UI: placeholder kolom cari menyebut nama perusahaan', !!search && (search.placeholder || '').includes('Cari nama perusahaan'), search ? search.placeholder : 'tidak ada');
    const count = doc.querySelector('#company-search-count');
    check('UI: hitungan awal "2 perusahaan terdaftar."', !!count && count.textContent.includes('2 perusahaan terdaftar.'), count ? count.textContent : 'tidak ada');
    const empty = doc.querySelector('#company-search-empty');
    check('UI: pesan kosong ada + tersembunyi di awal', !!empty && empty.hidden === true);
    const rows = [...doc.querySelectorAll('#company-all-list .kv')];
    const findRow = (name) => rows.find((el) => el.textContent.includes(name));
    const rowA = findRow('Tambang Mentari');
    const rowB = findRow('Tambang Kopi Sore');
    check('UI: baris Tambang Mentari ada di daftar', !!rowA);
    check('UI: baris Tambang Kopi Sore ada di daftar', !!rowB);
    const visible = () => rows.filter((el) => el.style.display !== 'none');
    check('UI: awalnya kedua baris tampil', visible().length === 2, `visible=${visible().length}`);
    const fireInput = () => search.dispatchEvent(new window.Event('input', { bubbles: true }));

    search.value = 'mentari';
    fireInput();
    await sleep(100);
    check('Cari "mentari": hanya Tambang Mentari tampil', visible().length === 1 && visible()[0].textContent.includes('Tambang Mentari'), `visible=${visible().length}`);
    check('Cari "mentari": hitungan "Menampilkan 1 dari 2 perusahaan."', !!count && count.textContent.includes('Menampilkan 1 dari 2 perusahaan.'), count ? count.textContent : 'tidak ada');
    check('Cari "mentari": pesan kosong tetap tersembunyi', !!empty && empty.hidden === true);

    search.value = 'KOPI';
    fireInput();
    await sleep(100);
    check('Cari "KOPI" (kapital): hanya Tambang Kopi Sore tampil (case-insensitive)', visible().length === 1 && visible()[0].textContent.includes('Tambang Kopi Sore'), `visible=${visible().length}`);

    search.value = 'tambang';
    fireInput();
    await sleep(100);
    check('Cari "tambang": kedua baris tampil', visible().length === 2, `visible=${visible().length}`);

    // "cari" hanya ada di username pemilik (warga_cari_a) — bukan di nama
    // perusahaan mana pun — jadi hasilnya harus NOL.
    search.value = 'cari';
    fireInput();
    await sleep(100);
    check('Cari "cari" (hanya di nama pemilik): TIDAK ada baris tampil', visible().length === 0, `visible=${visible().length}`);
    check('Cari "cari": hitungan "Menampilkan 0 dari 2 perusahaan."', !!count && count.textContent.includes('Menampilkan 0 dari 2 perusahaan.'), count ? count.textContent : 'tidak ada');
    check('Cari "cari": pesan kosong MUNCUL', !!empty && empty.hidden === false);

    search.value = '';
    fireInput();
    await sleep(100);
    check('Kosongkan pencarian: kedua baris tampil lagi', visible().length === 2, `visible=${visible().length}`);
    check('Kosongkan pencarian: hitungan kembali "2 perusahaan terdaftar."', !!count && count.textContent.includes('2 perusahaan terdaftar.'), count ? count.textContent : 'tidak ada');
    check('Kosongkan pencarian: pesan kosong tersembunyi lagi', !!empty && empty.hidden === true);
  } finally {
    if (dom) dom.window.close();
    stop();
  }

  console.log(`\n[company-search-dom] ${passed} lolos, ${failed} gagal.`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
