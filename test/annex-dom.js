// Parlementer — tes aneksasi wilayah jajahan (v8.1.50, parent — persetujuan
// bos 9 Des 2026). Membuktikan (server sungguhan + jsdom):
//   (1) Info aneksasi di GET /api/regions/:id: presiden penjajah bisa
//       menganeksasi (canAnnex), presiden negara asal + warga biasa tidak.
//   (2) Halaman wilayah menampilkan tombol ANEKSASI hanya untuk presiden
//       penjajah.
//   (3) Penjaga: bukan presiden penjajah (403), dijajah < 72 jam (400),
//       perang aktif (400), kas negara < 500 emas (400).
//   (4) Aneksasi berhasil: country_id pindah ke penjajah, pendudukan
//       dibersihkan, kas negara −500 + jejak treasury_tx 'aneksasi',
//       penunjukan kursi parlemen warga yang pindah di negara asal hangus,
//       KTP diperbarui, warga wilayah otomatis jadi warga negara penjajah,
//       notifikasi terkirim. Negara asal yang masih punya wilayah TIDAK bubar.
//   (5) Aneksasi wilayah TERAKHIR negara asal → negara asal BUBAR (baris
//       country hilang, aliansi dibersihkan), dissolved=true.
//   (6) Panduan perang-06 menjelaskan aneksasi.
// Jalankan: node test/annex-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';

