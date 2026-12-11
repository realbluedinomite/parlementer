// Parlementer — tes DOM total diterima per deposito di "Depositoku" (v8.1.96, Lane 2; jsdom + server sungguhan).
// Masalah: baris tiap deposito di #/transfer hanya menampilkan pokok +
// bunga + bunga berjalan + sisa hari — penabung TIDAK melihat total yang
// akan diterima saat jatuh tempo (pokok + bunga) tanpa menjumlah sendiri,
// dan untuk deposito yang sudah selesai tidak terlihat berapa yang
// sebenarnya diterima (pokok + bunga bila jatuh tempo, pokok saja bila
// ditarik dini karena bunga hangus).
// Perbaikan (tampilan saja, tanpa perubahan API — dihitung dari field yang
// sudah ada: amount/interest + amountLocal/interestLocal):
//   (1) public/js/app.js (#/transfer): helper depPayout/depReceived;
//       deposito AKTIF: "· Diterima saat jatuh tempo: <pokok+bunga>";
//       deposito JATUH TEMPO: "· Diterima: <pokok+bunga>"; deposito
//       DITARIK DINI: "· Diterima: <pokok>".
//   (2) public/js/i18n.js: kunci deposit.payout + deposit.received (id/en).
// Fixture (pola bank-my-deposits-total-dom.js): warga Level 10 + emas 200
// + usd 10.000.000 mendirikan negara, wilayah kurs 1,83 (faktor tepat
// 10.000 lokal per USD); bank pilihan default Parlementer (bunga 30 hari
// 12%).
// Jalankan: node test/bank-my-deposits-payout-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3544);
const DB_PATH = testDbPath('/tmp/parlementer-bank-my-deposits-payout-dom.db');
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

  console.log('[bank-my-deposits-payout-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'bank-my-deposits-payout-test-secret' },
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
    if (!up) { console.log('[bank-my-deposits-payout-dom] server tidak menyala'); process.exitCode = 1; return; }

    // (1) Versi + skema (tanpa migrasi — fitur ini hanya tampilan).
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.1.98', world.version === EXPECTED_VERSION, `version=${world.version}`);
    const schemaRow = db.prepare("SELECT value FROM db_meta WHERE key = 'schema_version'").get();
    check('Skema 78: db_meta schema_version = 78', schemaRow?.value === '78', `schema=${schemaRow?.value}`);

    // (2) Daftar penabung; Level 10, dirikan negara (syarat deposito).
    const jarS = makeJar(BASE);
    const rS = await api(jarS, '/api/auth/register', { email: 'domDepP@test.local', password: 'rahasia123', username: 'penabung_payout' });
    check('Daftar penabung_payout (API)', rS.status === 200 && rS.data.ok, `status=${rS.status}`);
    const saver = await me(jarS);
    db.prepare('UPDATE citizens SET level = 10, gold = 200, usd = 10000000 WHERE id = ?').run(saver.id);
    const found = await api(jarS, '/api/countries', { ideology: 'Konservatisme', system: 'presidensial' });
    check('Penabung mendirikan negara (syarat deposito)', found.status === 200, `status=${found.status} ${found.data.error || ''}`);
    const homeRegion = db.prepare('SELECT home_region_id FROM citizens WHERE id = ?').get(saver.id).home_region_id;
    db.prepare("UPDATE regions SET currency_code = 'JWRp', exchange_rate = 1.83 WHERE id = ?").run(homeRegion);

    // (3) Dua deposito aktif 30 hari di Bank Parlementer (bunga 12%):
    // 100 emas (bunga 12 → diterima 112) + 10.000.000 lokal (bunga
    // 1.200.000 lokal → diterima 11.200.000 lokal).
    const d1 = await api(jarS, '/api/deposit', { currency: 'gold', term_days: 30, amount: 100 });
    check('Deposito 100 emas 30h: ok, bunga 12, bank parlementer',
      d1.status === 200 && d1.data.ok && approx(d1.data.interest, 12) && d1.data.bank?.id === 'parlementer' && approx(d1.data.rate, 0.12),
      `status=${d1.status} interest=${d1.data.interest} rate=${d1.data.rate} ${d1.data.error || ''}`);
    const d2 = await api(jarS, '/api/deposit', { currency: 'idr', term_days: 30, amount: 10000000 });
    check('Deposito 10.000.000 lokal 30h: ok, bunga 120 (1.200.000 lokal)',
      d2.status === 200 && d2.data.ok && approx(d2.data.interest, 120) && approx(d2.data.interestLocal, 1200000) && approx(d2.data.amountLocal, 10000000),
      `status=${d2.status} interest=${d2.data.interest} interestLocal=${d2.data.interestLocal} ${d2.data.error || ''}`);

    // (4) Statis: helper + label diterima ada di app.js / i18n.js.
    const appJs = await (await fetch(BASE + '/js/app.js')).text();
    check("Statis: app.js mendefinisikan depPayout + depReceived",
      appJs.includes('const depPayout') && appJs.includes('const depReceived'), 'depPayout/depReceived');
    check("Statis: app.js merender t('deposit.payout') + t('deposit.received')",
      appJs.includes("t('deposit.payout')") && appJs.includes("t('deposit.received')"), "deposit.payout/received");
    const i18nJs = await (await fetch(BASE + '/js/i18n.js')).text();
    check("Statis: i18n.js punya label 'Diterima saat jatuh tempo' + 'Diterima'",
      i18nJs.includes("'deposit.payout': 'Diterima saat jatuh tempo'") && i18nJs.includes("'deposit.received': 'Diterima'"), 'deposit.payout/received');

    // (5) Halaman #/transfer ter-render: total diterima tiap deposito aktif.
    const dom = await bootDom(BASE + '/#/transfer', jarS);
    doms.push(dom);
    const rendered = await waitFor(() => {
      const t = dom.window.document.body?.textContent || '';
      return (t.includes('DEPOSITOKU') && t.includes('Diterima saat jatuh tempo') && t.includes('112 emas') && t.includes('11.200.000')) ? t : null;
    }, 12000);
    if (!rendered) {
      const t = dom.window.document.body?.textContent || '';
      console.log('[debug] DEPOSITOKU=' + t.includes('DEPOSITOKU') + ' payout=' + t.includes('Diterima saat jatuh tempo')
        + ' 112emas=' + t.includes('112 emas') + ' 11,2jt=' + t.includes('11.200.000'));
      const i = t.indexOf('DEPOSITO');
      console.log('[debug] sekitar DEPOSITO: ' + JSON.stringify(t.slice(Math.max(0, i - 200), i + 2500)));
    }
    check('Halaman #/transfer ter-render (DEPOSITOKU + Diterima saat jatuh tempo: 112 emas + 11.200.000)', !!rendered);

    // (6) Tarik dini deposito lokal → barisnya menampilkan "Diterima:
    // 10.000.000" (pokok saja, bunga hangus); deposito emas tetap aktif
    // dengan "Diterima saat jatuh tempo: 112 emas".
    const wd = await api(jarS, '/api/deposit/' + d2.data.id + '/withdraw', {});
    check('Tarik dini deposito lokal (API): ok, bunga hangus, kembali 10.000.000 lokal',
      wd.status === 200 && wd.data.ok && wd.data.matured === false && approx(wd.data.interest, 0) && approx(wd.data.returnedLocal, 10000000),
      `status=${wd.status} interest=${wd.data.interest} returnedLocal=${wd.data.returnedLocal} ${wd.data.error || ''}`);
    const dom2 = await bootDom(BASE + '/#/transfer', jarS);
    doms.push(dom2);
    const rendered2 = await waitFor(() => {
      const t = dom2.window.document.body?.textContent || '';
      return (t.includes('DEPOSITOKU') && t.includes('Diterima saat jatuh tempo') && t.includes('112 emas') && t.includes('Diterima: 10.000.000')) ? t : null;
    }, 12000);
    if (!rendered2) {
      const t = dom2.window.document.body?.textContent || '';
      console.log('[debug] payout2: DEPOSITOKU=' + t.includes('DEPOSITOKU') + ' payout=' + t.includes('Diterima saat jatuh tempo')
        + ' 112emas=' + t.includes('112 emas') + ' diterima10jt=' + t.includes('Diterima: 10.000.000'));
    }
    check('Setelah tarik dini: baris ditarik menampilkan "Diterima: 10.000.000" (pokok saja)', !!rendered2);

    // (7) Jatuh tempo + tick: deposito emas dicairkan otomatis → barisnya
    // menampilkan "Diterima: 112 emas", dan tidak ada lagi deposito aktif
    // ("Diterima saat jatuh tempo" hilang).
    db.prepare('UPDATE deposits SET mature_at = ? WHERE id = ?').run(Date.now() - 1000, d1.data.id);
    await api(jarS, '/api/me'); // picu maybeTick -> processDueDeposits
    await sleep(500);
    const deps3 = await api(jarS, '/api/deposit');
    const rowG3 = (deps3.data.deposits || []).find((x) => x.id === d1.data.id);
    check("Setelah jatuh tempo + tick: deposito emas jadi 'matured'", rowG3?.status === 'matured', `status=${rowG3?.status}`);
    const dom3 = await bootDom(BASE + '/#/transfer', jarS);
    doms.push(dom3);
    const rendered3 = await waitFor(() => {
      const t = dom3.window.document.body?.textContent || '';
      return (t.includes('DEPOSITOKU') && !t.includes('Diterima saat jatuh tempo') && t.includes('Diterima: 112 emas')) ? t : null;
    }, 12000);
    if (!rendered3) {
      const t = dom3.window.document.body?.textContent || '';
      console.log('[debug] payout3: DEPOSITOKU=' + t.includes('DEPOSITOKU') + ' payoutAktif=' + t.includes('Diterima saat jatuh tempo')
        + ' diterima112=' + t.includes('Diterima: 112 emas'));
    }
    check('Setelah jatuh tempo: baris jatuh tempo menampilkan "Diterima: 112 emas", tanpa "Diterima saat jatuh tempo"', !!rendered3);
  } finally {
    for (const d of doms) { try { d.window.close(); } catch {} }
    try { db.close(); } catch {}
    stop();
  }

  console.log(`\n[bank-my-deposits-payout-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : 0;
}

main().catch((e) => { console.error('[bank-my-deposits-payout-dom] ERROR:', e); process.exitCode = 1; });
