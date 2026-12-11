// Parlementer — tes DOM total tagihan + sisa hari pinjaman peminjam (v8.1.92, Lane 2; jsdom + server sungguhan).
// Masalah: "Pinjamanku" di #/transfer hanya menampilkan pokok + bunga +
// tanggal jatuh tempo tiap pinjaman — peminjam dengan pinjaman di beberapa
// bank TIDAK tahu total beban gabungannya (pokok + bunga + denda) tanpa
// menjumlah sendiri, dan tidak melihat sisa hari sampai jatuh tempo (hanya
// tanggal). Perbaikan:
//   (1) GET /api/bank/loans: tiap pinjaman kini membawa days_left (sisa hari
//       sampai jatuh tempo, 0 bila telat) + respons membawa total_due_idr /
//       total_due_idr_local / total_due_gold (jumlah amount_due semua
//       pinjaman AKTIF, pisah per mata uang; pinjaman lunas tidak dihitung);
//   (2) public/js/app.js (#/transfer): baris "Total tagihan pinjaman aktif"
//       di bawah "Pinjamanku" + "· sisa N hari" pada pinjaman aktif.
// Fixture (pola bank-owner-loan-due-dom.js): pemilik Level 10 + emas 2000 +
// usd 100.000.000 lokal mendirikan negara + bank pemain (tabungan 2%,
// pinjaman 10%/30h); peminjam Level 10 + emas 100 + usd 10.000.000 lokal,
// warga negara itu (wilayah kurs 1,83 — faktor tepat 10.000 lokal per USD).
// Jalankan: node test/bank-my-loans-total-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3542);
const DB_PATH = testDbPath('/tmp/parlementer-bank-my-loans-total-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.1.98';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}
const approx = (a, b, tol = 0.02) => Math.abs(Number(a) - Number(b)) <= tol;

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
async function me(jar) {
  return (await api(jar, '/api/me')).data?.citizen || {};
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

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[bank-my-loans-total-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'bank-my-loans-total-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  const doms = [];
  const db = new DatabaseSync(DB_PATH);

  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[bank-my-loans-total-dom] server tidak menyala'); process.exitCode = 1; return; }

    // (1) Versi + skema (tanpa migrasi — fitur ini hanya tampilan + agregasi).
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.1.98', world.version === EXPECTED_VERSION, `version=${world.version}`);
    const schemaRow = db.prepare("SELECT value FROM db_meta WHERE key = 'schema_version'").get();
    check('Skema 78: db_meta schema_version = 78', schemaRow?.value === '78', `schema=${schemaRow?.value}`);

    // (2) Daftar pemilik + peminjam; pemilik Level 10, dirikan negara + bank.
    const jarO = makeJar(BASE);
    const jarB = makeJar(BASE);
    const rO = await api(jarO, '/api/auth/register', { email: 'domBkO3@test.local', password: 'rahasia123', username: 'pemilik_total' });
    check('Daftar pemilik_total (API)', rO.status === 200 && rO.data.ok, `status=${rO.status}`);
    const rB = await api(jarB, '/api/auth/register', { email: 'domBkB3@test.local', password: 'rahasia123', username: 'peminjam_total' });
    check('Daftar peminjam_total (API)', rB.status === 200 && rB.data.ok, `status=${rB.status}`);
    const owner = await me(jarO);
    const borr = await me(jarB);
    db.prepare('UPDATE citizens SET level = 10, gold = 2000, usd = 100000000 WHERE id = ?').run(owner.id);
    const found = await api(jarO, '/api/countries', { ideology: 'Konservatisme', system: 'presidensial' });
    check('Pemilik mendirikan negara (syarat bank)', found.status === 200, `status=${found.status} ${found.data.error || ''}`);
    const owned = db.prepare('SELECT id FROM regions WHERE country_id IS NOT NULL LIMIT 1').get();
    db.prepare('UPDATE citizens SET home_region_id = ? WHERE id = ?').run(owned.id, owner.id);
    db.prepare("UPDATE regions SET currency_code = 'JWRp', exchange_rate = 1.83 WHERE id = ?").run(owned.id);
    db.prepare('UPDATE citizens SET home_region_id = ? WHERE id = ?').run(owned.id, borr.id);
    db.prepare('UPDATE citizens SET level = 10, gold = 100, usd = 10000000 WHERE id = ?').run(borr.id);
    const fb = await api(jarO, '/api/bank/found', { name: 'Bank Total Jaya', savings_rate: 0.02, loan_rate: 0.10 });
    check('Dirikan Bank Total Jaya (tabungan 2%, pinjaman 10%/30h)', fb.status === 200 && fb.data.ok && /^pb_\d+$/.test(fb.data.code || ''), `status=${fb.status} code=${fb.data.code} ${fb.data.error || ''}`);
    const pbCode = fb.data.code;

    // (3) Dua pinjaman aktif: 10 emas 30h (total 11) + 50.000.000 lokal 30h (total 55.000.000).
    const l1 = await api(jarB, '/api/bank/loan', { bank_code: pbCode, currency: 'gold', amount: 10, term_days: 30 });
    check('Pinjam 10 emas 30h: ok, bunga 1 emas, total 11', l1.status === 200 && l1.data.ok && approx(l1.data.interest, 1) && approx(l1.data.total_due, 11), `status=${l1.status} interest=${l1.data.interest} total_due=${l1.data.total_due}`);
    const l2 = await api(jarB, '/api/bank/loan', { bank_code: pbCode, currency: 'idr', amount: 50000000, term_days: 30 });
    check('Pinjam 50.000.000 lokal 30h: ok, totalDueLocal 55.000.000', l2.status === 200 && approx(l2.data.totalDueLocal, 55000000), `status=${l2.status} totalDueLocal=${l2.data.totalDueLocal}`);

    // (4) GET /api/bank/loans: days_left + total gabungan dua mata uang.
    const loans1 = await api(jarB, '/api/bank/loans');
    const rowG = (loans1.data.loans || []).find((x) => x.id === l1.data.id);
    const rowL = (loans1.data.loans || []).find((x) => x.id === l2.data.id);
    check('GET /api/bank/loans: 2 pinjaman', (loans1.data.loans || []).length === 2, `n=${(loans1.data.loans || []).length}`);
    check('Pinjaman emas aktif: days_left 30 (sisa sebulan penuh)', rowG?.status === 'active' && rowG?.days_left >= 29 && rowG?.days_left <= 30, `status=${rowG?.status} days_left=${rowG?.days_left}`);
    check('Pinjaman lokal aktif: days_left 30', rowL?.status === 'active' && rowL?.days_left >= 29 && rowL?.days_left <= 30, `status=${rowL?.status} days_left=${rowL?.days_left}`);
    check('Total gabungan: total_due_gold = 11 emas', approx(loans1.data.total_due_gold, 11), `total_due_gold=${loans1.data.total_due_gold}`);
    check('Total gabungan: total_due_idr_local = 55.000.000', approx(loans1.data.total_due_idr_local, 55000000), `total_due_idr_local=${loans1.data.total_due_idr_local}`);
    check('Total gabungan: total_due_idr = 5500 (acuan USD)', approx(loans1.data.total_due_idr, 5500), `total_due_idr=${loans1.data.total_due_idr}`);

    // (5) Telat: paksa pinjaman emas lewat jatuh tempo + tick → denda masuk total, days_left 0.
    db.prepare('UPDATE bank_loans SET due_at = ? WHERE id = ?').run(Date.now() - 3600_000, l1.data.id);
    await api(jarB, '/api/me'); // picu maybeTick -> processBankDaily
    await sleep(500);
    const loans2 = await api(jarB, '/api/bank/loans');
    const rowG2 = (loans2.data.loans || []).find((x) => x.id === l1.data.id);
    check("Setelah jatuh tempo + tick: pinjaman emas jadi 'overdue'", rowG2?.status === 'overdue', `status=${rowG2?.status}`);
    check('Telat 1 hari: days_late = 1, penalty = 0,11, days_left = 0', rowG2?.days_late === 1 && approx(rowG2?.penalty, 0.11) && rowG2?.days_left === 0, `days_late=${rowG2?.days_late} penalty=${rowG2?.penalty} days_left=${rowG2?.days_left}`);
    check('Telat: total_due_gold = 11,11 (termasuk denda)', approx(loans2.data.total_due_gold, 11.11), `total_due_gold=${loans2.data.total_due_gold}`);
    check('Telat: total lokal tetap 55.000.000', approx(loans2.data.total_due_idr_local, 55000000), `total_due_idr_local=${loans2.data.total_due_idr_local}`);

    // (6) Statis: app.js merender total + sisa hari di #/transfer.
    const appJs = await (await fetch(BASE + '/js/app.js')).text();
    check("Statis: app.js merender 'Total tagihan pinjaman aktif' (id my-loans-total)",
      appJs.includes('my-loans-total') && appJs.includes('Total tagihan pinjaman aktif'), 'my-loans-total');
    check("Statis: app.js merender 'sisa N hari' dari days_left pada pinjaman aktif",
      appJs.includes('days_left') && appJs.includes('sisa ${x.days_left} hari'), 'days_left/sisa');

    // (7) Halaman #/transfer ter-render: total gabungan + sisa hari pinjaman lokal terlihat.
    const dom = await bootDom(BASE + '/#/transfer', jarB);
    doms.push(dom);
    const rendered = await waitFor(() => {
      const t = dom.window.document.body?.textContent || '';
      return (t.includes('Pinjamanku') && t.includes('Total tagihan pinjaman aktif') && t.includes('55.000.000') && t.includes('11,11') && /sisa (29|30) hari/.test(t)) ? t : null;
    }, 12000);
    check('Halaman #/transfer ter-render (Pinjamanku + total 55.000.000 + 11,11 + sisa 30 hari)', !!rendered);

    // (8) Lunasi pinjaman lokal → total lokal jadi 0, total emas tetap 11,11 (pinjaman lunas tak dihitung).
    const rp = await api(jarB, `/api/bank/loan/${l2.data.id}/repay`, {});
    check('Lunasi pinjaman lokal 55.000.000 (API)', rp.status === 200 && rp.data.ok && approx(rp.data.paidLocal, 55000000), `status=${rp.status} paidLocal=${rp.data.paidLocal} ${rp.data.error || ''}`);
    const loans3 = await api(jarB, '/api/bank/loans');
    check('Setelah lunas: total_due_idr_local = 0', approx(loans3.data.total_due_idr_local, 0), `total_due_idr_local=${loans3.data.total_due_idr_local}`);
    check('Setelah lunas: total_due_gold tetap 11,11', approx(loans3.data.total_due_gold, 11.11), `total_due_gold=${loans3.data.total_due_gold}`);
  } finally {
    for (const d of doms) { try { d.window.close(); } catch {} }
    try { db.close(); } catch {}
    stop();
  }

  console.log(`\n[bank-my-loans-total-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : 0;
}

main().catch((e) => { console.error('[bank-my-loans-total-dom] ERROR:', e); process.exitCode = 1; });
