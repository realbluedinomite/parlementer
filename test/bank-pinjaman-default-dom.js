// Parlementer — tes DOM perbaikan tombol PINJAM bank (DP #146, v8.1.92, Lane 2; jsdom + server sungguhan).
// Akar masalah (laporan Rizkykopling, cs-19): formulir pinjaman di #/transfer
// SELALU memilih bank pertama dalam daftar (Kilat) — BUKAN bank pemain.
// Bank hanya bisa meminjamkan sampai total simpanannya, dan Kilat hampir
// tidak pernah punya simpanan (warga baru default ke Parlementer) — jadi
// klik PINJAM pertama pemain hampir selalu gagal di server dengan pesan
// "hanya bisa meminjamkan sampai total simpanannya (0 ...)" yang samar;
// dari sisi pemain tombolnya tampak "tidak merespons". Perbaikan:
//   (1) dropdown #ln-bank otomatis memilih bank pemain sendiri
//       (myBankCode) — saldo pemain sendiri ikut menghitung pagu bank itu;
//   (2) tiap opsi menampilkan batas pinjam bank itu (lendable idr lokal +
//       emas) dari GET /api/bank/list (field baru lendable_idr,
//       lendable_idr_local, lendable_gold);
//   (3) preview memperingatkan bila jumlah melebihi dana bank yang dipilih;
//   (4) handler PINJAM menolak sebelum confirm (toast jelas) bila jumlah
//       melebihi dana bank, dan guard bila loan_rates bank tak tersedia —
//       klik selalu menjawab, tidak pernah diam;
//   (5) POST /api/bank/loan: bank tanpa simpanan sama sekali kini menjawab
//       "tidak punya dana untuk dipinjamkan ... pilih bank lain".
// Fixture: satu pemain di wilayah JWRp 1,83 (seperti bank-v2-dom.js),
// saldo lokal 100.000.000 + emas 1000, bank pilihan default Parlementer.
// Jalankan: node test/bank-pinjaman-default-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM, VirtualConsole } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3536);
const DB_PATH = testDbPath('/tmp/parlementer-bank-pinjaman-default-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.1.98';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}
const approx = (a, b, tol = 1) => Math.abs(Number(a) - Number(b)) <= tol;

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

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[bank-pinjaman-default-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'bank-pinjaman-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  const db = new DatabaseSync(DB_PATH);
  const errors = [];

  try {
    let up = false;
    for (let i = 0; i < 120 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[bank-pinjaman-default-dom] server tidak menyala'); process.exitCode = 1; return; }

    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.1.98', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // Pemain: saldo lokal besar + emas, negara + wilayah JWRp 1,83.
    const jar = makeJar(BASE);
    const rReg = await api(jar, '/api/auth/register', { email: 'domPinjam@test.local', password: 'rahasia123', username: 'peminjam_dom' });
    check('Daftar peminjam_dom (API)', rReg.status === 200 && rReg.data.ok, `status=${rReg.status}`);
    const c = await me(jar);
    // Emas 1000 dulu supaya bisa bayar biaya pendirian negara (100 emas).
    db.prepare('UPDATE citizens SET level = 10, gold = 1000 WHERE id = ?').run(c.id);
    const found = await api(jar, '/api/countries', { ideology: 'Konservatisme', system: 'presidensial' });
    check('Peminjam mendirikan negara (syarat pinjam)', found.status === 200, `status=${found.status} ${found.data.error || ''}`);
    // Saldo dipulihkan SETELAH dirikan negara (pendirian memotong 100 emas).
    db.prepare('UPDATE citizens SET gold = 1000, usd = 100000000 WHERE id = ?').run(c.id);
    const owned = db.prepare('SELECT id FROM regions WHERE country_id IS NOT NULL LIMIT 1').get();
    db.prepare('UPDATE citizens SET home_region_id = ? WHERE id = ?').run(owned.id, c.id);
    db.prepare("UPDATE regions SET currency_code = 'JWRp', exchange_rate = 1.83 WHERE id = ?").run(owned.id);

    // (2) API: /api/bank/list membawa lendable per bank.
    const list = await api(jar, '/api/bank/list');
    const banks = list.data.banks || [];
    const kilat = banks.find((b) => b.code === 'kilat');
    const parl = banks.find((b) => b.code === 'parlementer');
    check('GET /api/bank/list: bank sistem ada (kilat + parlementer + rakyat)', banks.length >= 3 && !!kilat && !!parl, `n=${banks.length}`);
    check('GET /api/bank/list: Kilat lendable 0 (tanpa simpanan)', kilat?.lendable_idr === 0 && kilat?.lendable_gold === 0, `idr=${kilat?.lendable_idr} gold=${kilat?.lendable_gold}`);
    check('GET /api/bank/list: Parlementer lendable_idr_local ≈ saldo pemain (100.000.000 JWRp)', approx(parl?.lendable_idr_local, 100000000, 2), `lendable_idr_local=${parl?.lendable_idr_local}`);
    check('GET /api/bank/list: Parlementer lendable_gold = 1000 (emas pemain)', approx(parl?.lendable_gold, 1000), `lendable_gold=${parl?.lendable_gold}`);
    check('GET /api/bank/list: myBank = parlementer (default pemain)', list.data.myBank === 'parlementer', `myBank=${list.data.myBank}`);

    // (5) API: pinjam dari Kilat (dana 0) ditolak dengan pesan baru yang jelas.
    const loanKilat = await api(jar, '/api/bank/loan', { bank_code: 'kilat', currency: 'idr', amount: 100000, term_days: 30 });
    check('POST /api/bank/loan ke Kilat (dana 0): 400 + pesan "tidak punya dana ... pilih bank lain"', loanKilat.status === 400 && /tidak punya dana untuk dipinjamkan/.test(loanKilat.data.error || '') && /pilih bank lain/.test(loanKilat.data.error || ''), `status=${loanKilat.status} ${loanKilat.data.error || ''}`);

    // DOM #/transfer (confirm = true, tangkap error window).
    const vc = new VirtualConsole();
    // "Not implemented" jsdom (mis. window.scrollTo di route()) diabaikan —
    // stub jsdom, bukan error kode; error sungguhan tetap ditangkap.
    vc.on('jsdomError', (e) => { const m = e?.detail?.stack || e?.message || String(e); if (!/Not implemented/.test(m)) errors.push('jsdomError: ' + m); });
    const html = await (await fetch(BASE + '/')).text();
    const htmlNoFonts = html.replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/g, '').replace(/<link[^>]*fonts\.gstatic\.com[^>]*>/g, '');
    const dom = new JSDOM(htmlNoFonts, {
      url: BASE + '/#/transfer',
      resources: 'usable', runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: vc,
      beforeParse(window) {
        window.fetch = async (u, o) => jar(u, o);
        window.confirm = () => true;
        window.alert = () => {};
      },
    });
    const { window } = dom;
    await new Promise((resolve) => {
      if (window.document.readyState === 'complete') resolve();
      else window.addEventListener('load', resolve);
      setTimeout(resolve, 5000);
    });
    await sleep(2000);
    const doc = window.document;
    const toastText = () => (doc.querySelector('#toast')?.textContent || '').trim();

    // (1) Dropdown otomatis memilih bank pemain sendiri (parlementer).
    const sel = doc.querySelector('#ln-bank');
    check('DOM: dropdown pinjaman ada + terpilih = bank sendiri (parlementer, bukan Kilat)', !!sel && sel.value === 'parlementer', `value=${sel?.value}`);
    const optKilat = [...doc.querySelectorAll('#ln-bank option')].find((o) => o.value === 'kilat');
    const optParl = [...doc.querySelectorAll('#ln-bank option')].find((o) => o.value === 'parlementer');
    check('DOM: opsi Kilat menampilkan batas pinjam 0', /bisa pinjam s\.d\./.test(optKilat?.textContent || '') && /0/.test(optKilat?.textContent || ''), optKilat?.textContent?.trim());
    check('DOM: opsi Parlementer menampilkan batas pinjam ≈ 100.000.000 JWRp', /100\.000\.000/.test(optParl?.textContent || ''), optParl?.textContent?.trim());

    const amt = doc.querySelector('#ln-amount');
    const setAmt = async (v) => { amt.value = String(v); amt.dispatchEvent(new window.Event('input', { bubbles: true })); await sleep(300); };
    const setBank = async (code) => { sel.value = code; sel.dispatchEvent(new window.Event('change', { bubbles: true })); await sleep(300); };

    // (3)+(4) Bank Kilat + jumlah 200.000: preview memperingatkan, klik
    // PINJAM menjawab toast jelas dan TIDAK membuat pinjaman.
    await setBank('kilat');
    await setAmt(200000);
    check('DOM: preview Kilat 200.000 memperingatkan dana bank tidak cukup', /hanya bisa meminjamkan/.test(doc.querySelector('#ln-preview')?.textContent || ''), doc.querySelector('#ln-preview')?.textContent?.trim()?.slice(0, 160));
    doc.querySelector('#btn-ln-borrow').click();
    await sleep(1200);
    check('DOM: klik PINJAM ke Kilat menjawab toast "hanya bisa meminjamkan s.d. ..." (bukan diam)', /hanya bisa meminjamkan/.test(toastText()) && /pilih bank lain/.test(toastText()), toastText().slice(0, 160));
    const loansAfterKilat = await api(jar, '/api/bank/loans');
    check('DOM: klik PINJAM ke Kilat TIDAK membuat pinjaman', (loansAfterKilat.data.loans || []).length === 0, `n=${(loansAfterKilat.data.loans || []).length}`);

    // Bank sendiri (Parlementer) + jumlah 200.000: preview normal, klik
    // PINJAM berhasil dan pinjaman tercatat.
    await setBank('parlementer');
    check('DOM: preview Parlementer 200.000 tanpa peringatan dana', !/hanya bisa meminjamkan/.test(doc.querySelector('#ln-preview')?.textContent || '') && /210\.000/.test(doc.querySelector('#ln-preview')?.textContent || ''), doc.querySelector('#ln-preview')?.textContent?.trim()?.slice(0, 160));
    doc.querySelector('#btn-ln-borrow').click();
    // Toast "Pinjaman cair" masuk antrean di belakang toast Kilat (3,5 dtk)
    // — tunggu sampai antrean tampil.
    await sleep(3000);
    check('DOM: klik PINJAM ke Parlementer menjawab toast "Pinjaman cair"', /Pinjaman cair/.test(toastText()), toastText().slice(0, 160));
    const loansAfterParl = await api(jar, '/api/bank/loans');
    const ln = (loansAfterParl.data.loans || [])[0];
    check('DOM: pinjaman tercatat (1 pinjaman, pokok lokal 200.000, bank Parlementer)', (loansAfterParl.data.loans || []).length === 1 && approx(ln?.principalLocal, 200000) && ln?.bank_code === 'parlementer', `n=${(loansAfterParl.data.loans || []).length} principalLocal=${ln?.principalLocal} bank=${ln?.bank_code}`);

    // Statis: panduan ekonomi-25 mendokumentasikan perilaku baru.
    const guideJs = fs.readFileSync(new URL('../public/js/guide-data.js', import.meta.url).pathname, 'utf8');
    check('Statis: panduan ekonomi-25 menyebut formulir pinjaman memilih bank sendiri + batas pinjam', /otomatis memilih bankmu sendiri/.test(guideJs) && /batas pinjam tiap bank/.test(guideJs));
    check('Statis: total panduan 278 (276 + sosial-29 ubah pesan sendiri, v8.1.92)', (guideJs.match(/\{ id: '[^']+', cat: '/g) || []).length === 278, `total=${(guideJs.match(/\{ id: '[^']+', cat: '/g) || []).length}`);

    check('Tidak ada error window selama tes', errors.length === 0, errors.slice(0, 2).join(' | '));
    window.close();
  } finally {
    stop();
    try { db.close(); } catch {}
  }

  console.log(`\n[bank-pinjaman-default-dom] ${passed} lolos, ${failed} gagal`);
  if (failed) process.exitCode = 1;
}
main();
