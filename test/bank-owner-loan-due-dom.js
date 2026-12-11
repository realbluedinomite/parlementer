// Parlementer — tes DOM total tagihan pinjaman di panel pemilik bank (v8.1.92, Lane 2; jsdom + server sungguhan).
// Masalah: panel pemilik bank (#/bank, "Pinjaman di bankku") hanya menampilkan
// pokok + jangka + bunga tiap pinjaman — pemilik TIDAK tahu berapa total yang
// akan diterimanya (pokok + bunga + denda bila telat), padahal tampilan
// peminjam (#/transfer, GET /api/bank/loans) sudah menampilkan total tagihan
// (amountDueLocal) sejak lama. Perbaikan:
//   (1) GET /api/bank/mine: tiap pinjaman kini membawa amount_due, penalty,
//       days_late + amountDueLocal / penaltyLocal (mata uang daerah pemilik),
//       dihitung loanAmountDue — pola yang sama seperti /api/bank/loans;
//   (2) public/js/bank-menu.js: baris "Pinjaman di bankku" menampilkan total
//       tagihan tebal + rincian telat (N hari, denda) bila overdue;
//   (3) panduan ekonomi-25 mendokumentasikan perilaku baru (total 278 — 276 + sosial-29 ubah pesan sendiri, v8.1.92).
// Fixture (pola bank-pemain-dom.js): pemilik Level 10 + emas 2000 + usd
// 100.000.000 lokal mendirikan negara + bank pemain (tabungan 2%, pinjaman
// 10%/30h); peminjam Level 10 + emas 100 + usd 10.000.000 lokal, warga negara
// itu (wilayah kurs 1,83 — faktor tepat 10.000 lokal per USD).
// Jalankan: node test/bank-owner-loan-due-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3541);
const DB_PATH = testDbPath('/tmp/parlementer-bank-owner-loan-due-dom.db');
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

  console.log('[bank-owner-loan-due-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'bank-owner-loan-due-test-secret' },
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
    if (!up) { console.log('[bank-owner-loan-due-dom] server tidak menyala'); process.exitCode = 1; return; }

    // (1) Versi + skema.
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.1.98', world.version === EXPECTED_VERSION, `version=${world.version}`);
    const schemaRow = db.prepare("SELECT value FROM db_meta WHERE key = 'schema_version'").get();
    check('Skema 78: db_meta schema_version = 78', schemaRow?.value === '78', `schema=${schemaRow?.value}`);

    // (2) Daftar pemilik + peminjam; pemilik Level 10, dirikan negara + bank.
    const jarO = makeJar(BASE);
    const jarB = makeJar(BASE);
    const rO = await api(jarO, '/api/auth/register', { email: 'domBkO2@test.local', password: 'rahasia123', username: 'pemilik_tagihan' });
    check('Daftar pemilik_tagihan (API)', rO.status === 200 && rO.data.ok, `status=${rO.status}`);
    const rB = await api(jarB, '/api/auth/register', { email: 'domBkB2@test.local', password: 'rahasia123', username: 'peminjam_tagihan' });
    check('Daftar peminjam_tagihan (API)', rB.status === 200 && rB.data.ok, `status=${rB.status}`);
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
    const fb = await api(jarO, '/api/bank/found', { name: 'Bank Tagihan Jaya', savings_rate: 0.02, loan_rate: 0.10 });
    check('Dirikan Bank Tagihan Jaya (tabungan 2%, pinjaman 10%/30h)', fb.status === 200 && fb.data.ok && /^pb_\d+$/.test(fb.data.code || ''), `status=${fb.status} code=${fb.data.code} ${fb.data.error || ''}`);
    const pbCode = fb.data.code;

    // (3) Peminjam pinjam 10 emas 30h (bunga 10% = 1 emas, total 11).
    const l1 = await api(jarB, '/api/bank/loan', { bank_code: pbCode, currency: 'gold', amount: 10, term_days: 30 });
    check('Pinjam 10 emas 30h: ok, bunga 1 emas, total 11', l1.status === 200 && l1.data.ok && approx(l1.data.interest, 1) && approx(l1.data.total_due, 11), `status=${l1.status} interest=${l1.data.interest} total_due=${l1.data.total_due}`);

    // (4) Panel pemilik: total tagihan pinjaman emas terlihat SEBELUM telat.
    const mine1 = await api(jarO, '/api/bank/mine');
    const row1 = (mine1.data.loans || []).find((x) => x.id === l1.data.id);
    check('GET /api/bank/mine: 1 pinjaman', (mine1.data.loans || []).length === 1, `n=${(mine1.data.loans || []).length}`);
    check('Panel pemilik: pinjaman aktif, amount_due = 11 (pokok 10 + bunga 1)', row1?.status === 'active' && approx(row1?.amount_due, 11), `status=${row1?.status} amount_due=${row1?.amount_due}`);
    check('Panel pemilik: amountDueLocal = 11 emas', approx(row1?.amountDueLocal, 11), `amountDueLocal=${row1?.amountDueLocal}`);
    check('Panel pemilik: belum telat — penalty 0, days_late 0', approx(row1?.penalty, 0) && row1?.days_late === 0, `penalty=${row1?.penalty} days_late=${row1?.days_late}`);

    // (5) Pinjaman lokal 50.000.000 (5000 USD, bunga 500 USD, total 5500 USD).
    const l2 = await api(jarB, '/api/bank/loan', { bank_code: pbCode, currency: 'idr', amount: 50000000, term_days: 30 });
    check('Pinjam 50.000.000 lokal 30h: ok, totalDueLocal 55.000.000', l2.status === 200 && approx(l2.data.totalDueLocal, 55000000), `status=${l2.status} totalDueLocal=${l2.data.totalDueLocal}`);
    const mine2 = await api(jarO, '/api/bank/mine');
    const row2 = (mine2.data.loans || []).find((x) => x.id === l2.data.id);
    check('Panel pemilik: pinjaman lokal amount_due = 5500 USD', approx(row2?.amount_due, 5500), `amount_due=${row2?.amount_due}`);
    check('Panel pemilik: pinjaman lokal amountDueLocal = 55.000.000', approx(row2?.amountDueLocal, 55000000), `amountDueLocal=${row2?.amountDueLocal}`);

    // (6) Telat: paksa pinjaman emas lewat jatuh tempo + tick → denda masuk total.
    db.prepare('UPDATE bank_loans SET due_at = ? WHERE id = ?').run(Date.now() - 3600_000, l1.data.id);
    await api(jarB, '/api/me'); // picu maybeTick -> processBankDaily
    await sleep(500);
    const mine3 = await api(jarO, '/api/bank/mine');
    const row3 = (mine3.data.loans || []).find((x) => x.id === l1.data.id);
    check("Setelah jatuh tempo + tick: pinjaman emas jadi 'overdue'", row3?.status === 'overdue', `status=${row3?.status}`);
    check('Telat 1 hari: days_late = 1, penalty = 0,11 (1% × 11)', row3?.days_late === 1 && approx(row3?.penalty, 0.11), `days_late=${row3?.days_late} penalty=${row3?.penalty}`);
    check('Telat: amount_due = 11,11 (pokok + bunga + denda)', approx(row3?.amount_due, 11.11), `amount_due=${row3?.amount_due}`);
    check('Telat: amountDueLocal = 11,11 emas', approx(row3?.amountDueLocal, 11.11), `amountDueLocal=${row3?.amountDueLocal}`);
    check('Telat: penaltyLocal = 0,11 emas', approx(row3?.penaltyLocal, 0.11), `penaltyLocal=${row3?.penaltyLocal}`);

    // (7) Statis: bank-menu.js merender total tagihan + panduan ekonomi-25.
    const menuJs = await (await fetch(BASE + '/js/bank-menu.js')).text();
    check("Statis: bank-menu.js merender amountDueLocal di 'Pinjaman di bankku'",
      menuJs.includes('amountDueLocal') && menuJs.includes('Pinjaman di bankku'), 'amountDueLocal');
    check("Statis: bank-menu.js merender rincian telat (days_late + denda)",
      menuJs.includes('days_late') && menuJs.includes('denda'), 'days_late/denda');
    const guideJs = await (await fetch(BASE + '/js/guide-data.js')).text();
    const guideIds = guideJs.match(/\{ id: '[^']+', cat: '/g) || [];
    check('Statis: panduan ekonomi-25 menyebut total tagihan (total 278)',
      guideJs.includes('total tagihan tiap pinjaman') && guideIds.length === 278, `total=${guideIds.length}`);

    // (8) Halaman #/bank ter-render: total tagihan telat 11,11 terlihat.
    const dom = await bootDom(BASE + '/#/bank', jarO);
    doms.push(dom);
    const rendered = await waitFor(() => {
      const t = dom.window.document.body?.textContent || '';
      return (t.includes('Pinjaman di bankku') && t.includes('peminjam_tagihan') && t.includes('11,11')) ? t : null;
    }, 12000);
    check('Halaman #/bank ter-render (Pinjaman di bankku + peminjam_tagihan + 11,11)', !!rendered);
  } finally {
    for (const d of doms) { try { d.window.close(); } catch {} }
    try { db.close(); } catch {}
    stop();
  }

  console.log(`\n[bank-owner-loan-due-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : 0;
}

main().catch((e) => { console.error('[bank-owner-loan-due-dom] ERROR:', e); process.exitCode = 1; });
