// Parlementer — tes DOM header HP (item DP #125, v8.1.13).
// Laporan bos 8 Des 2026 12:06 WIB + screenshot: di HP 401–560px header
// berantakan — lencana XP "733/10000" meluber dari perisai, pill dompet
// Rp6,4 miliar mendesak nama negara jadi "PARLE...", header membungkus
// 3 baris. Akar: aturan polish PR #18 memaksa ikon aksi 44px di
// 401–560px (5×44 + sisi 116 + perisai 40 + gap = 412px > konten 384px
// di layar 412px) sehingga .hud-actions membungkus ke baris 2.
// Membuktikan (di jsdom + server sungguhan):
//   (1) CSS: tidak ada lagi aturan aksi 44px; aksi 36px di 401–560px
//       dan 32px di 361–400px — baris 1 muat di 401px (364 ≤ 373);
//   (2) CSS: lencana XP mengecil di ≤560px (10px) supaya tidak meluber
//       jauh dari perisai 40px;
//   (3) Pill dompet: saldo ≥ 1 miliar tampil ringkas ("Rp6,43 M"),
//       saldo kecil tetap tampil penuh (kontrol);
//   (4) Detik jam punya kelas .hud-clock-s sehingga aturan sembunyikan
//       detik ≤480px benar-benar bekerja (sebelumnya span hanya ber-id,
//       aturan CSS tidak pernah kena);
//   (5) Teks lencana XP tetap digit/digit (bukan format ringkas).
// Catatan jujur: jsdom tidak menghitung layout sungguhan, jadi "muat di
// baris 1" dibuktikan lewat nilai CSS-nya + hitungan lebar di komentar
// CSS; bukti visual akhir di Chromium sungguhan (skrip header-repro):
// 412px sebelum hudH 170 (4 baris berantakan) → sesudah split hudH 152
// (3 baris rapi: aksi+perisai, identitas penuh, dompet penuh),
// lencana 69px → 61px, pill USD 147px → 102px, identitas 47px → 384px
// (nama + wilayah tampil utuh); 360px hudH 140, identitas 338px penuh.
// Jalankan: node test/header-hp-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3554);
const DB_PATH = testDbPath('/tmp/parlementer-header-hp-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.1.98';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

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

  console.log('[header-hp-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'header-hp-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  let dom2 = null;
  try {
    await sleep(1200);

    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.1.98', world.version === EXPECTED_VERSION, `version=${world.version}`);
    // --- (1)+(2) Aturan CSS penentu lebar baris 1 + lencana XP.
    const cssRes = await fetch(BASE + '/css/style.css');
    const css = await cssRes.text();
    check('CSS utama disajikan (200)', cssRes.status === 200 && css.length > 10000, `bytes=${css.length}`);
    check('CSS: TIDAK ada lagi aturan aksi 44px (akar bungkus baris 2)',
      !/\.hud-actions\s+\.hud-icon\s*\{\s*width:\s*44px/.test(css));
    check('CSS: aksi 36px di 401–560px',
      /@media\s*\(min-width:\s*401px\)\s*and\s*\(max-width:\s*560px\)\s*\{[^}]*\.hud-actions\s+\.hud-icon\s*\{\s*width:\s*36px/.test(css));
    check('CSS: aksi 32px di 361–400px',
      /@media\s*\(max-width:\s*400px\)\s*and\s*\(min-width:\s*361px\)\s*\{[^}]*\.hud-actions\s+\.hud-icon\s*\{\s*width:\s*32px/.test(css));
    check('CSS: lencana XP 10px di ≤560px (tidak meluber jauh dari perisai)',
      /\.hud-shield-badge\s*\{\s*font-size:\s*10px/.test(css));
    check('CSS: detik jam disembunyikan ≤480px (aturan .hud-clock-s ada)',
      css.includes('.hud-clock-s') && /@media\s*\(max-width:\s*480px\)\s*\{\s*\.hud-clock-s\s*\{/.test(css));

    // --- Warga kaya (saldo 6.432.019.500, Lv 100, XP 733) — kasus bos.
    const jar = makeJar();
    const r = await api(jar, '/api/auth/register', { email: 'domHeader@test.local', password: 'rahasia123', username: 'warga_header' });
    check('Daftar warga_header (API)', r.status === 200 && r.data.ok);
    const db = new DatabaseSync(DB_PATH);
    db.exec('PRAGMA busy_timeout = 30000;');
    db.prepare('UPDATE citizens SET level = 100, xp = 733, usd = 6432019500 WHERE user_id = (SELECT id FROM users WHERE username = ?)').run('warga_header');
    db.close();
    dom = await bootDom(BASE + '/#/dashboard', jar);
    const doc = dom.window.document;
    const hud = doc.querySelector('header.hud');
    check('Header HUD ada', !!hud);
    const me = (await api(jar, '/api/me')).data;
    const rc = me.regionCurrency;
    const expectedCompact = rc
      ? rc.code + (Number(rc.balanceLocal) / 1e9).toLocaleString('id-ID', { maximumFractionDigits: 2 }) + ' M'
      : 'Rp6,43 M';
    check('Pill USD ringkas ≥1 miliar ("…6,43 M", bukan 13 digit penuh)',
      (doc.querySelector('#hud-usd')?.textContent || '') === expectedCompact,
      doc.querySelector('#hud-usd')?.textContent);
    check('Lencana XP tetap digit/digit (bukan format ringkas)',
      /^\d+\/\d+$/.test(doc.querySelector('#hud-xp')?.textContent || ''),
      doc.querySelector('#hud-xp')?.textContent);
    check('Lencana XP "733/10000" (kasus bos)',
      (doc.querySelector('#hud-xp')?.textContent || '') === '733/10000',
      doc.querySelector('#hud-xp')?.textContent);
    const clockS = doc.querySelector('#hud-clock-s');
    check('#hud-clock-s punya kelas .hud-clock-s (aturan sembunyi detik kena)',
      !!clockS && clockS.classList.contains('hud-clock-s'));
    check('Pill jam tampil HH:MM',
      /^\d{2}:\d{2}$/.test(doc.querySelector('#hud-clock-hm')?.textContent || ''),
      doc.querySelector('#hud-clock-hm')?.textContent);
    check('Nama warga tampil di identitas header (CSS mengkapitalkan)',
      (doc.querySelector('#hud-name')?.textContent || '').toLowerCase().includes('warga_header'),
      doc.querySelector('#hud-name')?.textContent);

    // --- Kontrol: warga baru saldo kecil tetap tampil penuh.
    const jar2 = makeJar();
    const r2 = await api(jar2, '/api/auth/register', { email: 'domHeader2@test.local', password: 'rahasia123', username: 'warga_header2' });
    check('Daftar warga_header2 (API)', r2.status === 200 && r2.data.ok);
    dom2 = await bootDom(BASE + '/#/dashboard', jar2);
    const doc2 = dom2.window.document;
    const me2 = (await api(jar2, '/api/me')).data;
    const rc2 = me2.regionCurrency;
    const expectedFull = rc2
      ? rc2.code + Number(rc2.balanceLocal).toLocaleString('id-ID', { maximumFractionDigits: 2 })
      : 'Rp9.150.000';
    check('Kontrol: pill USD saldo kecil tetap tampil penuh (tanpa " M")',
      (doc2.querySelector('#hud-usd')?.textContent || '') === expectedFull,
      doc2.querySelector('#hud-usd')?.textContent);
  } finally {
    if (dom) dom.window.close();
    if (dom2) dom2.window.close();
    stop();
  }
  console.log(`\n[header-hp-dom] ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
