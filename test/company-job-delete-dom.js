// Parlementer — tes DOM Hapus Lowongan Perusahaan (v8.1.92, DP #138, Lane 11).
// Membuktikan:
//   (1) Pemilik mendirikan Pabrik (lowongan default 1 kursi) + membuka 2
//       lowongan lagi (Operator 4 kursi, Satpam 4 kursi).
//   (2) Karyawan melamar Operator + diterima (job_id menempel).
//   (3) DOM: pemilik melihat tombol HAPUS ([data-deljob]) di tiap baris
//       lowongan kartu PERUSAHAANKU + penjelasan hapus lowongan di panel
//       CARA KERJA; pemain lain TIDAK melihat tombol HAPUS.
//   (4) Guard: bukan pemilik hapus -> 403; lowongan tidak ada -> 404;
//       lowongan ADMIN -> 403; lowongan tetap ada setelah penolakan.
//   (5) Pemilik hapus Operator (ada 1 pekerja) -> 200, released=1:
//       lowongan hilang; pekerja dilepas bersih (job_id NULL) + dapat
//       notifikasi SISTEM; lowongan lain + perusahaan tetap ada.
//   (6) Pemilik hapus Satpam (kosong) -> 200, released=0; lowongan hilang
//       dari daftar; lowongan default tetap ada.
//   (7) Statis: panduan perusahaan-08 menyebut hapus lowongan (total
//       panduan tetap 278); app.js memuat data-deljob + endpoint
//       DELETE /api/jobs/:id.
// Jalankan: node test/company-job-delete-dom.js  (atau: npm run test:company-job-delete-dom)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3521);
const DB_PATH = testDbPath('/tmp/parlementer-company-job-delete-dom.db');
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

  console.log('[company-job-delete-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'company-job-delete-dom-test-secret' },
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
    if (!up) { console.log('[company-job-delete-dom] server tidak menyala'); process.exitCode = 1; return; }

    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.1.98', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // --- (1) Daftarkan pemilik + karyawan; siapkan emas + bahan konstruksi ---
    const jarA = makeJar(BASE);
    const jarB = makeJar(BASE);
    let r = await api(jarA, '/api/auth/register', { email: 'domHapusJob@test.local', password: 'rahasia123', username: 'warga_hapusjob' });
    check('Daftar pemilik (API)', r.status === 200 && r.data.ok);
    r = await api(jarB, '/api/auth/register', { email: 'domKerjaJob@test.local', password: 'rahasia123', username: 'warga_kerjajob' });
    check('Daftar karyawan (API)', r.status === 200 && r.data.ok);
    const db = new DatabaseSync(DB_PATH);
    const aId = db.prepare("SELECT c.id FROM citizens c JOIN users u ON u.id = c.user_id WHERE u.username = 'warga_hapusjob'").get().id;
    const bId = db.prepare("SELECT c.id FROM citizens c JOIN users u ON u.id = c.user_id WHERE u.username = 'warga_kerjajob'").get().id;
    db.prepare('UPDATE citizens SET gold = 500 WHERE id = ?').run(aId);
    for (const nm of ['Besi Mentah', 'Kayu', 'Batu Bara', 'Bahan Bangunan', 'Elektronik']) {
      const cid = db.prepare('SELECT id FROM commodities WHERE name = ?').get(nm)?.id;
      if (cid) db.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,1,100) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = qty + 100').run(aId, cid);
    }
    // Karyawan harus berada di wilayah perusahaan untuk melamar.
    const aRegion = db.prepare('SELECT region_id FROM citizens WHERE id = ?').get(aId).region_id;
    db.prepare('UPDATE citizens SET region_id = ? WHERE id = ?').run(aRegion, bId);
    const adminJobId = db.prepare('SELECT id FROM jobs WHERE is_admin = 1 LIMIT 1').get()?.id;
    db.close();
    check('Lowongan ADMIN tersedia di DB seed', !!adminJobId, `id=${adminJobId}`);

    r = await api(jarA, '/api/companies', { type: 'factory', name: 'Pabrik Lowongan', resource: 'Bahan Bangunan' });
    check('Pemilik mendirikan Pabrik Lowongan (API)', r.status === 200 && !!r.data.companyId, `status=${r.status} ${r.data.error || ''}`);
    const coId = r.data.companyId;

    // v7.0.48: gaji dikirim dalam unit lokal (10 USD di kurs domisili).
    const rateDel = (await api(jarA, '/api/me', undefined, 'GET')).data.regionCurrency?.rate || 1;
    r = await api(jarA, `/api/companies/${coId}/job`, { title: 'Operator', salary: Math.round(10 * 18300 / rateDel), seats: 4 });
    check('Buka lowongan Operator (gaji 10 USD, 4 kursi)', r.status === 200 && !!r.data.jobId, `status=${r.status} ${r.data.error || ''}`);
    const operatorId = r.data.jobId;
    r = await api(jarA, `/api/companies/${coId}/job`, { title: 'Satpam', salary: Math.round(10 * 18300 / rateDel), seats: 4 });
    check('Buka lowongan Satpam (gaji 10 USD, 4 kursi)', r.status === 200 && !!r.data.jobId, `status=${r.status} ${r.data.error || ''}`);
    const satpamId = r.data.jobId;

    // --- (2) Karyawan melamar Operator ---
    r = await api(jarB, '/api/jobs/apply', { job_id: operatorId });
    check('Karyawan melamar Operator DITERIMA', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
    const db3 = new DatabaseSync(DB_PATH);
    check('DB: job_id karyawan menempel ke Operator', db3.prepare('SELECT job_id FROM citizens WHERE id = ?').get(bId).job_id === operatorId);
    check('DB: seats_taken Operator = 1', db3.prepare('SELECT seats_taken FROM jobs WHERE id = ?').get(operatorId).seats_taken === 1);
    check('DB: perusahaan punya 3 lowongan (default + Operator + Satpam)', db3.prepare('SELECT COUNT(*) AS n FROM jobs WHERE company_id = ?').get(coId).n === 3);
    db3.close();

    // --- (3) DOM: tombol HAPUS hanya untuk pemilik ---
    dom = await bootDom(BASE + '/#/companies', jarA);
    const pageTxt = dom.window.document.querySelector('#page')?.textContent || '';
    const delBtns = dom.window.document.querySelectorAll('[data-deljob]');
    check('Pemilik: 3 tombol HAPUS lowongan di kartunya', delBtns.length === 3, `n=${delBtns.length}`);
    check('Pemilik: penjelasan hapus lowongan ada di CARA KERJA', pageTxt.includes('lowongan') && pageTxt.includes('HAPUS') && pageTxt.includes('Kantor Ketenagakerjaan'));
    check('Pemilik: melihat Pabrik Lowongan di PERUSAHAANKU', pageTxt.includes('Pabrik Lowongan'));
    check('Pemilik: melihat Operator + Satpam di kartunya', pageTxt.includes('Operator') && pageTxt.includes('Satpam'));
    domB = await bootDom(BASE + '/#/companies', jarB);
    const docB = domB.window.document;
    const pageTxtB = docB.querySelector('#page')?.textContent || '';
    check('Pemain lain: TIDAK ada tombol HAPUS lowongan', !docB.querySelector('[data-deljob]'));
    check('Pemain lain: melihat Pabrik Lowongan di SEMUA PERUSAHAAN', pageTxtB.includes('Pabrik Lowongan'));

    // --- (4) Guard: 403 + 404 ---
    r = await api(jarB, `/api/jobs/${operatorId}`, undefined, 'DELETE');
    check('Bukan pemilik hapus -> 403', r.status === 403, `status=${r.status}`);
    r = await api(jarA, '/api/jobs/999999', undefined, 'DELETE');
    check('Lowongan tidak ada -> 404', r.status === 404, `status=${r.status}`);
    r = await api(jarA, `/api/jobs/${adminJobId}`, undefined, 'DELETE');
    check('Lowongan ADMIN -> 403', r.status === 403, `status=${r.status}`);
    const db4 = new DatabaseSync(DB_PATH);
    check('Lowongan Operator tetap ada setelah penolakan 403/404', !!db4.prepare('SELECT id FROM jobs WHERE id = ?').get(operatorId));
    check('Lowongan ADMIN tetap ada setelah penolakan', !!db4.prepare('SELECT id FROM jobs WHERE id = ?').get(adminJobId));
    db4.close();

    // --- (5) Pemilik menghapus Operator (ada 1 pekerja) ---
    r = await api(jarA, `/api/jobs/${operatorId}`, undefined, 'DELETE');
    check('Pemilik hapus Operator -> 200 + 1 pekerja dilepas', r.status === 200 && r.data.ok && r.data.released === 1, `status=${r.status} released=${r.data.released}`);
    const db5 = new DatabaseSync(DB_PATH);
    check('DB: lowongan Operator hilang', !db5.prepare('SELECT id FROM jobs WHERE id = ?').get(operatorId));
    check('DB: job_id karyawan jadi NULL (lepas bersih)', db5.prepare('SELECT job_id FROM citizens WHERE id = ?').get(bId).job_id === null);
    check('DB: kerja otomatis karyawan mati', db5.prepare('SELECT auto_work_until FROM citizens WHERE id = ?').get(bId).auto_work_until === 0);
    check('DB: karyawan dapat notifikasi SISTEM penutupan lowongan', !!db5.prepare("SELECT id FROM notifications WHERE citizen_id = ? AND title LIKE '%ditutup%'").get(bId));
    check('DB: lowongan Satpam tetap ada', !!db5.prepare('SELECT id FROM jobs WHERE id = ?').get(satpamId));
    check('DB: lowongan default perusahaan tetap ada', db5.prepare('SELECT COUNT(*) AS n FROM jobs WHERE company_id = ?').get(coId).n === 2);
    check('DB: perusahaan tetap ada', !!db5.prepare('SELECT id FROM companies WHERE id = ?').get(coId));
    db5.close();
    const afterJobs = (await api(jarA, '/api/jobs', undefined, 'GET')).data;
    check('GET /api/jobs: Operator hilang dari daftar', !(afterJobs.jobs || []).some((j) => j.id === operatorId));

    // --- (6) Pemilik menghapus Satpam (kosong) ---
    r = await api(jarA, `/api/jobs/${satpamId}`, undefined, 'DELETE');
    check('Pemilik hapus Satpam kosong -> 200 + 0 dilepas', r.status === 200 && r.data.ok && r.data.released === 0, `status=${r.status} released=${r.data.released}`);
    const db6 = new DatabaseSync(DB_PATH);
    check('DB: lowongan Satpam hilang', !db6.prepare('SELECT id FROM jobs WHERE id = ?').get(satpamId));
    check('DB: tinggal 1 lowongan (default) di perusahaan', db6.prepare('SELECT COUNT(*) AS n FROM jobs WHERE company_id = ?').get(coId).n === 1);
    db6.close();

    // --- (7) Statis ---
    const guideJs = await (await fetch(BASE + '/js/guide-data.js')).text();
    const guideIds = guideJs.match(/id: '[a-z]+-\d+'/g) || [];
    const p08 = guideJs.match(/id: 'perusahaan-08'[^}]*}/)?.[0] || '';
    check("Panduan: perusahaan-08 menyebut hapus lowongan (total 278)", p08.includes('HAPUS') && p08.includes('lowongan') && guideIds.length === 278, `total=${guideIds.length}`);
    const appJs = await (await fetch(BASE + '/js/app.js')).text();
    check('app.js: tombol data-deljob + DELETE /api/jobs/:id ada', appJs.includes('data-deljob') && appJs.includes("method: 'DELETE'") && appJs.includes('/api/jobs/${id}'));
    check('app.js: konfirmasi hapus menyebut pekerja dilepas', appJs.includes('kehilangan pekerjaan') && appJs.includes('tidak bisa dibatalkan'));
  } finally {
    if (dom) dom.window.close();
    if (domB) domB.window.close();
    stop();
  }

  console.log(`\n[company-job-delete-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error('[company-job-delete-dom] ERROR:', e); process.exit(1); });
