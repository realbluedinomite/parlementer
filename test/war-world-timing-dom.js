// Parlementer — tes DOM status waktu Perang Dunia (v8.1.89, Lane 6).
// Membuktikan (server sungguhan + Perang Dunia di jsdom): kartu #/war-world
// selama ini HANYA menampilkan skor — pemain harus membuka tiap front
// untuk tahu perang masih bisa diikuti atau sudah berakhir. Sesudah poles,
// kartu dunia menampilkan status waktu yang sama seperti daftar perang
// tanah air (#/war):
//   (1) perang AKTIF: "berakhir <tanggal>" + span [data-war-countdown]
//       kind="ends" berisi "sisa 5j …" (fmtRemaining);
//   (2) perang AKTIF < 1 jam: hitung mundur BERDETAK tiap detik — teks
//       "sisa 30 mnt S dtk" berubah sesudah ~2 detik (interval 1 detik
//       yang sama dengan daftar perang, v8.1.44);
//   (3) perang DIDELARASIKAN: "aktif <tanggal>" + span kind="starts"
//       berisi "mulai dalam …" + emoji ⏳ di judul kartu (sebelumnya 🏳️);
//   (4) perang BERAKHIR: "berakhir <tanggal>" + "pemenang: <nama>" dan
//       TANPA span [data-war-countdown] (hanya perang aktif + deklarasi
//       yang berdetak);
//   (5) emoji judul: aktif 🔥, dideklarasikan ⏳, berakhir 🏳️;
//   (6) regresi: daftar perang tanah air (#/war) tetap menampilkan
//       hitung mundur aktif yang sama.
//   Statis:
//   (7) app.min.js memuat data-war-countdown untuk kartu dunia.
// Jalankan: node test/war-world-timing-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';

