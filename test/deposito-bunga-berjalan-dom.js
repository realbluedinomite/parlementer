// Parlementer — tes DOM Bunga Berjalan Deposito (8.1.92, jsdom + server sungguhan).
// Membuktikan fitur BARU (Lane 2, poles Ekonomi & Database):
//   (1) /api/world melaporkan versi 8.1.98; skema 77 (tabel deposits ada);
//   (2) Deposito emas baru: accrued ≈ 0 (bunga berjalan mulai dari nol);
//   (3) Separuh jangka berjalan: accrued ≈ setengah bunga penuh
//       (100 emas/7 hari, bunga 2,5 → setelah 3,5 hari accrued 1,25);
//   (4) Jatuh tempo + tick: status matured, accrued = bunga penuh;
//   (5) Tarik dini: status withdrawn, accrued = 0 (bunga hangus,
//       termasuk yang sudah berjalan);
//   (6) Deposito Rupiah: accrued (acuan USD) + accruedLocal mengikuti
//       kurs saat dibaca (accruedLocal = setengah interestLocal di
//       separuh jangka, berapa pun kurs wilayahnya);
//   (7) Halaman #/transfer ter-render dan menampilkan "Bunga berjalan";
//   (8) Statis: app.js me-render t('deposit.accrued'), i18n id+en ada.
// Aturan yang disengaja (lihat src/api-deposit.js): accrued hanya
// INFORMATIF — bunga baru dibayar saat jatuh tempo; tarik dini = bunga
// hangus. accrued dijepit 0–1 dari fraksi waktu berjalan.
// Jalankan: node test/deposito-bunga-berjalan-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3564);
const DB_PATH = testDbPath('/tmp/parlementer-deposito-bunga-berjalan-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.1.98';
const DAY_MS = 24 * 60 * 60 * 1000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}
const approx = (a, b, tol = 0.01) => Math.abs(Number(a) - Number(b)) < tol;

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
    beforeParse(window) {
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

async function waitFor(fn, timeoutMs = 8000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const v = fn();
    if (v) return v;
    await sleep(200);
  }
  return fn();
}

async function me(jar) {
  return (await api(jar, '/api/me')).data?.citizen || {};
}

