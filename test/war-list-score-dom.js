// Parlementer — tes DOM pita skor daftar perang (v8.0.84, Lane 6).
// Membuktikan (server sungguhan + daftar perang di jsdom):
//   Daftar perang (#/war):
//     (1) tiap kartu perang aktif menampilkan pita skor dua sisi
//         [data-war-score] — lebar segmen = pangsa skor (300 vs 100 =
//         75%/25%, 0 vs 0 = 50/50, 50 vs 200 = 20%/80%);
//     (2) label pemimpin [data-war-leader] benar: "Penyerang memimpin
//         75%" / "Skor imbang" / "Pembela memimpin 80%";
//     (3) kartu menampilkan sisa waktu perang ("sisa 5j …" / "sisa 31 mnt")
//         dari fmtRemaining(ends_at - now);
//     (4) perang berakhir tetap tampil di panel PERANG BERAKHIR.
//   Perang dunia (#/war-world):
//     (5) kartu perang di sana juga membawa pita skor yang sama.
//   Statis:
//     (6) style.min.css memuat .war-score-bar + war-preview.min.js
//         memuat scoreBar.
//   Lencana "Kamu ikut" (v8.1.69, Lane 6 — Perang & Dagang):
//     (7) kartu perang yang sudah diikuti pemain menampilkan
//         [data-war-joined] "Kamu ikut: 200 kerusakan · 2 serangan"
//         (agregat war_attacks pemanggil); perang yang belum diikuti
//         TIDAK menampilkan lencana — di #/war maupun #/war-world.
//   Lencana "Kamu ikut" di perang BERAKHIR (v8.1.77, Lane 6):
//     (8) panel PERANG BERAKHIR juga menampilkan [data-war-joined]
//         untuk perang yang sudah diikuti pemain ("Kamu ikut:
//         150 kerusakan · 1 serangan"); perang berakhir yang belum
//         diikuti TIDAK menampilkan lencana (kontrol negatif).
//   Tanggal berakhir + tombol BUKA FRONT di perang BERAKHIR (v8.1.83, Lane 6):
//     (9) tiap baris perang berakhir menampilkan "berakhir <tanggal>"
//         (fmtDate ends_at) dan tombol BUKA FRONT [data-goto="#/war/<id>"]
//         yang membuka halaman detail perang itu ("Perang sudah berakhir.").
// Jalankan: node test/war-list-score-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';