const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3579);
const DB_PATH = testDbPath('/tmp/parlementer-war-world-timing.db');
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

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[war-world-timing-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'war-world-timing-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  let domWar = null;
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
    let r = await api(jarA, '/api/auth/register', { email: 'war-world@test.local', password: 'war12345', username: 'warga_war_world' });
    check('Register pemain A berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
    const me = (await api(jarA, '/api/me', undefined, 'GET')).data.citizen;
    check('Pemain A punya warga + wilayah', !!me && !!me.region_id, `region_id=${me?.region_id}`);

    // Empat perang tes (sisip langsung ke DB, pola e2e): aktif 5 jam,
    // aktif 31 menit (untuk detak detik), dideklarasikan (mulai +24 jam),
    // berakhir 1 jam lalu. Margin +2 mnt supaya fmtRemaining tidak
    // melintasi batas jam/menit saat render.
    const now = Date.now();
    const db = new DatabaseSync(DB_PATH);
    const ins = db.prepare("INSERT INTO wars (name, region_id, attacker_label, defender_label, score_a, score_d, status, winner, ends_at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)");
    const idA = Number(ins.run('Perang Dunia A', me.region_id, 'Pemberontak A', 'Republik Indonesia', 300, 100, 'active', '', now + 5 * 3600000 + 120000, now).lastInsertRowid);
    const idB = Number(ins.run('Perang Dunia B', me.region_id, 'Pemberontak B', 'Republik Indonesia', 10, 20, 'active', '', now + 31 * 60000, now).lastInsertRowid);
    const idC = Number(ins.run('Perang Dunia C', me.region_id, 'Pemberontak C', 'Republik Indonesia', 0, 0, 'declared', '', now + 24 * 3600000 + 24 * 3600000, now).lastInsertRowid);
    const idD = Number(ins.run('Perang Dunia D', me.region_id, 'Pemberontak D', 'Republik Indonesia', 100, 400, 'ended', 'Pembela', now - 3600000, now - 86400000).lastInsertRowid);
    db.close();
    check('Empat perang tes dibuat', idA > 0 && idB > 0 && idC > 0 && idD > 0, `ids=${idA},${idB},${idC},${idD}`);

    const fmtDateId = (ts) => new Date(ts).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });
    const startsAtC = now + 24 * 3600000;

    // ---- DOM: perang dunia (#/war-world) ----
    dom = await bootDom(BASE + '/#/war-world', jarA);
    const { window } = dom;
    const doc = window.document;
    // Kartu dirender async (fetch /api/wars) — tunggu countdown muncul.
    let spans = [];
    for (let i = 0; i < 20; i++) {
      spans = [...doc.querySelectorAll('[data-war-countdown]')];
      if (spans.length >= 3) break;
      await sleep(500);
    }
    check('DOM perang dunia: 3 span hitung mundur tampil (2 aktif + 1 deklarasi)', spans.length === 3, `n=${spans.length}`);
    const pageText = doc.querySelector('#page')?.textContent || '';
    const cardText = (name) => {
      const h = [...doc.querySelectorAll('#page .card h4')].find((el) => el.textContent.includes(name));
      return h?.closest('.card')?.textContent || '';
    };
    const spanEnds = (endsAt) => doc.querySelector(`[data-war-countdown][data-ends-at="${endsAt}"]`);
    const spanStarts = (startsAt) => doc.querySelector(`[data-war-countdown][data-starts-at="${startsAt}"]`);

    // (1) perang aktif A: tanggal berakhir + "sisa 5j …".
    check('Kartu A menampilkan "berakhir <tanggal>"', cardText('Perang Dunia A').includes('berakhir ' + fmtDateId(now + 5 * 3600000 + 120000)), `cari "berakhir ${fmtDateId(now + 5 * 3600000 + 120000)}"`);
    const spanA = spanEnds(now + 5 * 3600000 + 120000);
    check('Kartu A: span countdown kind=ends berisi "sisa 5j N mnt"', !!spanA && spanA.dataset.warKind === 'ends' && /sisa 5j \d+ mnt/.test(spanA.textContent), `teks="${spanA?.textContent || ''}"`);
    // (2) perang aktif B (< 1 jam): detik berdetak.
    const spanB = spanEnds(now + 31 * 60000);
    check('Kartu B: span countdown kind=ends berisi "sisa 30/31 mnt S dtk"', !!spanB && /sisa 3[01] mnt \d+ dtk/.test(spanB.textContent), `teks="${spanB?.textContent || ''}"`);
    const before = spanB?.textContent || '';
    await sleep(2300);
    const after = spanB?.textContent || '';
    check('Kartu B: hitung mundur BERDETAK (teks berubah sesudah ~2 dtk)', before !== after, `sebelum="${before}" sesudah="${after}"`);
    // (3) perang dideklarasikan C: tanggal aktif + "mulai dalam …".
    check('Kartu C menampilkan "aktif <tanggal>"', cardText('Perang Dunia C').includes('aktif ' + fmtDateId(startsAtC)), `cari "aktif ${fmtDateId(startsAtC)}"`);
    const spanC = spanStarts(startsAtC);
    check('Kartu C: span countdown kind=starts berisi "mulai dalam …"', !!spanC && spanC.dataset.warKind === 'starts' && /mulai dalam /.test(spanC.textContent), `teks="${spanC?.textContent || ''}"`);
    // (4) perang berakhir D: tanggal berakhir + pemenang, tanpa countdown.
    check('Kartu D menampilkan "berakhir <tanggal>"', cardText('Perang Dunia D').includes('berakhir ' + fmtDateId(now - 3600000)), `cari "berakhir ${fmtDateId(now - 3600000)}"`);
    check('Kartu D menampilkan "pemenang: Pembela"', cardText('Perang Dunia D').includes('pemenang: Pembela'), 'teks pemenang ada');
    check('Kartu D: TANPA span hitung mundur', !doc.querySelector(`[data-war-countdown][data-ends-at="${now - 3600000}"]`), 'tidak ada span ends_at D');
    // (5) emoji judul per status.
    const title = (name) => [...doc.querySelectorAll('#page .card h4')].find((el) => el.textContent.includes(name))?.textContent || '';
    check('Judul A beremoji 🔥 (aktif)', title('Perang Dunia A').startsWith('🔥'), `teks="${title('Perang Dunia A')}"`);
    check('Judul C beremoji ⏳ (dideklarasikan)', title('Perang Dunia C').startsWith('⏳'), `teks="${title('Perang Dunia C')}"`);
    check('Judul D beremoji 🏳️ (berakhir)', title('Perang Dunia D').startsWith('🏳️'), `teks="${title('Perang Dunia D')}"`);

    // (6) regresi: daftar perang tanah air tetap menampilkan hitung mundur.
    domWar = await bootDom(BASE + '/#/war', jarA);
    const docW = domWar.window.document;
    let spansW = [];
    for (let i = 0; i < 20; i++) {
      spansW = [...docW.querySelectorAll('[data-war-countdown]')];
      if (spansW.length >= 3) break;
      await sleep(500);
    }
    const pageTextW = docW.querySelector('#page')?.textContent || '';
    check('Regresi #/war: hitung mundur aktif tetap tampil', spansW.length >= 3 && /sisa 5j \d+ mnt/.test(pageTextW), `n=${spansW.length}`);

    // (7) statis: app.min.js memuat data-war-countdown untuk kartu dunia.
    const appMin = await (await fetch(BASE + '/js/app.min.js')).text();
    check('Statis: app.min.js memuat data-war-countdown', appMin.includes('data-war-countdown'), 'atribut ada di .min');
    check('Statis: app.min.js memuat teks "pemenang:" kartu dunia', appMin.includes('pemenang:'), 'teks pemenang ada di .min');
  } catch (e) {
    console.error('[war-world-timing-dom] ERROR:', e);
    process.exitCode = 1;
  } finally {
    if (dom) dom.window.close();
    if (domWar) domWar.window.close();
    stop();
  }
  console.log(`\n[war-world-timing-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : process.exitCode || 0;
}

main();