async function myDeposit(jar, id) {
  const list = (await api(jar, '/api/deposit')).data?.deposits || [];
  return list.find((x) => x.id === id);
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[deposito-bunga-berjalan-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'deposito-accrued-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  const doms = [];
  const db = new DatabaseSync(DB_PATH);
  // (v8.0.29, PR #51) Koneksi tes menulis langsung ke DB yang sama dengan
  // server yang sedang jalan (WAL) — naikkan busy_timeout ke 30 dtk supaya
  // tulis tes menunggu kunci, bukan gagal "database is locked".
  db.exec('PRAGMA busy_timeout = 30000;');

  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[deposito-bunga-berjalan-dom] server tidak menyala'); process.exitCode = 1; return; }

    // (1) Versi + skema.
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.1.98', world.version === EXPECTED_VERSION, `version=${world.version}`);
    const schemaRow = db.prepare("SELECT value FROM db_meta WHERE key = 'schema_version'").get();
    check('Skema 78: db_meta schema_version = 78', schemaRow?.value === '78', `schema=${schemaRow?.value}`);
    check('Skema 69: tabel deposits ada',
      !!db.prepare("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = 'deposits'").get());

    // Daftar + dirikan negara (syarat deposito) + isi saldo.
    const jarS = makeJar(BASE);
    const reg = await api(jarS, '/api/auth/register', { email: 'domAccS@test.local', password: 'rahasia123', username: 'penabung_acc' });
    check('Daftar penabung (API)', reg.status === 200 && reg.data.ok, `status=${reg.status}`);
    const sender = await me(jarS);
    db.prepare('UPDATE citizens SET level = 10, gold = 5000, usd = 1000000 WHERE id = ?').run(sender.id);
    const found = await api(jarS, '/api/countries', { ideology: 'Konservatisme', system: 'presidensial' });
    check('Penabung mendirikan negara (syarat bank)', found.status === 200, `status=${found.status} ${found.data.error || ''}`);

    // (2) Deposito emas baru 100/7 hari (bunga 2,5): accrued ≈ 0.
    const d1 = await api(jarS, '/api/deposit', { currency: 'gold', term_days: 7, amount: 100 });
    check('Deposito emas 100/7 hari: ok, bunga 2,5', d1.status === 200 && approx(d1.data.interest, 2.5), `status=${d1.status}`);
    const dep1a = await myDeposit(jarS, d1.data.id);
    check('Deposito baru: accrued ≈ 0 (emas + lokal)',
      dep1a && approx(dep1a.accrued, 0, 0.05) && approx(dep1a.accruedLocal, 0, 0.05) && approx(dep1a.interest, 2.5),
      `accrued=${dep1a?.accrued} accruedLocal=${dep1a?.accruedLocal}`);

    // (3) Separuh jangka berjalan: geser created_at 3,5 hari ke belakang
    // (mature_at ikut digeser supaya jangka tetap 7 hari).
    db.prepare('UPDATE deposits SET created_at = ?, mature_at = ? WHERE id = ?').run(Date.now() - 3.5 * DAY_MS, Date.now() - 3.5 * DAY_MS + 7 * DAY_MS, d1.data.id);
    const dep1b = await myDeposit(jarS, d1.data.id);
    check('Separuh jangka (3,5/7 hari): accrued ≈ 1,25 = setengah bunga',
      dep1b && approx(dep1b.accrued, 1.25, 0.05) && approx(dep1b.accruedLocal, 1.25, 0.05),
      `accrued=${dep1b?.accrued} accruedLocal=${dep1b?.accruedLocal}`);

    // (4) Jatuh tempo + tick: deposito 50 emas/3 hari (bunga 0,5).
    const d2 = await api(jarS, '/api/deposit', { currency: 'gold', term_days: 3, amount: 50 });
    check('Deposito emas 50/3 hari: ok, bunga 0,5', d2.status === 200 && approx(d2.data.interest, 0.5), `status=${d2.status}`);
    db.prepare('UPDATE deposits SET mature_at = ? WHERE id = ?').run(Date.now() - 1000, d2.data.id);
    await api(jarS, '/api/me'); // picu maybeTick -> processDueDeposits
    await sleep(500);
    const dep2 = await myDeposit(jarS, d2.data.id);
    check('Jatuh tempo: status matured, accrued = bunga penuh 0,5',
      dep2 && dep2.status === 'matured' && approx(dep2.accrued, 0.5) && approx(dep2.accruedLocal, 0.5),
      `status=${dep2?.status} accrued=${dep2?.accrued}`);

    // (5) Tarik dini: deposito 20 emas/3 hari, lalu tarik — accrued 0.
    const d3 = await api(jarS, '/api/deposit', { currency: 'gold', term_days: 3, amount: 20 });
    check('Deposito emas 20/3 hari: ok', d3.status === 200, `status=${d3.status}`);
    db.prepare('UPDATE deposits SET created_at = ?, mature_at = ? WHERE id = ?').run(Date.now() - 1.5 * DAY_MS, Date.now() - 1.5 * DAY_MS + 3 * DAY_MS, d3.data.id);
    const dep3a = await myDeposit(jarS, d3.data.id);
    check('Sebelum tarik dini: accrued ≈ 0,1 (separuh dari 0,2)',
      dep3a && approx(dep3a.accrued, 0.1, 0.05), `accrued=${dep3a?.accrued}`);
    const wd3 = await api(jarS, '/api/deposit/' + d3.data.id + '/withdraw', {});
    check('Tarik dini: ok, bunga hangus', wd3.status === 200 && wd3.data.matured === false && approx(wd3.data.interest, 0), `status=${wd3.status}`);
    const dep3b = await myDeposit(jarS, d3.data.id);
    check('Setelah tarik dini: status withdrawn, accrued = 0',
      dep3b && dep3b.status === 'withdrawn' && approx(dep3b.accrued, 0),
      `status=${dep3b?.status} accrued=${dep3b?.accrued}`);

    // (6) Deposito Rupiah 183.000/3 hari (bunga 0,1 USD): separuh jangka.
    const d4 = await api(jarS, '/api/deposit', { currency: 'idr', term_days: 3, amount: 183000 });
    check('Deposito Rupiah 10 USD/3 hari: ok, bunga 0,1', d4.status === 200 && approx(d4.data.interest, 0.1), `status=${d4.status}`);
    db.prepare('UPDATE deposits SET created_at = ?, mature_at = ? WHERE id = ?').run(Date.now() - 1.5 * DAY_MS, Date.now() - 1.5 * DAY_MS + 3 * DAY_MS, d4.data.id);
    const dep4 = await myDeposit(jarS, d4.data.id);
    check('Rupiah separuh jangka: accrued ≈ 0,05 USD, accruedLocal ≈ setengah interestLocal (kurs-agnostik)',
      dep4 && approx(dep4.accrued, 0.05, 0.02) && dep4.accruedLocal > 0
      && approx(dep4.accruedLocal / dep4.interestLocal, 0.5, 0.05),
      `accrued=${dep4?.accrued} accruedLocal=${dep4?.accruedLocal} interestLocal=${dep4?.interestLocal}`);

    // (7) Halaman #/transfer ter-render dan menampilkan "Bunga berjalan".
    const domT = await bootDom(BASE + '/#/transfer', jarS);
    doms.push(domT);
    const renderedT = await waitFor(() => {
      const t = domT.window.document.body?.textContent || '';
      return (t.includes('TRANSFER KEKAYAAN') && t.includes('DEPOSITO') && t.includes('Bunga berjalan')) ? t : null;
    }, 12000);
    check('Halaman #/transfer ter-render (judul + panel DEPOSITO + "Bunga berjalan")', !!renderedT);

    // (8) Statis: render + i18n.
    const appText = await (await fetch(BASE + '/js/app.js')).text();
    check("Statis: app.js me-render t('deposit.accrued') di daftar deposito",
      appText.includes("t('deposit.accrued')") && appText.includes('accruedLocal'), 'deposit.accrued');
    const i18nJs = await (await fetch(BASE + '/js/i18n.js')).text();
    check("Statis: i18n deposit.accrued ada (id+en)",
      (i18nJs.match(/'deposit\.accrued'/g) || []).length >= 2,
      `n=${(i18nJs.match(/'deposit\.accrued'/g) || []).length}`);
  } finally {
    for (const d of doms) { try { d.window.close(); } catch {} }
    try { db.close(); } catch {}
    stop();
  }

  console.log(`\n[deposito-bunga-berjalan-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : 0;
}

main().catch((e) => { console.error('[deposito-bunga-berjalan-dom] ERROR:', e); process.exitCode = 1; });
