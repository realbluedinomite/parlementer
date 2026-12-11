// Parlementer — tes DOM hitung mundur berakhirnya perang di halaman detail (v8.1.05, Lane 6).
// Membuktikan (server sungguhan + halaman perang di jsdom), poles Perang & Dagang:
// sel "⏰ Berakhir" di halaman detail perang (#/war/:id) selama ini hanya
// menampilkan tanggal + sub yang tidak membantu — perang aktif: "masih
// berlangsung" (tanpa sisa waktu, padahal daftar perang sudah menampilkan
// "sisa ..."), perang dideklarasikan: "pemenang: " kosong (winner null).
// Sesudah poles, sub sel #war-ends-sub:
//   (1) perang aktif: "sisa Nj M mnt" (sama seperti daftar perang);
//   (2) perang aktif yang ends_at-nya sudah lewat: "segera berakhir" —
//       ATAU sudah ditutup tick (closeExpiredWars, DP #119) menjadi
//       "pemenang: defender" + status ended di API (race-tolerant);
//   (3) perang dideklarasikan: "mulai <tanggal aktif, 24 jam sesudah deklarasi>";
//   (4) perang berakhir: tetap "pemenang: <nama pemenang>".
//   (5) API /api/world: versi 8.1.98.
// Jalankan: node test/war-ends-countdown-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';

