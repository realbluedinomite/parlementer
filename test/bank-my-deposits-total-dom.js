// Parlementer — tes DOM total deposito aktif + sisa hari "Depositoku" (v8.1.90, Lane 2; jsdom + server sungguhan).
// Masalah: "Depositoku" di #/transfer hanya menampilkan pokok + bunga +
// tanggal jatuh tempo tiap deposito — penabung dengan deposito di dua mata
// uang TIDAK tahu total pokok + total bunga gabungannya tanpa menjumlah
// sendiri, dan tidak melihat sisa hari sampai jatuh tempo (hanya tanggal).
// Perbaikan:
//   (1) GET /api/deposit: tiap deposito kini membawa days_left (sisa hari
//       sampai jatuh tempo, 0 bila bukan aktif) + respons membawa
//       total_principal_idr / total_principal_idr_local /
//       total_principal_gold + total_interest_idr / total_interest_idr_local
//       / total_interest_gold (jumlah deposito AKTIF, pisah per mata uang;
//       deposito jatuh tempo / ditarik dini tidak dihitung);
//   (2) public/js/app.js (#/transfer): baris "Total deposito aktif" di
//       bawah "Depositoku" + "· sisa N hari" pada deposito aktif.
// Fixture (pola deposito-bank-dom.js + bank-my-loans-total-dom.js): warga
// Level 10 + emas 200 + usd 10.000.000 mendirikan negara, wilayah kurs
// 1,83 (faktor tepat 10.000 lokal per USD); bank pilihan default
// Parlementer (bunga 30 hari 12%).
// Jalankan: node test/bank-my-deposits-total-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3543);
const DB_PATH = testDbPath('/tmp/parlementer-bank-my-deposits-total-dom.db');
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

  console.log('[bank-my-deposits-total-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'bank-my-deposits-total-test-secret' },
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
    if (!up) { console.log('[bank-my-deposits-total-dom] server tidak menyala'); process.exitCode = 1; return; }

    // (1) Versi + skema (tanpa migrasi — fitur ini hanya tampilan + agregasi).
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.1.98', world.version === EXPECTED_VERSION, `version=${world.version}`);
    const schemaRow = db.prepare("SELECT value FROM db_meta WHERE key = 'schema_version'").get();
    check('Skema 78: db_meta schema_version = 78', schemaRow?.value === '78', `schema=${schemaRow?.value}`);

    // (2) Daftar penabung; Level 10, dirikan negara (syarat deposito).
    const jarS = makeJar(BASE);
    const rS = await api(jarS, '/api/auth/register', { email: 'domDepS@test.local', password: 'rahasia123', username: 'penabung_total' });
    check('Daftar penabung_total (API)', rS.status === 200 && rS.data.ok, `status=${rS.status}`);
    const saver = await me(jarS);
    db.prepare('UPDATE citizens SET level = 10, gold = 200, usd = 10000000 WHERE id = ?').run(saver.id);
    const found = await api(jarS, '/api/countries', { ideology: 'Konservatisme', system: 'presidensial' });
    check('Penabung mendirikan negara (syarat deposito)', found.status === 200, `status=${found.status} ${found.data.error || ''}`);
    const homeRegion = db.prepare('SELECT home_region_id FROM citizens WHERE id = ?').get(saver.id).home_region_id;
    db.prepare("UPDATE regions SET currency_code = 'JWRp', exchange_rate = 1.83 WHERE id = ?").run(homeRegion);

    // (3) Dua deposito aktif 30 hari di Bank Parlementer (bunga 12%):
    // 100 emas (bunga 12) + 10.000.000 lokal (pokok 1.000 acuan USD, bunga 120 / 1.200.000 lokal).
    const d1 = await api(jarS, '/api/deposit', { currency: 'gold', term_days: 30, amount: 100 });
    check('Deposito 100 emas 30h: ok, bunga 12, bank parlementer',
      d1.status === 200 && d1.data.ok && approx(d1.data.interest, 12) && d1.data.bank?.id === 'parlementer' && approx(d1.data.rate, 0.12),
      `status=${d1.status} interest=${d1.data.interest} rate=${d1.data.rate} ${d1.data.error || ''}`);
    const d2 = await api(jarS, '/api/deposit', { currency: 'idr', term_days: 30, amount: 10000000 });
    check('Deposito 10.000.000 lokal 30h: ok, bunga 120 (1.200.000 lokal)',
      d2.status === 200 && d2.data.ok && approx(d2.data.interest, 120) && approx(d2.data.interestLocal, 1200000) && approx(d2.data.amountLocal, 10000000),
      `status=${d2.status} interest=${d2.data.interest} interestLocal=${d2.data.interestLocal} ${d2.data.error || ''}`);

    // (4) GET /api/deposit: days_left + total gabungan dua mata uang.
    const deps1 = await api(jarS, '/api/deposit');
    const rowG = (deps1.data.deposits || []).find((x) => x.id === d1.data.id);
    const rowL = (deps1.data.deposits || []).find((x) => x.id === d2.data.id);
    check('GET /api/deposit: 2 deposito', (deps1.data.deposits || []).length === 2, `n=${(deps1.data.deposits || []).length}`);
    check('Deposito emas aktif: days_left 30 (sisa sebulan penuh)', rowG?.status === 'active' && rowG?.days_left >= 29 && rowG?.days_left <= 30, `status=${rowG?.status} days_left=${rowG?.days_left}`);
    check('Deposito lokal aktif: days_left 30', rowL?.status === 'active' && rowL?.days_left >= 29 && rowL?.days_left <= 30, `status=${rowL?.status} days_left=${rowL?.days_left}`);
    check('Total gabungan: total_principal_gold = 100 emas', approx(deps1.data.total_principal_gold, 100), `total_principal_gold=${deps1.data.total_principal_gold}`);
    check('Total gabungan: total_interest_gold = 12 emas', approx(deps1.data.total_interest_gold, 12), `total_interest_gold=${deps1.data.total_interest_gold}`);
    check('Total gabungan: total_principal_idr = 1000 (acuan USD)', approx(deps1.data.total_principal_idr, 1000), `total_principal_idr=${deps1.data.total_principal_idr}`);
    check('Total gabungan: total_principal_idr_local = 10.000.000', approx(deps1.data.total_principal_idr_local, 10000000), `total_principal_idr_local=${deps1.data.total_principal_idr_local}`);
    check('Total gabungan: total_interest_idr = 120 (acuan USD)', approx(deps1.data.total_interest_idr, 120), `total_interest_idr=${deps1.data.total_interest_idr}`);
    check('Total gabungan: total_interest_idr_local = 1.200.000', approx(deps1.data.total_interest_idr_local, 1200000), `total_interest_idr_local=${deps1.data.total_interest_idr_local}`);

    // (5) Statis: app.js merender total + sisa hari di #/transfer.
    const appJs = await (await fetch(BASE + '/js/app.js')).text();
    check("Statis: app.js merender 'Total deposito aktif' (id my-deposits-total)",
      appJs.includes('my-deposits-total') && appJs.includes('Total deposito aktif') && appJs.includes('bunga yang akan didapat'), 'my-deposits-total');
    check("Statis: app.js merender 'sisa N hari' dari days_left pada deposito aktif",
      appJs.includes('days_left') && appJs.includes('sisa ${d.days_left} hari'), 'days_left/sisa');

    // (6) Halaman #/transfer ter-render: total gabungan + sisa hari terlihat.
    const dom = await bootDom(BASE + '/#/transfer', jarS);
    doms.push(dom);
    const rendered = await waitFor(() => {
      const t = dom.window.document.body?.textContent || '';
      return (t.includes('DEPOSITOKU') && t.includes('Total deposito aktif') && t.includes('10.000.000') && t.includes('1.200.000') && t.includes('100 emas') && t.includes('12 emas') && /sisa (29|30) hari/.test(t)) ? t : null;
    }, 12000);
    if (!rendered) {
      const t = dom.window.document.body?.textContent || '';
      console.log('[debug] DEPOSITOKU=' + t.includes('DEPOSITOKU') + ' total=' + t.includes('Total deposito aktif')
        + ' 10jt=' + t.includes('10.000.000') + ' 1,2jt=' + t.includes('1.200.000')
        + ' 100emas=' + t.includes('100 emas') + ' 12emas=' + t.includes('12 emas')
        + ' sisa30=' + /sisa (29|30) hari/.test(t));
      const i = t.indexOf('DEPOSITO');
      console.log('[debug] sekitar DEPOSITO: ' + JSON.stringify(t.slice(Math.max(0, i - 200), i + 2500)));
    }
    check('Halaman #/transfer ter-render (DEPOSITOKU + total 10.000.000 + bunga 1.200.000 + 100 emas + 12 emas + sisa 30 hari)', !!rendered);

    // (7) Tarik dini deposito lokal → total lokal jadi 0, total emas tetap (deposito ditarik tak dihitung).
    const wd = await api(jarS, '/api/deposit/' + d2.data.id + '/withdraw', {});
    check('Tarik dini deposito lokal (API): ok, bunga hangus, kembali 10.000.000 lokal',
      wd.status === 200 && wd.data.ok && wd.data.matured === false && approx(wd.data.interest, 0) && approx(wd.data.returnedLocal, 10000000),
      `status=${wd.status} interest=${wd.data.interest} returnedLocal=${wd.data.returnedLocal} ${wd.data.error || ''}`);
    const deps2 = await api(jarS, '/api/deposit');
    check('Setelah tarik dini: total_principal_idr_local = 0', approx(deps2.data.total_principal_idr_local, 0), `total_principal_idr_local=${deps2.data.total_principal_idr_local}`);
    check('Setelah tarik dini: total_interest_idr_local = 0', approx(deps2.data.total_interest_idr_local, 0), `total_interest_idr_local=${deps2.data.total_interest_idr_local}`);
    check('Setelah tarik dini: total_principal_gold tetap 100', approx(deps2.data.total_principal_gold, 100), `total_principal_gold=${deps2.data.total_principal_gold}`);
    check('Setelah tarik dini: total_interest_gold tetap 12', approx(deps2.data.total_interest_gold, 12), `total_interest_gold=${deps2.data.total_interest_gold}`);

    // (8) Jatuh tempo + tick: deposito emas dicairkan otomatis → total emas jadi 0.
    db.prepare('UPDATE deposits SET mature_at = ? WHERE id = ?').run(Date.now() - 1000, d1.data.id);
    await api(jarS, '/api/me'); // picu maybeTick -> processDueDeposits
    await sleep(500);
    const deps3 = await api(jarS, '/api/deposit');
    const rowG3 = (deps3.data.deposits || []).find((x) => x.id === d1.data.id);
    check("Setelah jatuh tempo + tick: deposito emas jadi 'matured'", rowG3?.status === 'matured', `status=${rowG3?.status}`);
    check('Setelah jatuh tempo: total_principal_gold = 0', approx(deps3.data.total_principal_gold, 0), `total_principal_gold=${deps3.data.total_principal_gold}`);
    check('Setelah jatuh tempo: total_interest_gold = 0', approx(deps3.data.total_interest_gold, 0), `total_interest_gold=${deps3.data.total_interest_gold}`);
  } finally {
    for (const d of doms) { try { d.window.close(); } catch {} }
    try { db.close(); } catch {}
    stop();
  }

  console.log(`\n[bank-my-deposits-total-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : 0;
}

main().catch((e) => { console.error('[bank-my-deposits-total-dom] ERROR:', e); process.exitCode = 1; });