const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3587);
const DB_PATH = testDbPath('/tmp/parlementer-annex-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.1.98';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

function makeJar(extraHeaders = {}) {
  let cookie = '';
  return async (url, opts = {}) => {
    const full = typeof url === 'string' && url.startsWith('/') ? BASE + url : url;
    const res = await fetch(full, {
      ...opts,
      headers: { ...extraHeaders, ...(opts.headers || {}), ...(cookie ? { Cookie: cookie } : {}) },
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

  console.log('[annex-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'annex-dom-test-secret' },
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

    // Tiga pemain, IP berbeda supaya anti-ganda tidak memblokir.
    const jarA = makeJar({ 'X-Forwarded-For': '203.0.113.81' });
    const jarB = makeJar({ 'X-Forwarded-For': '203.0.113.82' });
    const jarC = makeJar({ 'X-Forwarded-For': '203.0.113.83' });
    let r = await api(jarA, '/api/auth/register', { email: 'annex-a@test.local', password: 'annex12345', username: 'warga_annex_a' });
    check('Register pemain A berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarB, '/api/auth/register', { email: 'annex-b@test.local', password: 'annex12345', username: 'warga_annex_b' });
    check('Register pemain B berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarC, '/api/auth/register', { email: 'annex-c@test.local', password: 'annex12345', username: 'warga_annex_c' });
    check('Register pemain C berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
    const meA = (await api(jarA, '/api/me', undefined, 'GET')).data.citizen;
    const meB = (await api(jarB, '/api/me', undefined, 'GET')).data.citizen;
    const meC = (await api(jarC, '/api/me', undefined, 'GET')).data.citizen;
    check('Pemain A + B + C punya warga', !!meA?.id && !!meB?.id && !!meC?.id, `A=${meA?.id} B=${meB?.id} C=${meC?.id}`);

    const db = new DatabaseSync(DB_PATH);
    db.exec('PRAGMA busy_timeout = 30000;');
    // Tiga wilayah tersepi: capA + capA2 milik negara A, capB milik B.
    const free = db.prepare(`SELECT r.id, r.name FROM regions r LEFT JOIN citizens c ON c.home_region_id = r.id WHERE r.id NOT IN (SELECT region_id FROM wars WHERE status IN ('active','declared')) GROUP BY r.id ORDER BY COUNT(c.id) ASC, r.id ASC LIMIT 3`).all();
    check('Tiga wilayah bebas ditemukan', free.length === 3, free.map((x) => x.name).join(', '));
    const [capA, capA2, capB] = free;
    db.prepare('UPDATE regions SET country_id = NULL, occupied_by = NULL, occupied_from = NULL WHERE id IN (?,?,?)').run(capA.id, capA2.id, capB.id);
    for (const [u, reg] of [[meA, capA], [meB, capB], [meC, capA]]) {
      db.prepare('UPDATE citizens SET region_id = ?, home_region_id = ?, level = 10, gold = 500, created_at = ? WHERE id = ?').run(reg.id, reg.id, Date.now() - 4 * 86400000, u.id);
    }
    // Dirikan dua negara; presiden disetel eksplisit via DB (pola tes perang).
    r = await api(jarA, '/api/countries', { ideology: 'Konservatisme', system: 'presidensial' });
    check('A mendirikan negara A', r.status === 200 && !!r.data.countryId, `status=${r.status} ${r.data.error || ''}`);
    const countryA = r.data.countryId;
    r = await api(jarB, '/api/countries', { ideology: 'Konservatisme', system: 'presidensial' });
    check('B mendirikan negara B', r.status === 200 && !!r.data.countryId, `status=${r.status} ${r.data.error || ''}`);
    const countryB = r.data.countryId;
    db.prepare('UPDATE country SET president_id = ? WHERE id = ?').run(meA.id, countryA);
    db.prepare('UPDATE country SET president_id = ? WHERE id = ?').run(meB.id, countryB);
    // Negara A punya 2 wilayah; kas negara B 1000 emas.
    db.prepare('UPDATE regions SET country_id = ? WHERE id = ?').run(countryA, capA2.id);
    db.prepare('UPDATE country SET treasury = 1000 WHERE id = ?').run(countryB);
    // capA dijajah B sejak 4 hari lalu (perang yang sudah berakhir).
    db.prepare('UPDATE regions SET occupied_by = ?, occupied_from = ? WHERE id = ?').run(countryB, countryA, capA.id);
    const warIns = db.prepare("INSERT INTO wars (name, region_id, attacker_label, defender_label, kind, attacker_country_id, defender_country_id, score_a, score_d, status, winner, ends_at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(`Perang ${capA.name}`, capA.id, 'Negeri B', 'Negeri A', 'country_war', countryB, countryA, 10, 5, 'ended', 'attacker', Date.now() - 4 * 86400000, Date.now() - 4 * 86400000);
    const warId = Number(warIns.lastInsertRowid);
    // C: penunjukan kursi parlemen di negara A + KTP negara A.
    const partyIns = db.prepare("INSERT INTO parties (name, tag, ideology, leader_id, region_id, type, created_at) VALUES (?,?,?,?,?,?,?)")
      .run('Partai Aneksasi', 'PA', 'Konservatif', meA.id, capA.id, 'open', Date.now());
    const partyId = Number(partyIns.lastInsertRowid);
    db.prepare('INSERT INTO party_mp_assignments (party_id, country_id, citizen_id, assigned_by, assigned_at) VALUES (?,?,?,?,?)').run(partyId, countryA, meC.id, meA.id, Date.now());
    db.prepare('INSERT INTO ktp (citizen_id, country_id, home_region_id, issued_at) VALUES (?,?,?,?)').run(meC.id, countryA, capA.id, Date.now());

    // ---- (1) Info aneksasi ----
    r = await api(jarB, `/api/regions/${capA.id}`, undefined, 'GET');
    check('Info aneksasi: presiden penjajah bisa menganeksasi', r.data.annex?.canAnnex === true && r.data.annex?.eligible === true, JSON.stringify(r.data.annex));
    check('Info aneksasi: biaya 500 + kas 1000', r.data.annex?.cost === 500 && r.data.annex?.treasury === 1000, `cost=${r.data.annex?.cost} treasury=${r.data.annex?.treasury}`);
    check('Info aneksasi: hoursLeft 0 sesudah 4 hari dijajah', r.data.annex?.hoursLeft === 0, `hoursLeft=${r.data.annex?.hoursLeft}`);
    r = await api(jarA, `/api/regions/${capA.id}`, undefined, 'GET');
    check('Info aneksasi: presiden negara asal TIDAK bisa menganeksasi', r.data.annex?.canAnnex === false);
    r = await api(jarC, `/api/regions/${capA.id}`, undefined, 'GET');
    check('Info aneksasi: warga biasa TIDAK bisa menganeksasi', r.data.annex?.canAnnex === false);

    // ---- (2) Tombol di halaman wilayah ----
    dom = await bootDom(BASE + `/#/regions/${capA.id}`, jarB);
    check('Halaman wilayah (presiden penjajah): tombol ANEKSASI tampil', !!dom.window.document.querySelector('#btn-annex'), dom.window.document.body.textContent.includes('ANEKSASI') ? 'teks ANEKSASI ada' : 'teks ANEKSASI tidak ada');
    dom.window.close(); dom = null;
    dom = await bootDom(BASE + `/#/regions/${capA.id}`, jarA);
    check('Halaman wilayah (presiden negara asal): tombol ANEKSASI TIDAK tampil', !dom.window.document.querySelector('#btn-annex'));
    dom.window.close(); dom = null;

    // ---- (3) Penjaga ----
    r = await api(jarA, '/api/regions/annex', { region_id: capA.id });
    check('Aneksasi oleh presiden negara asal ditolak 403', r.status === 403, `status=${r.status} ${r.data.error || ''}`);
    r = await api(jarC, '/api/regions/annex', { region_id: capA.id });
    check('Aneksasi oleh warga biasa ditolak 403', r.status === 403, `status=${r.status}`);
    db.prepare('UPDATE wars SET ends_at = ? WHERE id = ?').run(Date.now() - 1 * 86400000, warId);
    r = await api(jarB, '/api/regions/annex', { region_id: capA.id });
    check('Aneksasi < 72 jam ditolak 400', r.status === 400 && /jam lagi/.test(r.data.error || ''), `status=${r.status} ${r.data.error || ''}`);
    db.prepare('UPDATE wars SET ends_at = ? WHERE id = ?').run(Date.now() - 4 * 86400000, warId);
    const activeIns = db.prepare("INSERT INTO wars (name, region_id, attacker_label, defender_label, kind, attacker_country_id, defender_country_id, score_a, score_d, status, winner, ends_at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(`Perang Aktif ${capA.name}`, capA.id, 'Negeri B', 'Negeri A', 'country_war', countryB, countryA, 0, 0, 'active', '', Date.now() + 86400000, Date.now());
    r = await api(jarB, '/api/regions/annex', { region_id: capA.id });
    check('Aneksasi saat perang aktif ditolak 400', r.status === 400, `status=${r.status} ${r.data.error || ''}`);
    db.prepare('DELETE FROM wars WHERE id = ?').run(Number(activeIns.lastInsertRowid));
    db.prepare('UPDATE country SET treasury = 100 WHERE id = ?').run(countryB);
    r = await api(jarB, '/api/regions/annex', { region_id: capA.id });
    check('Aneksasi saat kas negara < 500 ditolak 400', r.status === 400 && /Kas negara/.test(r.data.error || ''), `status=${r.status} ${r.data.error || ''}`);
    db.prepare('UPDATE country SET treasury = 1000 WHERE id = ?').run(countryB);

    // ---- (4) Aneksasi wilayah bukan-terakhir ----
    r = await api(jarB, '/api/regions/annex', { region_id: capA.id });
    check('Aneksasi capA berhasil, negara asal TIDAK bubar', r.status === 200 && r.data.ok && r.data.dissolved === false, `status=${r.status} ${JSON.stringify(r.data)}`);
    const regA = db.prepare('SELECT * FROM regions WHERE id = ?').get(capA.id);
    check('DB: capA kini milik negara B + pendudukan bersih', regA.country_id === countryB && regA.occupied_by === null && regA.occupied_from === null, `country_id=${regA.country_id} occupied_by=${regA.occupied_by}`);
    check('DB: kas negara B tinggal 500', Number(db.prepare('SELECT treasury FROM country WHERE id = ?').get(countryB).treasury) === 500);
    check('DB: jejak treasury_tx aneksasi −500 tercatat', !!db.prepare("SELECT * FROM treasury_tx WHERE country_id = ? AND kind = 'aneksasi' AND amount = -500").get(countryB));
    check('DB: penunjukan kursi C di negara A hangus', !db.prepare('SELECT * FROM party_mp_assignments WHERE citizen_id = ? AND country_id = ?').get(meC.id, countryA));
    check('DB: KTP C diperbarui ke negara B', db.prepare('SELECT country_id FROM ktp WHERE citizen_id = ?').get(meC.id)?.country_id === countryB);
    check('DB: notifikasi aneksasi terkirim ke C', !!db.prepare("SELECT * FROM notifications WHERE citizen_id = ? AND title LIKE '%dianeksasi%'").get(meC.id));
    r = await api(jarC, '/api/me', undefined, 'GET');
    check('API: C kini warga negara B', r.data.country?.id === countryB, `country=${r.data.country?.id}`);
    r = await api(jarB, `/api/regions/${capA.id}`, undefined, 'GET');
    check('API: capA tidak lagi dijajah (annex null)', r.data.annex === null && r.data.region.country_id === countryB);

    // ---- (5) Aneksasi wilayah TERAKHIR → negara asal bubar ----
    db.prepare('UPDATE regions SET occupied_by = ?, occupied_from = ? WHERE id = ?').run(countryB, countryA, capA2.id);
    db.prepare("INSERT INTO wars (name, region_id, attacker_label, defender_label, kind, attacker_country_id, defender_country_id, score_a, score_d, status, winner, ends_at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(`Perang ${capA2.name}`, capA2.id, 'Negeri B', 'Negeri A', 'country_war', countryB, countryA, 10, 5, 'ended', 'attacker', Date.now() - 4 * 86400000, Date.now() - 4 * 86400000);
    db.prepare('INSERT INTO country_alliances (country_a_id, country_b_id, proposer_id, status, created_at) VALUES (?,?,?,?,?)').run(countryA, countryB, meA.id, 'active', Date.now());
    r = await api(jarB, '/api/regions/annex', { region_id: capA2.id });
    check('Aneksasi capA2 berhasil, dissolved=true', r.status === 200 && r.data.ok && r.data.dissolved === true, `status=${r.status} ${JSON.stringify(r.data)}`);
    check('DB: negara A bubar (baris country hilang)', !db.prepare('SELECT * FROM country WHERE id = ?').get(countryA));
    check('DB: aliansi negara A dibersihkan', !db.prepare('SELECT * FROM country_alliances WHERE country_a_id = ? OR country_b_id = ?').get(countryA, countryA));
    check('DB: capA2 kini milik negara B', db.prepare('SELECT country_id FROM regions WHERE id = ?').get(capA2.id)?.country_id === countryB);
    r = await api(jarB, '/api/countries', undefined, 'GET');
    check('API: negara A tidak ada lagi di daftar negara', !(r.data.countries || []).some((c) => c.id === countryA));

    // ---- (6) Panduan menjelaskan aneksasi ----
    const guideMin = await (await fetch(BASE + '/js/guide-data.min.js')).text();
    check('Panduan perang-06 menjelaskan aneksasi', guideMin.includes('MENGANEKSASI'), 'teks aneksasi tidak ada di bundle panduan');
    db.close();
  } finally {
    if (dom) { try { dom.window.close(); } catch {} }
    stop();
  }
  console.log(`\n[annex-dom] ${passed} lolos, ${failed} gagal`);
  if (failed) process.exitCode = 1;
}

main();
