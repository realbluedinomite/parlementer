// Parlementer — tes DOM Bunga Deposito Yang Masih Harus Dibayar pemilik bank (v8.1.92, jsdom + server sungguhan).
// Membuktikan fitur BARU (Lane 2, poles Ekonomi & Database):
//   (1) /api/bank/mine mengembalikan kewajiban bunga deposito AKTIF di bank
//       milik pemain: pending_deposit_interest_idr (+_local) / _gold +
//       pending_deposit_count. Bunga deposito bank pemain dibayar dari saldo
//       pemilik saat jatuh tempo (processDueDeposits) — panel pemilik selama
//       ini hanya menampilkan interest_paid kumulatif (yang SUDAH dibayar).
//   (2) Deposito di bank LAIN (sistem) tidak masuk hitungan; deposito yang
//       ditarik dini keluar dari hitungan (status bukan 'active').
//   (3) DOM pemilik #/bank menampilkan #pending-deposit-interest dengan
//       angka yang benar; DOM bukan pemilik TIDAK menampilkan baris itu.
// Fixture: pemilik + 2 penabung di satu wilayah (kurs JWRp 1,83, seperti
// bank-savings-estimate-dom.js). Bank Bunga tabungan 10% -> bunga deposito
// bank pemain = 10% x jangka/30: 30 hari = 10%, 7 hari = 2,33%.
//   s1 deposito 183.000 lokal 30 hari -> pokok acuan 18,3 (183.000 x 1,83
//   / 18.300), bunga 1,83 (lokal 18.300); deposito 10 emas 7 hari ->
//   bunga 0,23 emas.
//   s2 deposito 183.000 lokal 30 hari di bank SISTEM (12%) -> bunga 2,2
//   acuan, tidak dihitung.
// Bunga tabungan harian tidak menggeser angka: processBankDaily hanya
// membayar per hari PENUH dan pertama kali hanya menandai jam (tanpa backpay).
// Jalankan: node test/bank-pending-deposit-interest-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3534);
const DB_PATH = testDbPath('/tmp/parlementer-bank-pending-deposit-interest-dom.db');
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

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[bank-pending-deposit-interest-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'bank-pending-deposit-interest-test-secret' },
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
    if (!up) { console.log('[bank-pending-deposit-interest-dom] server tidak menyala'); process.exitCode = 1; return; }

    // (1) Versi + skema (tanpa perubahan DB — fitur ini murni agregasi baca).
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.1.98', world.version === EXPECTED_VERSION, `version=${world.version}`);
    const schemaRow = db.prepare("SELECT value FROM db_meta WHERE key = 'schema_version'").get();
    check('Skema 78: db_meta schema_version = 78', schemaRow?.value === '78', `schema=${schemaRow?.value}`);

    // (2) Daftar pemilik (o1) + 2 penabung (s1 di bank pemain, s2 di bank sistem).
    const jars = {};
    const ids = {};
    for (const u of ['o1', 's1', 's2']) {
      jars[u] = makeJar(BASE);
      const r = await api(jars[u], '/api/auth/register', { email: `domPd${u}@test.local`, password: 'rahasia123', username: `pend_${u}` });
      check(`Daftar pend_${u} (API)`, r.status === 200 && r.data.ok, `status=${r.status}`);
      ids[u] = (await me(jars[u])).id;
    }

    // O1: Level 10 + emas, lalu dirikan negara (syarat bank).
    db.prepare('UPDATE citizens SET level = 10, gold = 2000, usd = 100000000 WHERE id = ?').run(ids.o1);
    const foundC = await api(jars.o1, '/api/countries', { ideology: 'Konservatisme', system: 'presidensial' });
    check('O1 mendirikan negara (syarat bank)', foundC.status === 200, `status=${foundC.status} ${foundC.data.error || ''}`);
    const owned = db.prepare('SELECT id, country_id FROM regions WHERE country_id IS NOT NULL LIMIT 1').get();
    const countryId = owned.country_id;
    db.prepare('UPDATE citizens SET home_region_id = ? WHERE id = ?').run(owned.id, ids.o1);
    db.prepare("UPDATE regions SET currency_code = 'JWRp', exchange_rate = 1.83 WHERE id = ?").run(owned.id);
    // S1 + S2 jadi warga negara yang sama; S1 penabung bank pemain, S2 tetap bank sistem.
    for (const u of ['s1', 's2']) {
      db.prepare('UPDATE citizens SET home_region_id = ?, level = 10 WHERE id = ?').run(owned.id, ids[u]);
    }
    db.prepare('UPDATE citizens SET usd = 1000000, gold = 100 WHERE id = ?').run(ids.s1);
    db.prepare('UPDATE citizens SET usd = 500000, gold = 50 WHERE id = ?').run(ids.s2);

    // (3) O1 dirikan bank pemain bunga tabungan 10%.
    const fb = await api(jars.o1, '/api/bank/found', { name: 'Bank Bunga', savings_rate: 0.10, loan_rate: 0.08 });
    check('Dirikan Bank Bunga (tabungan 10%): ok', fb.status === 200 && fb.data.ok, `status=${fb.status} code=${fb.data.code} ${fb.data.error || ''}`);
    const bankCode = fb.data.code;
    const choose = await api(jars.s1, '/api/bank/choose', { bank_code: bankCode });
    check('S1 memilih Bank Bunga sebagai bank pilihan', choose.status === 200, `status=${choose.status} ${choose.data.error || ''}`);

    // (4) S1 buka 2 deposito di Bank Bunga; S2 1 deposito di bank sistem.
    const depIdr = await api(jars.s1, '/api/deposit', { currency: 'idr', term_days: 30, amount: 183000 });
    check('S1 deposito 183.000 lokal 30 hari di Bank Bunga', depIdr.status === 200 && depIdr.data.ok, `status=${depIdr.status} ${depIdr.data.error || ''}`);
    check('Deposito idr: bunga acuan 1,83 (18,3 x 10%)', depIdr.data.interest === 1.83, `interest=${depIdr.data.interest}`);
    check('Deposito idr: bunga lokal 18.300', depIdr.data.interestLocal === 18300, `interestLocal=${depIdr.data.interestLocal}`);
    const depGold = await api(jars.s1, '/api/deposit', { currency: 'gold', term_days: 7, amount: 10 });
    check('S1 deposito 10 emas 7 hari di Bank Bunga', depGold.status === 200 && depGold.data.ok, `status=${depGold.status} ${depGold.data.error || ''}`);
    check('Deposito emas: bunga 0,23 (10 x 2,33%)', depGold.data.interest === 0.23, `interest=${depGold.data.interest}`);
    const depSys = await api(jars.s2, '/api/deposit', { currency: 'idr', term_days: 30, amount: 183000 });
    check('S2 deposito 183.000 lokal 30 hari di bank sistem', depSys.status === 200 && depSys.data.ok, `status=${depSys.status} ${depSys.data.error || ''}`);
    check('Deposito sistem: bunga 2,2 (18,3 x 12% bank Parlementer)', depSys.data.interest === 2.2, `interest=${depSys.data.interest}`);

    // (5) API /api/bank/mine pemilik: kewajiban = 1,83 + 0,23 emas, 2 deposito; deposito sistem tidak masuk.
    const mine = await api(jars.o1, '/api/bank/mine');
    check('GET /api/bank/mine pemilik: ok', mine.status === 200, `status=${mine.status}`);
    check('Mine: pending idr 1,83', mine.data.pending_deposit_interest_idr === 1.83, `pending_idr=${mine.data.pending_deposit_interest_idr}`);
    check('Mine: pending idr lokal 18.300', mine.data.pending_deposit_interest_idr_local === 18300, `pending_idr_local=${mine.data.pending_deposit_interest_idr_local}`);
    check('Mine: pending emas 0,23', mine.data.pending_deposit_interest_gold === 0.23, `pending_gold=${mine.data.pending_deposit_interest_gold}`);
    check('Mine: pending count 2', mine.data.pending_deposit_count === 2, `count=${mine.data.pending_deposit_count}`);

    // (6) Statis: implementasi + i18n.
    const menuJs = await (await fetch(BASE + '/js/bank-menu.js')).text();
    check('Statis: bank-menu.js memuat #pending-deposit-interest', menuJs.includes('pending-deposit-interest'), 'bank-menu.js');
    check('Statis: bank-menu.js memuat t(bank.pendingDepositInterest)', menuJs.includes("t('bank.pendingDepositInterest')"), 'bank-menu.js');
    const i18nJs = await (await fetch(BASE + '/js/i18n.js')).text();
    check('Statis: i18n bank.pendingDepositInterest ada (id+en)',
      (i18nJs.match(/'bank\.pendingDepositInterest'/g) || []).length >= 2,
      `n=${(i18nJs.match(/'bank\.pendingDepositInterest'/g) || []).length}`);

    // (7a) DOM pemilik O1: baris kewajiban tampil dengan angka benar.
    const domO1 = await bootDom(BASE + '/#/bank', jars.o1);
    doms.push(domO1);
    const pendEl = await waitFor(() => domO1.window.document.getElementById('pending-deposit-interest'), 12000);
    check('DOM pemilik: #pending-deposit-interest tampil', !!pendEl, pendEl ? pendEl.textContent.trim() : 'tidak ada');
    const pendText = pendEl ? pendEl.textContent : '';
    check('DOM pemilik: label bunga deposito yang masih harus dibayar', pendText.includes('Bunga deposito yang masih harus dibayar'), pendText.trim());
    check('DOM pemilik: bunga lokal 18.300', pendText.includes('18.300'), pendText.trim());
    check('DOM pemilik: bunga emas 0,23', pendText.includes('0,23 emas'), pendText.trim());
    check('DOM pemilik: 2 deposito aktif', pendText.includes('2 deposito aktif'), pendText.trim());

    // (7b) DOM penabung S1 (bukan pemilik): baris kewajiban TIDAK tampil.
    const domS1 = await bootDom(BASE + '/#/bank', jars.s1);
    doms.push(domS1);
    await waitFor(() => (domS1.window.document.body?.textContent || '').includes('Bank Bunga'), 12000);
    check('DOM penabung: #pending-deposit-interest TIDAK tampil', !domS1.window.document.getElementById('pending-deposit-interest'));

    // (8) Tarik dini deposito emas -> kewajiban emas hilang, count jadi 1, idr tetap.
    const wd = await api(jars.s1, `/api/deposit/${depGold.data.id}/withdraw`, {});
    check('S1 tarik dini deposito emas', wd.status === 200 && wd.data.ok && wd.data.matured === false, `status=${wd.status} matured=${wd.data.matured}`);
    const mine2 = await api(jars.o1, '/api/bank/mine');
    check('Mine sesudah tarik dini: pending emas 0', mine2.data.pending_deposit_interest_gold === 0, `pending_gold=${mine2.data.pending_deposit_interest_gold}`);
    check('Mine sesudah tarik dini: pending idr tetap 1,83', mine2.data.pending_deposit_interest_idr === 1.83, `pending_idr=${mine2.data.pending_deposit_interest_idr}`);
    check('Mine sesudah tarik dini: pending count 1', mine2.data.pending_deposit_count === 1, `count=${mine2.data.pending_deposit_count}`);

    // (8b) DOM pemilik sesudah tarik dini: baris tetap ada (idr) tapi tanpa bagian emas, count 1.
    const domO1b = await bootDom(BASE + '/#/bank', jars.o1);
    doms.push(domO1b);
    const pendEl2 = await waitFor(() => domO1b.window.document.getElementById('pending-deposit-interest'), 12000);
    check('DOM pemilik sesudah tarik dini: baris tetap tampil', !!pendEl2, pendEl2 ? pendEl2.textContent.trim() : 'tidak ada');
    const pendText2 = pendEl2 ? pendEl2.textContent : '';
    check('DOM pemilik sesudah tarik dini: tanpa bagian emas', !pendText2.includes('emas'), pendText2.trim());
    check('DOM pemilik sesudah tarik dini: 1 deposito aktif', pendText2.includes('1 deposito aktif'), pendText2.trim());

    console.log(`\n[bank-pending-deposit-interest-dom] ${passed} lolos, ${failed} gagal`);
    if (failed > 0) process.exitCode = 1;
  } finally {
    for (const d of doms) { try { d.window.close(); } catch {} }
    try { db.close(); } catch {}
    stop();
  }
}

main();
