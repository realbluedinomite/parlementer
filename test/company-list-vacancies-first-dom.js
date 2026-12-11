// Parlementer — tes DOM urutan daftar SEMUA PERUSAHAAN: berlowongan dulu (v8.0.99).
// Membuktikan (di jsdom + server sungguhan):
//   (1) API: GET /api/companies mengurutkan perusahaan berdasarkan kursi
//       kosong (open_seats) menurun — perusahaan dengan lowongan terbanyak
//       di atas — lalu terbaru dulu bila kursinya sama.
//   (2) UI: baris di daftar SEMUA PERUSAHAAN tampil dalam urutan yang sama,
//       jadi pencari kerja langsung melihat perusahaan yang sedang membuka
//       lowongan tanpa menggali daftar terbaru.
// Skenario: A "Tambang Banyak" (didirikan pertama, buka lowongan tambahan
// 4 kursi → open_seats 5) harus di atas B "Tambang Satu" (hanya lowongan
// default → open_seats 1), dan B di atas C "Tambang Penuh" (didirikan
// terakhir tapi lowongan defaultnya sudah terisi → open_seats 0).
// Jalankan: node test/company-list-vacancies-first-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3471);
const DB_PATH = testDbPath('/tmp/parlementer-company-list-vacancies-first-dom.db');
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