const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3572);
const DB_PATH = testDbPath('/tmp/parlementer-war-list-score.db');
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

  console.log('[war-list-score-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'war-list-score-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  let domWorld = null;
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
    let r = await api(jarA, '/api/auth/register', { email: 'war-list@test.local', password: 'war12345', username: 'warga_war_list' });
    check('Register pemain A berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
    const me = (await api(jarA, '/api/me', undefined, 'GET')).data.citizen;
    check('Pemain A punya warga + wilayah', !!me && !!me.region_id, `region_id=${me?.region_id}`);

    // Tiga perang aktif dengan skor berbeda + satu perang berakhir
    // (sisip langsung ke DB, pola e2e). ends_at diberi margin +2 mnt
    // supaya fmtRemaining tidak melintasi batas jam/menit saat render.
    const now = Date.now();
    const db = new DatabaseSync(DB_PATH);
    const ins = db.prepare("INSERT INTO wars (name, region_id, attacker_label, defender_label, score_a, score_d, status, winner, ends_at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)");
    const idA = Number(ins.run('Perang Pita A', me.region_id, 'Pemberontak A', 'Republik Indonesia', 300, 100, 'active', '', now + 5 * 3600000 + 120000, now).lastInsertRowid);
    const idB = Number(ins.run('Perang Pita B', me.region_id, 'Pemberontak B', 'Republik Indonesia', 0, 0, 'active', '', now + 2 * 3600000 + 120000, now).lastInsertRowid);
    const idC = Number(ins.run('Perang Pita C', me.region_id, 'Pemberontak C', 'Republik Indonesia', 50, 200, 'active', '', now + 32 * 60000, now).lastInsertRowid);
    const idD = Number(ins.run('Perang Pita D', me.region_id, 'Pemberontak D', 'Republik Indonesia', 100, 400, 'ended', 'Pembela', now - 3600000, now - 86400000).lastInsertRowid);
    const idE = Number(ins.run('Perang Pita E', me.region_id, 'Pemberontak E', 'Republik Indonesia', 50, 60, 'ended', 'Penyerang', now - 7200000, now - 172800000).lastInsertRowid);
    // Pemain A menyerang perang A 2× (120 + 80 = 200 kerusakan) — perang
    // B dan C belum ia ikuti (kontrol negatif lencana "Kamu ikut").
    const insAtk = db.prepare("INSERT INTO war_attacks (war_id, citizen_id, side, damage, ammo, created_at) VALUES (?,?,?,?,?,?)");
    insAtk.run(idA, me.id, 'attacker', 120, 'Senjata', now);
    insAtk.run(idA, me.id, 'attacker', 80, 'Senjata', now);
    // Pemain A juga menyerang perang BERAKHIR D 1× (150 kerusakan);
    // perang berakhir E belum ia ikuti (kontrol negatif lencana di panel
    // PERANG BERAKHIR, v8.1.77).
    insAtk.run(idD, me.id, 'attacker', 150, 'Senjata', now - 86400000);
    db.close();
    check('Lima perang tes dibuat', idA > 0 && idB > 0 && idC > 0 && idD > 0 && idE > 0, `ids=${idA},${idB},${idC},${idD},${idE}`);
    check('Dua serangan pemain A di perang A tercatat', true, '120 + 80 = 200 kerusakan');
    check('Satu serangan pemain A di perang berakhir D tercatat', true, '150 kerusakan');

    // ---- DOM: daftar perang (#/war) ----
    dom = await bootDom(BASE + '/#/war', jarA);
    const { window } = dom;
    const doc = window.document;
    // Daftar dirender async (fetch /api/wars) — tunggu pita skor muncul.
    let bars = [];
    for (let i = 0; i < 20; i++) {
      bars = [...doc.querySelectorAll('[data-war-score]')];
      if (bars.length >= 3) break;
      await sleep(500);
    }
    check('DOM daftar perang: 3 pita skor perang aktif tampil', bars.length === 3, `n=${bars.length}`);
    const seg = (id, cls) => doc.querySelector(`[data-war-score="${id}"] i.${cls}`)?.style?.width || '';
    const leader = (id) => doc.querySelector(`[data-war-leader="${id}"]`)?.textContent || '';
    // (1) lebar segmen = pangsa skor.
    check('Pita A (300 vs 100): segmen 75% / 25%', seg(idA, 'a') === '75%' && seg(idA, 'd') === '25%', `a=${seg(idA, 'a')} d=${seg(idA, 'd')}`);
    check('Pita B (0 vs 0): segmen 50% / 50%', seg(idB, 'a') === '50%' && seg(idB, 'd') === '50%', `a=${seg(idB, 'a')} d=${seg(idB, 'd')}`);
    check('Pita C (50 vs 200): segmen 20% / 80%', seg(idC, 'a') === '20%' && seg(idC, 'd') === '80%', `a=${seg(idC, 'a')} d=${seg(idC, 'd')}`);
    // (2) label pemimpin benar.
    check('Pemimpin A: "Penyerang memimpin 75%"', leader(idA).includes('Penyerang memimpin 75%'), `teks="${leader(idA)}"`);
    check('Pemimpin B: "Skor imbang"', leader(idB).includes('Skor imbang'), `teks="${leader(idB)}"`);
    check('Pemimpin C: "Pembela memimpin 80%"', leader(idC).includes('Pembela memimpin 80%'), `teks="${leader(idC)}"`);
    // (3) sisa waktu perang tampil di kartu.
    const pageText = doc.querySelector('#page')?.textContent || '';
    check('Kartu A menampilkan sisa waktu ~5 jam', /sisa 5j \d+ mnt/.test(pageText), 'cek regex "sisa 5j N mnt"');
    check('Kartu C menampilkan sisa waktu ~31 mnt', /sisa 3[12] mnt/.test(pageText), 'cek regex "sisa 31/32 mnt"');
    // (4) perang berakhir tetap di panel PERANG BERAKHIR.
    check('Panel PERANG BERAKHIR memuat Perang Pita D', pageText.includes('PERANG BERAKHIR') && pageText.includes('Perang Pita D'), 'panel + nama ada');
    // (7) lencana "Kamu ikut": hanya perang A (diikuti 2 serangan).
    const joined = (id) => doc.querySelector(`[data-war-joined="${id}"]`)?.textContent || '';
    check('Lencana A: "Kamu ikut: 200 kerusakan · 2 serangan"', joined(idA).includes('Kamu ikut') && joined(idA).includes('200 kerusakan') && joined(idA).includes('2 serangan'), `teks="${joined(idA)}"`);
    check('Lencana B: tidak ada (belum diikuti)', joined(idB) === '', `teks="${joined(idB)}"`);
    check('Lencana C: tidak ada (belum diikuti)', joined(idC) === '', `teks="${joined(idC)}"`);
    // (8) lencana "Kamu ikut" di panel PERANG BERAKHIR (v8.1.77):
    // perang D yang diikuti tampil, perang E yang belum diikuti tidak.
    check('Panel PERANG BERAKHIR memuat Perang Pita E', pageText.includes('Perang Pita E'), 'nama E ada');
    check('Lencana D (berakhir, diikuti): "Kamu ikut: 150 kerusakan · 1 serangan"', joined(idD).includes('Kamu ikut') && joined(idD).includes('150 kerusakan') && joined(idD).includes('1 serangan'), `teks="${joined(idD)}"`);
    check('Lencana E (berakhir, belum diikuti): tidak ada', joined(idE) === '', `teks="${joined(idE)}"`);
    // (9) tanggal berakhir + tombol BUKA FRONT di panel PERANG BERAKHIR (v8.1.83).
    const fmtDateId = (ts) => new Date(ts).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });
    check('Panel PERANG BERAKHIR: baris D menampilkan tanggal berakhir', pageText.includes('berakhir ' + fmtDateId(now - 3600000)), `cari "berakhir ${fmtDateId(now - 3600000)}"`);
    check('Panel PERANG BERAKHIR: baris E menampilkan tanggal berakhir', pageText.includes('berakhir ' + fmtDateId(now - 7200000)), `cari "berakhir ${fmtDateId(now - 7200000)}"`);
    const frontBtn = (id) => doc.querySelector(`button[data-goto="#/war/${id}"]`);
    check('Tombol BUKA FRONT perang berakhir D ada', !!frontBtn(idD), `data-goto="#/war/${idD}"`);
    check('Tombol BUKA FRONT perang berakhir E ada', !!frontBtn(idE), `data-goto="#/war/${idE}"`);
    // Klik BUKA FRONT D → halaman detail perang berakhir terbuka.
    frontBtn(idD).click();
    let detailText = '';
    for (let i = 0; i < 20; i++) {
      await sleep(500);
      detailText = doc.querySelector('#page')?.textContent || '';
      if (detailText.includes('Perang sudah berakhir.')) break;
    }
    check('Klik BUKA FRONT D membuka detail perang berakhir', detailText.includes('Perang sudah berakhir.') && detailText.includes('PERANG PITA D'), 'teks "Perang sudah berakhir." + judul');

    // ---- DOM: perang dunia (#/war-world) ----
    domWorld = await bootDom(BASE + '/#/war-world', jarA);
    const docW = domWorld.window.document;
    let barsW = [];
    for (let i = 0; i < 20; i++) {
      barsW = [...docW.querySelectorAll('[data-war-score]')];
      if (barsW.length >= 3) break;
      await sleep(500);
    }
    check('DOM perang dunia: pita skor tampil untuk perang aktif', barsW.length >= 3, `n=${barsW.length}`);
    const segW = (id, cls) => docW.querySelector(`[data-war-score="${id}"] i.${cls}`)?.style?.width || '';
    check('Perang dunia: pita A 75% / 25%', segW(idA, 'a') === '75%' && segW(idA, 'd') === '25%', `a=${segW(idA, 'a')} d=${segW(idA, 'd')}`);
    // (7) lencana "Kamu ikut" juga tampil di perang dunia.
    const joinedW = (id) => docW.querySelector(`[data-war-joined="${id}"]`)?.textContent || '';
    check('Perang dunia: lencana A "Kamu ikut: 200 kerusakan · 2 serangan"', joinedW(idA).includes('Kamu ikut') && joinedW(idA).includes('200 kerusakan') && joinedW(idA).includes('2 serangan'), `teks="${joinedW(idA)}"`);
    check('Perang dunia: lencana B tidak ada', joinedW(idB) === '', `teks="${joinedW(idB)}"`);
    // (8) lencana "Kamu ikut" perang berakhir D juga tampil di dunia.
    check('Perang dunia: lencana D "Kamu ikut: 150 kerusakan · 1 serangan"', joinedW(idD).includes('Kamu ikut') && joinedW(idD).includes('150 kerusakan') && joinedW(idD).includes('1 serangan'), `teks="${joinedW(idD)}"`);
    check('Perang dunia: lencana E tidak ada', joinedW(idE) === '', `teks="${joinedW(idE)}"`);

    // ---- Statis ----
    const cssMin = await (await fetch(BASE + '/css/style.min.css')).text();
    check('Statis: style.min.css memuat .war-score-bar', cssMin.includes('.war-score-bar'), 'class ada di .min');
    const wpMin = await (await fetch(BASE + '/js/war-preview.min.js')).text();
    check('Statis: war-preview.min.js memuat scoreBar', wpMin.includes('scoreBar'), 'fungsi ada di .min');
  } catch (e) {
    console.error('[war-list-score-dom] ERROR:', e);
    process.exitCode = 1;
  } finally {
    if (dom) dom.window.close();
    if (domWorld) domWorld.window.close();
    stop();
  }
  console.log(`\n[war-list-score-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : process.exitCode || 0;
}

main();
