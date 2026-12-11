// Parlementer — tes DOM hitung mundur perang berjalan LANGSUNG (v8.1.44, Lane 6).
// Membuktikan (server sungguhan + halaman perang di jsdom), poles Perang & Dagang:
// sel "⏰ Berakhir" di halaman detail + kartu daftar perang selama ini
// menampilkan sisa waktu yang BEKU sejak render ("sisa 5j 30 mnt" tidak
// pernah berubah selagi halaman dibuka). Sesudah poles, elemen
// [data-war-countdown] diperbarui interval 1 detik yang sama dengan
// travel/pemilu (warCountdownText):
//   (1) perang aktif < 1 jam: "sisa N mnt S dtk" BERDETAK tiap detik;
//   (2) perang aktif >= 1 jam: format menit stabil "sisa 5j 30 mnt"
//       (sama seperti sebelumnya — cek regresi war-ends-countdown);
//   (3) perang dideklarasikan: sub tetap "mulai <tanggal aktif>" + span
//       "mulai dalam 23 jam 59 mnt" yang berdetak;
//   (4) perang berakhir: TANPA elemen [data-war-countdown], sub tetap
//       "pemenang: <nama>";
//   (5) daftar perang #/war: kartu aktif + kartu dideklarasikan ikut
//       berdetak (span yang sama);
//   (6) perang yang habis waktunya saat halaman dibuka: halaman dimuat
//       ulang sekali → "pemenang: defender" (sudah ditutup tick) ATAU
//       "segera berakhir" (race-tolerant, pola PR #51).
// Jalankan: node test/war-countdown-live-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';

