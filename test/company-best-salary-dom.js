// Parlementer — tes DOM gaji tertinggi di daftar SEMUA PERUSAHAAN (v8.1.16).
// Membuktikan (di jsdom + server sungguhan):
//   (1) API: GET /api/companies membawa best_salary per perusahaan — gaji
//       TERTINGGI di antara lowongan TERBUKA bergaji tetap (salary_type
//       'fixed'); 40 (default) bila hanya lowongan default yang terbuka,
//       0 bila semua lowongan tetap sudah penuh / tidak ada.
//   (2) Lowongan bagi-hasil ('share') TIDAK ikut menghitung best_salary
//       (angkanya persentase, bukan gaji tunai).
//   (3) UI: baris perusahaan di daftar SEMUA PERUSAHAAN menampilkan
//       "💰 gaji s.d. X / shift" bila ada lowongan terbuka bergaji tetap;
//       perusahaan yang lowongannya penuh TIDAK menampilkan "gaji s.d.".
// Jalankan: node test/company-best-salary-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3472);
const DB_PATH = testDbPath('/tmp/parlementer-company-best-salary-dom.db');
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

  console.log('[company-best-salary-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'company-best-salary-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stderr.on('data', (d) => { /* server log diabaikan kecuali crash */ });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  try {
    await sleep(1200);

    const w = await api(makeJar(), '/api/world');
    check('API /api/world: versi 8.1.98', w.data.version === EXPECTED_VERSION, `version=${w.data.version}`);

    const jarA = makeJar();
    let r = await api(jarA, '/api/auth/register', { email: 'domGajiA@test.local', password: 'rahasia123', username: 'warga_gaji_a' });
    check('Daftar pemilik A (API)', r.status === 200 && r.data.ok);
    const jarB = makeJar();
    r = await api(jarB, '/api/auth/register', { email: 'domGajiB@test.local', password: 'rahasia123', username: 'warga_gaji_b' });
    check('Daftar pemilik B (API)', r.status === 200 && r.data.ok);
    const jarWorker = makeJar();
    r = await api(jarWorker, '/api/auth/register', { email: 'domGajiW@test.local', password: 'rahasia123', username: 'pekerja_gaji' });
    check('Daftar pekerja (API)', r.status === 200 && r.data.ok);

    // Emas + saldo untuk mendirikan; bahan konstruksi.
    const db = new DatabaseSync(DB_PATH);
    db.exec('PRAGMA busy_timeout = 30000;');
    for (const name of ['warga_gaji_a', 'warga_gaji_b']) {
      const oid = db.prepare("SELECT c.id FROM citizens c JOIN users u ON u.id = c.user_id WHERE u.username = ?").get(name).id;
      // Saldo lokal besar: gaji lowongan dikirim dalam unit lokal dan
      // dicap saldo pemilik — gaji jutaan butuh saldo puluhan juta.
      db.prepare('UPDATE citizens SET gold = 500, usd = 100000000 WHERE id = ?').run(oid);
      for (const nm of ['Besi Mentah', 'Kayu', 'Batu Bara', 'Bahan Bangunan', 'Elektronik']) {
        const cid = db.prepare('SELECT id FROM commodities WHERE name = ?').get(nm)?.id;
        if (cid) db.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,1,100) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = qty + 100').run(oid, cid);
      }
    }
    db.close();

    r = await api(jarA, '/api/companies', { type: 'resource', name: 'Tambang Gaji', resource: 'Besi Mentah' });
    check('Pemilik A mendirikan Tambang Gaji (API)', r.status === 200 && !!r.data.companyId, `status=${r.status}`);
    const coA = r.data.companyId;
    r = await api(jarB, '/api/companies', { type: 'resource', name: 'Tambang Kecil', resource: 'Kayu' });
    check('Pemilik B mendirikan Tambang Kecil (API)', r.status === 200 && !!r.data.companyId, `status=${r.status}`);
    const coB = r.data.companyId;

    // A buka lowongan tetap bergaji 5.000.000 (unit lokal → disimpan USD
    // acuan; kurs terlemah 0,20 Rp/unit tetap > 40 USD lowongan default).
    r = await api(jarA, `/api/companies/${coA}/job`, { title: 'Tukang Gaji', salary: 5000000, salary_type: 'fixed', seats: 2 });
    check('Pemilik A buka lowongan tetap 5jt (API)', r.status === 200 && !!r.data.jobId, `status=${r.status} ${r.data.error || ''}`);
    // A buka juga lowongan bagi-hasil bernilai 7.500.000 — LEBIH BESAR dari
    // gaji tetap di atas bila dihitung, jadi TIDAK boleh menaikkan best_salary.
    r = await api(jarA, `/api/companies/${coA}/job`, { title: 'Mitra Gaji', salary: 7500000, salary_type: 'share', seats: 1 });
    check('Pemilik A buka lowongan bagi-hasil 7,5jt (API)', r.status === 200 && !!r.data.jobId, `status=${r.status} ${r.data.error || ''}`);

    // Gaji tetap yang tersimpan (USD acuan, sesudah konversi mata uang lokal).
    const mineA = (await api(jarA, '/api/companies')).data.mine || [];
    const fixedJobA = ((mineA.find((x) => x.id === coA)?.jobs || []).find((j) => j.title === 'Tukang Gaji')) || {};
    const storedSalary = Number(fixedJobA.salary) || 0;
    check('Lowongan tetap A tersimpan dengan gaji > 40', storedSalary > 40, `salary=${storedSalary}`);

    // --- (1) API: best_salary ---
    let coData = (await api(jarA, '/api/companies')).data;
    const rowA = (coData.companies || []).find((x) => x.id === coA) || {};
    const rowB = (coData.companies || []).find((x) => x.id === coB) || {};
    check('API: Tambang Gaji best_salary = gaji lowongan tetap tertinggi', Number(rowA.best_salary) === storedSalary, `best_salary=${rowA.best_salary} stored=${storedSalary}`);
    check('API: Tambang Gaji best_salary > 40 (bukan default)', Number(rowA.best_salary) > 40, `best_salary=${rowA.best_salary}`);
    check('API: Tambang Kecil best_salary = 40 (hanya lowongan default)', Number(rowB.best_salary) === 40, `best_salary=${rowB.best_salary}`);

    // Pekerja melamar ke lowongan default B (1 kursi) sampai penuh.
    const coDataB = (await api(jarB, '/api/companies')).data;
    const defaultJobB = ((coDataB.mine || []).find((x) => x.id === coB)?.jobs || [])[0] || {};
    const regionB = (coDataB.mine || []).find((x) => x.id === coB)?.region_id;
    const db2 = new DatabaseSync(DB_PATH);
    db2.exec('PRAGMA busy_timeout = 30000;');
    const wid = db2.prepare("SELECT c.id FROM citizens c JOIN users u ON u.id = c.user_id WHERE u.username = 'pekerja_gaji'").get().id;
    db2.prepare('UPDATE citizens SET region_id = ? WHERE id = ?').run(regionB, wid);
    db2.close();
    r = await api(jarWorker, '/api/jobs/apply', { job_id: defaultJobB.id });
    check('Pekerja melamar ke lowongan default B (API)', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
    coData = (await api(jarA, '/api/companies')).data;
    const rowB2 = (coData.companies || []).find((x) => x.id === coB) || {};
    check('API: Tambang Kecil best_salary = 0 setelah lowongan terisi', Number(rowB2.best_salary) === 0, `best_salary=${rowB2.best_salary}`);
    check('API: Tambang Kecil open_jobs = 0 setelah lowongan terisi', rowB2.open_jobs === 0, `open_jobs=${rowB2.open_jobs}`);

    // --- (2) UI: daftar SEMUA PERUSAHAAN ---
    dom = await bootDom(BASE + '/#/companies', jarA);
    const doc = dom.window.document;
    const rows = [...doc.querySelectorAll('.kv')];
    const findRow = (name) => rows.find((el) => el.textContent.includes(name));
    const uiA = findRow('Tambang Gaji');
    const uiB = findRow('Tambang Kecil');
    check('UI: baris Tambang Gaji ada di daftar', !!uiA);
    check('UI: baris Tambang Gaji menampilkan "gaji s.d."', !!uiA && uiA.textContent.includes('gaji s.d.'), uiA ? uiA.textContent.slice(0, 240) : 'baris tidak ada');
    check('UI: baris Tambang Gaji menampilkan "/ shift"', !!uiA && uiA.textContent.includes('/ shift'), uiA ? uiA.textContent.slice(0, 240) : 'baris tidak ada');
    check('UI: baris Tambang Kecil ada di daftar', !!uiB);
    check('UI: baris Tambang Kecil TIDAK menampilkan "gaji s.d." (penuh)', !!uiB && !uiB.textContent.includes('gaji s.d.'), uiB ? uiB.textContent.slice(0, 240) : 'baris tidak ada');
    check('UI: baris Tambang Kecil TIDAK menampilkan hitungan lowongan (penuh)', !!uiB && !uiB.textContent.includes('lowongan'), uiB ? uiB.textContent.slice(0, 240) : 'baris tidak ada');
  } finally {
    if (dom) dom.window.close();
    stop();
  }

  console.log(`\n[company-best-salary-dom] ${passed} lolos, ${failed} gagal.`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