async function giveFoundingCapital(db, username) {
  const ownerId = db.prepare("SELECT c.id FROM citizens c JOIN users u ON u.id = c.user_id WHERE u.username = ?").get(username).id;
  db.prepare('UPDATE citizens SET gold = 500, usd = 1000000 WHERE id = ?').run(ownerId);
  for (const nm of ['Besi Mentah', 'Kayu', 'Batu Bara', 'Bahan Bangunan', 'Elektronik']) {
    const cid = db.prepare('SELECT id FROM commodities WHERE name = ?').get(nm)?.id;
    if (cid) db.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,1,100) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = qty + 100').run(ownerId, cid);
  }
  return ownerId;
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[company-list-vacancies-first-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'company-vac-first-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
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
    check('API /api/world: 8.1.32', w.data.version === EXPECTED_VERSION, `version=${w.data.version}`);

    const jarA = makeJar(); const jarB = makeJar(); const jarC = makeJar();
    let r = await api(jarA, '/api/auth/register', { email: 'domVacA@test.local', password: 'rahasia123', username: 'warga_vac_a' });
    check('Daftar pemilik A (API)', r.status === 200 && r.data.ok);
    r = await api(jarB, '/api/auth/register', { email: 'domVacB@test.local', password: 'rahasia123', username: 'warga_vac_b' });
    check('Daftar pemilik B (API)', r.status === 200 && r.data.ok);
    r = await api(jarC, '/api/auth/register', { email: 'domVacC@test.local', password: 'rahasia123', username: 'warga_vac_c' });
    check('Daftar pemilik C (API)', r.status === 200 && r.data.ok);
    const jarWorker = makeJar();
    r = await api(jarWorker, '/api/auth/register', { email: 'domVacW@test.local', password: 'rahasia123', username: 'pekerja_vac' });
    check('Daftar pekerja (API)', r.status === 200 && r.data.ok);
    const jarViewer = makeJar();
    r = await api(jarViewer, '/api/auth/register', { email: 'domVacV@test.local', password: 'rahasia123', username: 'penonton_vac' });
    check('Daftar penonton (API)', r.status === 200 && r.data.ok);

    const db = new DatabaseSync(DB_PATH);
    await giveFoundingCapital(db, 'warga_vac_a');
    await giveFoundingCapital(db, 'warga_vac_b');
    await giveFoundingCapital(db, 'warga_vac_c');
    db.close();

    // A didirikan PERTAMA, lalu buka lowongan tambahan 4 kursi.
    r = await api(jarA, '/api/companies', { type: 'resource', name: 'Tambang Banyak', resource: 'Besi Mentah' });
    check('Pemilik A mendirikan Tambang Banyak (API)', r.status === 200 && !!r.data.companyId, `status=${r.status}`);
    const coA = r.data.companyId;
    r = await api(jarA, `/api/companies/${coA}/job`, { title: 'Tukang Tambang', salary: 100, salary_type: 'fixed', seats: 4 });
    check('Pemilik A buka lowongan tambahan 4 kursi (API)', r.status === 200 && !!r.data.jobId, `status=${r.status} ${r.data.error || ''}`);
    // B didirikan KEDUA, hanya lowongan default (1 kursi).
    r = await api(jarB, '/api/companies', { type: 'resource', name: 'Tambang Satu', resource: 'Kayu' });
    check('Pemilik B mendirikan Tambang Satu (API)', r.status === 200 && !!r.data.companyId, `status=${r.status}`);
    const coB = r.data.companyId;
    // C didirikan TERAKHIR; lowongan defaultnya lalu diisi pekerja.
    r = await api(jarC, '/api/companies', { type: 'resource', name: 'Tambang Penuh', resource: 'Batu Bara' });
    check('Pemilik C mendirikan Tambang Penuh (API)', r.status === 200 && !!r.data.companyId, `status=${r.status}`);
    const coC = r.data.companyId;

    const coData = (await api(jarViewer, '/api/companies')).data;
    const rowA = (coData.companies || []).find((x) => x.id === coA) || {};
    const rowB = (coData.companies || []).find((x) => x.id === coB) || {};
    const rowC = (coData.companies || []).find((x) => x.id === coC) || {};
    check('API: Tambang Banyak open_seats = 5 (default 1 + tambahan 4)', rowA.open_seats === 5, `open_seats=${rowA.open_seats}`);
    check('API: Tambang Satu open_seats = 1 (hanya default)', rowB.open_seats === 1, `open_seats=${rowB.open_seats}`);
    // Pekerja harus berada di wilayah perusahaan C untuk melamar.
    // (jobs hanya dibawa di `mine` milik pemilik — ambil lewat jarC.)
    const coDataC = (await api(jarC, '/api/companies')).data;
    const defaultJobC = ((coDataC.mine || []).find((x) => x.id === coC)?.jobs || [])[0];
    check('API: Tambang Penuh punya lowongan default', !!defaultJobC);
    const db2 = new DatabaseSync(DB_PATH);
    const wid = db2.prepare("SELECT c.id FROM citizens c JOIN users u ON u.id = c.user_id WHERE u.username = 'pekerja_vac'").get().id;
    db2.prepare('UPDATE citizens SET region_id = ? WHERE id = ?').run(rowC.region_id, wid);
    db2.close();
    r = await api(jarWorker, '/api/jobs/apply', { job_id: defaultJobC.id });
    check('Pekerja melamar ke lowongan default C (API)', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);

    // --- (1) API: urutan A (5 kursi) → B (1 kursi) → C (0 kursi) ---
    const coData2 = (await api(jarViewer, '/api/companies')).data;
    const names = (coData2.companies || []).map((x) => x.name);
    const rowC2 = (coData2.companies || []).find((x) => x.id === coC) || {};
    check('API: Tambang Penuh open_seats = 0 setelah lowongan terisi', rowC2.open_seats === 0, `open_seats=${rowC2.open_seats}`);
    check('API: urutan perusahaan A → B → C (kursi kosong menurun)', names.indexOf('Tambang Banyak') < names.indexOf('Tambang Satu') && names.indexOf('Tambang Satu') < names.indexOf('Tambang Penuh'), names.join(' | '));

    // --- (2) UI: baris SEMUA PERUSAHAAN tampil dalam urutan yang sama ---
    dom = await bootDom(BASE + '/#/companies', jarViewer);
    const pageTxt = dom.window.document.querySelector('#page')?.textContent || '';
    check('UI: ketiga perusahaan tampil di halaman', pageTxt.includes('Tambang Banyak') && pageTxt.includes('Tambang Satu') && pageTxt.includes('Tambang Penuh'));
    check('UI: urutan baris A → B → C di daftar SEMUA PERUSAHAAN', pageTxt.indexOf('Tambang Banyak') < pageTxt.indexOf('Tambang Satu') && pageTxt.indexOf('Tambang Satu') < pageTxt.indexOf('Tambang Penuh'));
    check('UI: Tambang Banyak menampilkan "5 kursi kosong"', pageTxt.includes('5 kursi kosong'));
  } finally {
    if (dom) dom.window.close();
    stop();
  }

  console.log(`\n[company-list-vacancies-first-dom] ${passed} lolos, ${failed} gagal.`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