const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3575);
const DB_PATH = testDbPath('/tmp/parlementer-war-countdown-live.db');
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
const parseSisa = (text) => {
  const m = /sisa (\d+) mnt (\d+) dtk/.exec(text);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[war-countdown-live-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'war-countdown-live-dom-test-secret' },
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
    let r = await api(jarA, '/api/auth/register', { email: 'war-live@test.local', password: 'war12345', username: 'warga_war_live' });
    check('Register pemain A berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
    const me = (await api(jarA, '/api/me', undefined, 'GET')).data.citizen;
    check('Pemain A punya warga + wilayah', !!me && !!me.region_id, `region_id=${me?.region_id}`);

    const now = Date.now();
    const db = openDb();
    const ins = db.prepare("INSERT INTO wars (name, region_id, attacker_label, defender_label, score_a, score_d, status, winner, ends_at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)");
    // (1) Perang aktif, berakhir ~90 detik lagi (< 1 jam → detik berdetak).
    const shortEndsAt = now + 90000;
    const shortId = Number(ins.run('Perang Tes Live Pendek', me.region_id, 'Pemberontak Tes', 'Republik Indonesia', 10, 5, 'active', '', shortEndsAt, now).lastInsertRowid);
    // (2) Perang aktif, berakhir 5 jam 30 mnt lagi (format menit stabil).
    const longId = Number(ins.run('Perang Tes Live Panjang', me.region_id, 'Pemberontak Tes', 'Republik Indonesia', 10, 5, 'active', '', now + 5 * 3600000 + 30 * 60000, now).lastInsertRowid);
    // (3) Perang dideklarasikan sekarang → aktif 24 jam lagi.
    const declaredId = Number(ins.run('Perang Tes Live Deklarasi', me.region_id, 'Pemberontak Tes', 'Republik Indonesia', 0, 0, 'declared', '', now + 24 * 3600000 + 7 * 86400000, now).lastInsertRowid);
    // (4) Perang berakhir, pemenang Pemberontak Tes.
    const endedId = Number(ins.run('Perang Tes Live Berakhir', me.region_id, 'Pemberontak Tes', 'Republik Indonesia', 50, 20, 'ended', 'Pemberontak Tes', now - 86400000, now - 8 * 86400000).lastInsertRowid);
    // (5) Perang aktif yang habis dalam ~4 detik (uji muat ulang sekali).
    const expiringId = Number(ins.run('Perang Tes Live Kedaluwarsa', me.region_id, 'Pemberontak Tes', 'Republik Indonesia', 3, 9, 'active', '', now + 4000, now).lastInsertRowid);
    db.close();
    check('5 perang tes dibuat', shortId > 0 && longId > 0 && declaredId > 0 && endedId > 0 && expiringId > 0,
      `short=${shortId} long=${longId} declared=${declaredId} ended=${endedId} expiring=${expiringId}`);

    // ---- (1) DOM: perang aktif < 1 jam → detik BERDETAK ----
    dom = await bootDom(BASE + '/#/war/' + shortId, jarA);
    let doc = dom.window.document;
    const spanShort = await waitFor(doc, '#war-ends-sub [data-war-countdown]', (el) => /sisa \d+ mnt \d+ dtk/.test(el.textContent));
    const t1 = parseSisa(spanShort?.textContent || '');
    check('DOM perang aktif <1 jam: span "sisa N mnt S dtk"', t1 !== null, `teks="${spanShort?.textContent || ''}"`);
    check('DOM perang aktif <1 jam: data-ends-at = ends_at perang', spanShort?.dataset.endsAt === String(shortEndsAt), `data-ends-at=${spanShort?.dataset.endsAt}`);
    await sleep(2600);
    const t2 = parseSisa(doc.querySelector('#war-ends-sub [data-war-countdown]')?.textContent || '');
    check('DOM perang aktif <1 jam: hitung mundur BERDETAK (detik berkurang)', t2 !== null && t1 !== null && t2 < t1 && t1 - t2 >= 1 && t1 - t2 <= 5, `t1=${t1} dtk → t2=${t2} dtk`);
    dom.window.close(); dom = null;

    // ---- (2) DOM: perang aktif >= 1 jam → format menit stabil ----
    dom = await bootDom(BASE + '/#/war/' + longId, jarA);
    doc = dom.window.document;
    const spanLong = await waitFor(doc, '#war-ends-sub [data-war-countdown]', (el) => /sisa 5j \d+ mnt/.test(el.textContent));
    check('DOM perang aktif >=1 jam: span "sisa 5j … mnt" (format menit stabil)', /sisa 5j \d+ mnt/.test(spanLong?.textContent || ''), `teks="${spanLong?.textContent || ''}"`);
    check('DOM perang aktif >=1 jam: tanpa detik (tidak berubah tiap detik)', !/\d+ dtk/.test(spanLong?.textContent || ''), `teks="${spanLong?.textContent || ''}"`);
    dom.window.close(); dom = null;

    // ---- (3) DOM: perang dideklarasikan → tanggal + "mulai dalam …" ----
    dom = await bootDom(BASE + '/#/war/' + declaredId, jarA);
    doc = dom.window.document;
    const subDeclared = await waitFor(doc, '#war-ends-sub', (el) => el.textContent.includes('mulai'));
    const subDeclaredText = subDeclared?.textContent || '';
    const expectedStart = fmtDateId(now + 24 * 3600000);
    check('DOM perang dideklarasikan: sub "mulai <tanggal aktif>"', subDeclaredText.includes('mulai') && subDeclaredText.includes(expectedStart), `teks="${subDeclaredText}"`);
    const spanDeclared = doc.querySelector('#war-ends-sub [data-war-countdown]');
    check('DOM perang dideklarasikan: span "mulai dalam 23 jam … mnt"', /mulai dalam 23 jam \d+ mnt/.test(spanDeclared?.textContent || ''), `teks="${spanDeclared?.textContent || ''}"`);
    check('DOM perang dideklarasikan: span data-war-kind=starts', spanDeclared?.dataset.warKind === 'starts', `kind=${spanDeclared?.dataset.warKind}`);
    dom.window.close(); dom = null;

    // ---- (4) DOM: perang berakhir → TANPA countdown, "pemenang: …" ----
    dom = await bootDom(BASE + '/#/war/' + endedId, jarA);
    doc = dom.window.document;
    const subEnded = await waitFor(doc, '#war-ends-sub', (el) => el.textContent.includes('pemenang'));
    check('DOM perang berakhir: sub "pemenang: Pemberontak Tes"', (subEnded?.textContent || '').includes('pemenang: Pemberontak Tes'), `teks="${subEnded?.textContent || ''}"`);
    check('DOM perang berakhir: TIDAK ada [data-war-countdown]', !doc.querySelector('[data-war-countdown]'), 'span countdown tidak ada');
    dom.window.close(); dom = null;

    // ---- (5) DOM: daftar perang #/war — kartu aktif + dideklarasikan berdetak ----
    dom = await bootDom(BASE + '/#/war', jarA);
    doc = dom.window.document;
    const listSpan = await waitFor(doc, '[data-war-countdown][data-war-kind="ends"]', (el) => /sisa \d+ mnt (\d+ dtk)?/.test(el.textContent));
    check('DOM daftar perang: kartu aktif punya span hitung mundur', !!listSpan, `teks="${listSpan?.textContent || ''}"`);
    const listDeclared = doc.querySelector('[data-war-countdown][data-war-kind="starts"]');
    check('DOM daftar perang: kartu dideklarasikan punya span "mulai dalam …"', /mulai dalam \d+ jam \d+ mnt/.test(listDeclared?.textContent || ''), `teks="${listDeclared?.textContent || ''}"`);
    dom.window.close(); dom = null;

    // ---- (6) DOM: perang habis saat dibuka → muat ulang sekali ----
    dom = await bootDom(BASE + '/#/war/' + expiringId, jarA);
    doc = dom.window.document;
    await waitFor(doc, '#war-ends-sub', (el) => el.textContent.length > 0);
    await sleep(5000);
    const subExpired = doc.querySelector('#war-ends-sub');
    const subExpiredText = subExpired?.textContent || '';
    check('DOM perang kedaluwarsa: sesudah habis → "pemenang: defender" / "segera berakhir"', subExpiredText.includes('pemenang: defender') || subExpiredText.includes('segera berakhir'), `teks="${subExpiredText}"`);
    dom.window.close(); dom = null;
  } catch (e) {
    console.error('[war-countdown-live-dom] ERROR:', e);
    process.exitCode = 1;
  } finally {
    if (dom) dom.window.close();
    stop();
  }
  console.log(`\n[war-countdown-live-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : process.exitCode || 0;
}

main();
