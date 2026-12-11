// Parlementer — tes DOM Estimasi Bunga Tabungan di halaman #/bank (v8.1.92, jsdom + server sungguhan).
// Membuktikan fitur BARU (Lane 2, poles Ekonomi & Database):
//   (1) Penabung di bank pemain melihat estimasi bunga tabungan 30 hari dari
//       saldo SAAT INI di panel DAFTAR BANK (#/bank): saldo lokal x tarif +
//       emas x tarif (tarif = bunga tabungan bank pilihannya). Contoh: saldo
//       1.000.000 + 100 emas di bank bunga 10% -> "+-100.000,00 JWRp + +-10,00 emas".
//   (2) Estimasi TIDAK tampil bila: bank pilihan bank SISTEM (tidak memberi
//       bunga tabungan), pemain adalah PEMILIK bank itu sendiri (pemilik tidak
//       dibungai saldonya sendiri — processBankDaily), atau tarif tabungan 0%.
//   (3) Statis: bank-menu.js memuat #savings-estimate + i18n bank.savingsEstimate (id+en).
// Fixture: pemilik + penabung di satu wilayah (kurs JWRp 1,83, seperti
// bank-menu-dom.js). Bunga tabungan harian tidak menggeser angka: processBankDaily
// hanya membayar per hari PENUH dan pertama kali hanya menandai jam (tanpa backpay).
// Jalankan: node test/bank-savings-estimate-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3533);
const DB_PATH = testDbPath('/tmp/parlementer-bank-savings-estimate-dom.db');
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

  console.log('[bank-savings-estimate-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'bank-savings-estimate-test-secret' },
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
    if (!up) { console.log('[bank-savings-estimate-dom] server tidak menyala'); process.exitCode = 1; return; }

    // (1) Versi + skema (tanpa perubahan DB — fitur ini murni tampilan).
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.1.98', world.version === EXPECTED_VERSION, `version=${world.version}`);
    const schemaRow = db.prepare("SELECT value FROM db_meta WHERE key = 'schema_version'").get();
    check('Skema 78: db_meta schema_version = 78', schemaRow?.value === '78', `schema=${schemaRow?.value}`);

    // (2) Daftar pemilik (o1) + 2 penabung (s1 di bank pemain, s2 di bank sistem).
    const jars = {};
    const ids = {};
    for (const u of ['o1', 's1', 's2']) {
      jars[u] = makeJar(BASE);
      const r = await api(jars[u], '/api/auth/register', { email: `domSe${u}@test.local`, password: 'rahasia123', username: `est_${u}` });
      check(`Daftar est_${u} (API)`, r.status === 200 && r.data.ok, `status=${r.status}`);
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
    const listS1 = await api(jars.s1, '/api/bank/list');
    check('List S1: myBank = Bank Bunga', listS1.data.myBank === bankCode, `myBank=${listS1.data.myBank}`);

    // (4) Statis: implementasi + i18n.
    const menuJs = await (await fetch(BASE + '/js/bank-menu.js')).text();
    check('Statis: bank-menu.js memuat #savings-estimate', menuJs.includes('savings-estimate'), 'bank-menu.js');
    check('Statis: bank-menu.js memuat t(bank.savingsEstimate)', menuJs.includes("t('bank.savingsEstimate')"), 'bank-menu.js');
    const i18nJs = await (await fetch(BASE + '/js/i18n.js')).text();
    check('Statis: i18n bank.savingsEstimate ada (id+en)',
      (i18nJs.match(/'bank\.savingsEstimate'/g) || []).length >= 2,
      `n=${(i18nJs.match(/'bank\.savingsEstimate'/g) || []).length}`);

    // (5a) DOM penabung S1: estimasi tampil — 1.000.000 x 10% = 100.000 lokal, 100 x 10% = 10 emas.
    const domS1 = await bootDom(BASE + '/#/bank', jars.s1);
    doms.push(domS1);
    const estEl = await waitFor(() => domS1.window.document.getElementById('savings-estimate'), 12000);
    check('DOM penabung: #savings-estimate tampil', !!estEl, estEl ? estEl.textContent.trim() : 'tidak ada');
    const estText = estEl ? estEl.textContent : '';
    check('DOM penabung: label estimasi bunga tabungan', estText.includes('Estimasi bunga tabungan'), estText.trim());
    check('DOM penabung: bunga lokal 100.000 (1.000.000 x 10%)', estText.includes('100.000'), estText.trim());
    check('DOM penabung: bunga emas 10 (100 x 10%)', estText.includes('10 emas'), estText.trim());
    check('DOM penabung: nama bank pilihan tampil (Bank Bunga)', (domS1.window.document.body?.textContent || '').includes('Bank Bunga'));

    // (5b) DOM pemilik O1: TIDAK ada estimasi (pemilik tidak dibungai saldonya sendiri).
    const domO1 = await bootDom(BASE + '/#/bank', jars.o1);
    doms.push(domO1);
    await waitFor(() => (domO1.window.document.body?.textContent || '').includes('Bank Bunga'), 12000);
    check('DOM pemilik: #savings-estimate TIDAK tampil', !domO1.window.document.getElementById('savings-estimate'));

    // (5c) DOM penabung S2 (bank sistem): TIDAK ada estimasi.
    const domS2 = await bootDom(BASE + '/#/bank', jars.s2);
    doms.push(domS2);
    await waitFor(() => (domS2.window.document.body?.textContent || '').includes('DAFTAR BANK'), 12000);
    check('DOM bank sistem: #savings-estimate TIDAK tampil', !domS2.window.document.getElementById('savings-estimate'));

    // (5d) Tarif 0%: pemilik ubah bunga tabungan jadi 0 -> estimasi S1 hilang.
    const rates0 = await api(jars.o1, '/api/bank/rates', { savings_rate: 0, loan_rate: 0.08 });
    check('Pemilik ubah bunga tabungan jadi 0%', rates0.status === 200, `status=${rates0.status} ${rates0.data.error || ''}`);
    const domS1b = await bootDom(BASE + '/#/bank', jars.s1);
    doms.push(domS1b);
    await waitFor(() => (domS1b.window.document.body?.textContent || '').includes('Bank Bunga'), 12000);
    check('DOM tarif 0%: #savings-estimate TIDAK tampil', !domS1b.window.document.getElementById('savings-estimate'));

    console.log(`\n[bank-savings-estimate-dom] ${passed} lolos, ${failed} gagal`);
    if (failed > 0) process.exitCode = 1;
  } finally {
    for (const d of doms) { try { d.window.close(); } catch {} }
    try { db.close(); } catch {}
    stop();
  }
}

main();
