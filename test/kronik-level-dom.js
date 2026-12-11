// Parlementer — tes DOM kartu Kronik dashboard: babak aktif terbuka + misi Level 5/10 (DP #29, v8.1.39, jsdom + server sungguhan).
// Membuktikan:
//   (1) /api/world melaporkan versi 8.1.98;
//   (2) Warga baru (Lv 1, Babak I aktif): kartu KRONIKMU membuka Babak I
//       (bukan babak lain), Babak III TERTUTUP tapi baris tugas "Capai Level 5"
//       ADA di dalamnya, dan baris petunjuk #kronik-level-hint menyebut
//       "Capai Level 5" ada di Babak III + "Lv 1/5" (tanpa tombol Pencapaian);
//   (3) Sesudah tugas Babak I+II ditandai selesai via DB: kartu membuka
//       Babak III secara default (aria-expanded=true, body tidak hidden),
//       baris "Capai Level 5" TERLIHAT, dan TUGASMU menampilkan tugas Babak III
//       ("Dirikan perusahaan") — bukan lagi tugas Babak I;
//   (4) Level warga 7 (via DB): petunjuk berubah menyebut "Capai Level 10"
//       bukan tugas Kronik, itu Pencapaian (+25 emas), "Lv 7/10", + tombol
//       "Lihat Pencapaian" (data-goto="#/achievements");
//   (5) Level warga 12: petunjuk "Level 10 tercapai";
//   (6) Panduan harian-06 (guide-data.js) memuat klarifikasi Level 5/Level 10;
//   (7) Bahasa Inggris: petunjuk berbahasa Inggris ("Reach Level 5").
// Murni tampilan — suite ini tidak mengubah aturan/tugas/hadiah Kronik.
// Jalankan: node test/kronik-level-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3585);
const DB_PATH = testDbPath('/tmp/parlementer-kronik-level-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.1.98';
// Kunci tugas Babak I + II — untuk menandai selesai via DB.
const BABAK_1_2_KEYS = ['claim', 'job', 'shift', 'train', 'eat', 'map', 'market', 'country',
  'explore', 'buy', 'sell', 'chat5'];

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

async function bootDom(url, jarFetchFn, presets = {}) {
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
      if (presets.lang) {
        try { window.localStorage.setItem('parlementer_lang', presets.lang); } catch {}
      }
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

// Babak ke-n di kartu: tombol kepala + bodi tugasnya.
function chapterParts(doc, chapter) {
  const head = doc.querySelector(`#kronik-card [data-chapter="${chapter}"]`);
  const body = head ? head.nextElementSibling : null;
  return { head, body };
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[kronik-level-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'kronik-level-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let domFresh = null;
  let domBabak3 = null;
  let domLv7 = null;
  let domLv12 = null;
  let domEn = null;

  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[kronik-level-dom] server tidak menyala'); process.exitCode = 1; return; }

    // (1) Versi dulu (tanpa login).
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.1.98', world.version === EXPECTED_VERSION, `version=${world.version}`);

    const jar = makeJar(BASE);
    const r = await api(jar, '/api/auth/register', { email: 'domKroLv@test.local', password: 'rahasia123', username: 'warga_kro_lv' });
    check('Daftar warga_kro_lv (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    const me = await (await jar('/api/me')).json();
    const citizenId = me.citizen.id;
    check('warga_kro_lv punya citizen id + Lv 1', !!citizenId && me.citizen.level === 1, `citizen=${citizenId} level=${me.citizen.level}`);
    const ch0 = await (await jar('/api/chronicle')).json();
    const ch3 = (ch0.chapters || []).find((c) => c.chapter === 3);
    check('GET /api/chronicle (baru): Babak 3 berisi tugas "Capai Level 5" (belum selesai)',
      !!ch3 && ch3.tasks.some((t) => t.label === 'Capai Level 5' && !t.done),
      JSON.stringify((ch3?.tasks || []).map((t) => t.label)));

    // (2) Warga baru: Babak I terbuka, Babak III tertutup, petunjuk Level 5.
    domFresh = await bootDom(BASE + '/#/dashboard', jar);
    const docFresh = domFresh.window.document;
    const hintFresh = await waitFor(() => docFresh.querySelector('#kronik-level-hint'));
    check('Dashboard: baris petunjuk level #kronik-level-hint ada', !!hintFresh, hintFresh?.textContent?.slice(0, 80) || '');
    const hintTxt = hintFresh?.textContent || '';
    check('Petunjuk Lv 1: "Capai Level 5" ada di Babak III + "Lv 1/5"',
      hintTxt.includes('Capai Level 5') && hintTxt.includes('Babak III') && hintTxt.includes('Lv 1/5'), hintTxt.slice(0, 120));
    check('Petunjuk Lv 1: TIDAK ada tombol "Lihat Pencapaian" (Level 10 belum relevan)',
      !docFresh.querySelector('#kronik-level-hint [data-goto="#/achievements"]'));
    const b1 = chapterParts(docFresh, 1);
    const b3 = chapterParts(docFresh, 3);
    check('Kartu: Babak I TERBUKA (babak aktif)',
      !!b1.head && b1.head.getAttribute('aria-expanded') === 'true' && b1.body && !b1.body.hidden);
    check('Kartu: Babak III TERTUTUP (belum aktif)',
      !!b3.head && b3.head.getAttribute('aria-expanded') === 'false' && b3.body && b3.body.hidden === true);
    check('Kartu: baris tugas "Capai Level 5" ADA di dalam Babak III',
      !!b3.body && (b3.body.textContent || '').includes('Capai Level 5'));
    const tugasmu = docFresh.querySelector('#kronik-card .task-big')?.textContent || '';
    check('TUGASMU warga baru: tugas Babak I ("Ambil pasokan harian")',
      tugasmu.includes('Ambil pasokan harian'), tugasmu);

    // (3) Tandai Babak I+II selesai via DB -> Babak III terbuka default.
    const db = new DatabaseSync(DB_PATH);
    db.exec('PRAGMA busy_timeout = 30000;');
    for (const k of BABAK_1_2_KEYS) {
      db.prepare('INSERT OR IGNORE INTO chronicle_done (citizen_id, ckey, done_at) VALUES (?,?,?)').run(citizenId, k, Date.now());
    }
    db.close();
    const ch1 = await (await jar('/api/chronicle')).json();
    check('GET /api/chronicle: Babak 1+2 penuh, Babak 3 aktif (0/4)',
      (ch1.chapters || []).find((c) => c.chapter === 1)?.done === 8
      && (ch1.chapters || []).find((c) => c.chapter === 2)?.done === 4
      && (ch1.chapters || []).find((c) => c.chapter === 3)?.done === 0,
      JSON.stringify((ch1.chapters || []).map((c) => `${c.chapter}:${c.done}/${c.total}`)));
    domBabak3 = await bootDom(BASE + '/#/dashboard', jar);
    const docB3 = domBabak3.window.document;
    await waitFor(() => docB3.querySelector('#kronik-level-hint'));
    const b3b = chapterParts(docB3, 3);
    const b1b = chapterParts(docB3, 1);
    check('Kartu Babak III aktif: Babak III TERBUKA (aria-expanded=true, body tampil)',
      !!b3b.head && b3b.head.getAttribute('aria-expanded') === 'true' && b3b.body && !b3b.body.hidden);
    check('Kartu Babak III aktif: Babak I kini TERTUTUP',
      !!b1b.head && b1b.head.getAttribute('aria-expanded') === 'false' && b1b.body && b1b.body.hidden === true);
    check('Kartu Babak III aktif: baris "Capai Level 5" TERLIHAT (body tidak hidden)',
      !!b3b.body && !b3b.body.hidden && (b3b.body.textContent || '').includes('Capai Level 5'));
    const tugasmu3 = docB3.querySelector('#kronik-card .task-big')?.textContent || '';
    check('TUGASMU Babak III: "Dirikan perusahaan" (bukan tugas Babak I)',
      tugasmu3.includes('Dirikan perusahaan'), tugasmu3);

    // (4) Level 7 via DB -> petunjuk Level 10 + tombol Pencapaian.
    const db2 = new DatabaseSync(DB_PATH);
    db2.exec('PRAGMA busy_timeout = 30000;');
    db2.prepare('UPDATE citizens SET level = 7 WHERE id = ?').run(citizenId);
    db2.close();
    domLv7 = await bootDom(BASE + '/#/dashboard', jar);
    const docLv7 = domLv7.window.document;
    const hint7 = await waitFor(() => docLv7.querySelector('#kronik-level-hint'));
    const hint7Txt = hint7?.textContent || '';
    check('Petunjuk Lv 7: "Capai Level 10" bukan tugas Kronik, itu Pencapaian (+25 emas), "Lv 7/10"',
      hint7Txt.includes('Capai Level 10') && hint7Txt.includes('Pencapaian') && hint7Txt.includes('25 emas') && hint7Txt.includes('Lv 7/10'),
      hint7Txt.slice(0, 140));
    const btnAch = docLv7.querySelector('#kronik-level-hint [data-goto="#/achievements"]');
    check('Petunjuk Lv 7: tombol "Lihat Pencapaian" ke #/achievements ada',
      !!btnAch && (btnAch.textContent || '').includes('Lihat Pencapaian'));

    // (5) Level 12 via DB -> petunjuk "Level 10 tercapai".
    const db3 = new DatabaseSync(DB_PATH);
    db3.exec('PRAGMA busy_timeout = 30000;');
    db3.prepare('UPDATE citizens SET level = 12 WHERE id = ?').run(citizenId);
    db3.close();
    domLv12 = await bootDom(BASE + '/#/dashboard', jar);
    const docLv12 = domLv12.window.document;
    const hint12 = await waitFor(() => docLv12.querySelector('#kronik-level-hint'));
    check('Petunjuk Lv 12: "Level 10 tercapai"',
      (hint12?.textContent || '').includes('Level 10 tercapai'), hint12?.textContent?.slice(0, 100) || '');

    // (6) Panduan harian-06 memuat klarifikasi Level 5/Level 10.
    const guideText = await (await fetch(BASE + '/js/guide-data.js')).text();
    check('Panduan harian-06: klarifikasi "Capai Level 5 ada di Babak 3" + "Capai Level 10 bukan tugas Kronik"',
      guideText.includes('"Capai Level 5" ada di Babak 3') && guideText.includes('"Capai Level 10" bukan tugas Kronik'),
      guideText.includes('harian-06') ? 'harian-06 ada' : 'harian-06 TIDAK ada');

    // (7) Bahasa Inggris: petunjuk berbahasa Inggris.
    const jarEn = makeJar(BASE);
    const rEn = await api(jarEn, '/api/auth/register', { email: 'domKroEn@test.local', password: 'rahasia123', username: 'warga_kro_en' });
    check('Daftar warga_kro_en (API, untuk cek EN)', rEn.status === 200 && rEn.data.ok, `status=${rEn.status}`);
    domEn = await bootDom(BASE + '/#/dashboard', jarEn, { lang: 'en' });
    const docEn = domEn.window.document;
    const hintEn = await waitFor(() => docEn.querySelector('#kronik-level-hint'));
    check('EN: petunjuk "Reach Level 5" + "Chapter III"',
      (hintEn?.textContent || '').includes('Reach Level 5') && (hintEn?.textContent || '').includes('Chapter III'),
      hintEn?.textContent?.slice(0, 120) || '');
  } finally {
    try { domFresh?.window.close(); } catch {}
    try { domBabak3?.window.close(); } catch {}
    try { domLv7?.window.close(); } catch {}
    try { domLv12?.window.close(); } catch {}
    try { domEn?.window.close(); } catch {}
    stop();
  }

  console.log(`\n[kronik-level-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : 0;
}

main().catch((e) => { console.error('[kronik-level-dom] ERROR:', e); process.exitCode = 1; });