const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3574);
const DB_PATH = testDbPath('/tmp/parlementer-war-ends-countdown.db');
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
async function api(jar, path, body, method) {
  const res = await jar(path, body === undefined && !method ? undefined : { method: method || 'POST', headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

function openDb() {
  const db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA busy_timeout = 30000;');
  return db;
}

async function bootDom(url, jarFetchFn) {
  const html = await (await fetch(BASE + '/')).text();
  const htmlNoFonts = html.replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/g, '')
    .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>\s*/g, '');
  const dom = new JSDOM(htmlNoFonts, {
    url,
    resources: 'usable',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) {
      window.fetch = jarFetchFn;
      window.URL.createObjectURL = () => 'blob:stub';
      window.URL.revokeObjectURL = () => {};
      window.Image = class {
        constructor() { this.width = 800; this.height = 600; this._src = ''; }
        set src(v) { this._src = v; setTimeout(() => { if (typeof this.onload === 'function') this.onload(); }, 0); }
        get src() { return this._src; }
      };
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

async function waitFor(doc, sel, pred, tries = 20) {
  for (let i = 0; i < tries; i++) {
    const el = doc.querySelector(sel);
    if (el && pred(el)) return el;
    await sleep(500);
  }
  return doc.querySelector(sel);
}

const fmtDateId = (ts) => new Date(ts).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[war-ends-countdown-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'war-ends-countdown-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/api/world'); up = r.ok; } catch { await sleep(250); }
    }
    check('server menyala dan /api/world merespons', up);
    if (!up) { process.exitCode = 1; return; }
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.1.98', world.version === EXPECTED_VERSION, `version=${world.version}`);

    const jarA = makeJar();
    let r = await api(jarA, '/api/auth/register', { email: 'war-ends@test.local', password: 'war12345', username: 'warga_war_ends' });
    check('Register pemain A berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
    const me = (await api(jarA, '/api/me', undefined, 'GET')).data.citizen;
    check('Pemain A punya warga + wilayah', !!me && !!me.region_id, `region_id=${me?.region_id}`);

    const now = Date.now();
    const db = openDb();
    const ins = db.prepare("INSERT INTO wars (name, region_id, attacker_label, defender_label, score_a, score_d, status, winner, ends_at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)");
    // (1) Perang aktif, berakhir 5 jam 30 mnt lagi (angka jam tahan selisih
    // render < 1 menit: "5j 29/30 mnt" sama-sama lolos pola "sisa 5j").
    const activeId = Number(ins.run('Perang Tes Hitung Mundur', me.region_id, 'Pemberontak Tes', 'Republik Indonesia', 10, 5, 'active', '', now + 5 * 3600000 + 30 * 60000, now).lastInsertRowid);
    // (2) Perang aktif yang ends_at-nya sudah lewat (belum sempat ditutup tick).
    const staleId = Number(ins.run('Perang Tes Kedaluwarsa', me.region_id, 'Pemberontak Tes', 'Republik Indonesia', 3, 9, 'active', '', now - 60000, now - 86400000).lastInsertRowid);
    // (3) Perang dideklarasikan sekarang → aktif 24 jam lagi.
    const declaredId = Number(ins.run('Perang Tes Deklarasi', me.region_id, 'Pemberontak Tes', 'Republik Indonesia', 0, 0, 'declared', '', now + 24 * 3600000 + 7 * 86400000, now).lastInsertRowid);
    // (4) Perang berakhir, pemenang Pemberontak Tes.
    const endedId = Number(ins.run('Perang Tes Berakhir', me.region_id, 'Pemberontak Tes', 'Republik Indonesia', 50, 20, 'ended', 'Pemberontak Tes', now - 86400000, now - 8 * 86400000).lastInsertRowid);
    db.close();
    check('4 perang tes dibuat', activeId > 0 && staleId > 0 && declaredId > 0 && endedId > 0,
      `active=${activeId} stale=${staleId} declared=${declaredId} ended=${endedId}`);

    // ---- (1) DOM: perang aktif → "sisa 5j …" + tanggal berakhir benar ----
    dom = await bootDom(BASE + '/#/war/' + activeId, jarA);
    let doc = dom.window.document;
    const subActive = await waitFor(doc, '#war-ends-sub', (el) => el.textContent.includes('sisa'));
    const subActiveText = subActive?.textContent || '';
    check('DOM perang aktif: sub "sisa 5j … mnt"', /sisa 5j \d+ mnt/.test(subActiveText), `teks="${subActiveText}"`);
    check('DOM perang aktif: sub bukan lagi "masih berlangsung"', !subActiveText.includes('masih berlangsung'), `teks="${subActiveText}"`);
    dom.window.close(); dom = null;

    // ---- (2) DOM: perang aktif kedaluwarsa → "segera berakhir" ATAU sudah
    // ditutup tick menjadi "pemenang: defender" (closeExpiredWars jalan
    // fire-and-forget di tiap request — pola race-tolerant PR #51: terima
    // kedua hasil render, verifikasi lewat API bila sudah ditutup). ----
    dom = await bootDom(BASE + '/#/war/' + staleId, jarA);
    doc = dom.window.document;
    const subStale = await waitFor(doc, '#war-ends-sub', (el) => el.textContent.length > 0);
    const subStaleText = subStale?.textContent || '';
    if (subStaleText.includes('segera berakhir')) {
      check('DOM perang aktif kedaluwarsa: sub "segera berakhir"', true, `teks="${subStaleText}"`);
    } else {
      check('DOM perang aktif kedaluwarsa: sub "segera berakhir" / sudah ditutup tick', subStaleText.includes('pemenang: defender'), `teks="${subStaleText}"`);
      const staleApi = (await api(jarA, `/api/wars/${staleId}`, undefined, 'GET')).data.war;
      check('API perang kedaluwarsa: tick menutupnya (ended, pemenang defender)', staleApi?.status === 'ended' && staleApi?.winner === 'defender',
        `status=${staleApi?.status} winner=${staleApi?.winner}`);
    }
    dom.window.close(); dom = null;

    // ---- (3) DOM: perang dideklarasikan → "mulai <tanggal aktif>" ----
    dom = await bootDom(BASE + '/#/war/' + declaredId, jarA);
    doc = dom.window.document;
    const subDeclared = await waitFor(doc, '#war-ends-sub', (el) => el.textContent.includes('mulai'));
    const subDeclaredText = subDeclared?.textContent || '';
    const expectedStart = fmtDateId(now + 24 * 3600000);
    check('DOM perang dideklarasikan: sub "mulai <tanggal aktif 24 jam lagi>"',
      subDeclaredText.includes('mulai') && subDeclaredText.includes(expectedStart),
      `teks="${subDeclaredText}" expected="${expectedStart}"`);
    check('DOM perang dideklarasikan: sub bukan "pemenang: " kosong', !subDeclaredText.includes('pemenang:'), `teks="${subDeclaredText}"`);
    dom.window.close(); dom = null;

    // ---- (4) DOM: perang berakhir → tetap "pemenang: Pemberontak Tes" ----
    dom = await bootDom(BASE + '/#/war/' + endedId, jarA);
    doc = dom.window.document;
    const subEnded = await waitFor(doc, '#war-ends-sub', (el) => el.textContent.includes('pemenang'));
    const subEndedText = subEnded?.textContent || '';
    check('DOM perang berakhir: sub "pemenang: Pemberontak Tes"', subEndedText.includes('pemenang: Pemberontak Tes'), `teks="${subEndedText}"`);
  } catch (e) {
    console.error('[war-ends-countdown-dom] ERROR:', e);
    process.exitCode = 1;
  } finally {
    if (dom) dom.window.close();
    stop();
  }
  console.log(`\n[war-ends-countdown-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : process.exitCode || 0;
}

main();
