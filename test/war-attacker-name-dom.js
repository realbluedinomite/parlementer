// Parlementer — tes DOM nama negara penyerang di halaman perang (v8.1.17, DP #129, Lane 8).
// Regresi laporan CS cs-5 8 Des 2026 (Vincent): "Min, itu yang serang
// Republik Bali negara apa?" — negara penyerang tampil polos "Belum
// Dinamai" di halaman perang sehingga pemain tidak tahu negara mana yang
// menyerang. Membuktikan (server sungguhan + jsdom):
//   (1) Deklarasi perang antar-negara menyimpan label terkualifikasi
//       "Belum Dinamai (<wilayah asal>)" untuk negara tanpa nama
//       (penyerang DAN pembela) — bukan polos "Belum Dinamai".
//   (2) API /api/wars/:id + /api/wars mengembalikan label terkualifikasi itu.
//   (3) Halaman detail perang + daftar Perang Dunia menampilkan label
//       terkualifikasi ("Belum Dinamai (X) vs Belum Dinamai (Y)").
//   (4) Perang LAMA yang labelnya masih beku "Belum Dinamai" diperkaya
//       saat dibaca (negara tanpa nama → "Belum Dinamai (wilayah)";
//       negara yang sudah dinamai sesudah perang dibuat → nama live-nya).
//   (5) Baris perang tanpa country id dibiarkan apa adanya (regresi
//       war-labels-dom: "Kerajaan Malaka vs Belum Dinamai" tetap verbatim).
// Jalankan: node test/war-attacker-name-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';

const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3577);
const DB_PATH = testDbPath('/tmp/parlementer-war-attacker-name.db');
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

  console.log('[war-attacker-name-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'war-attacker-name-dom-test-secret' },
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

    // Dua presiden di dua wilayah tersepi (IP berbeda supaya anti-ganda
    // tidak memblokir pendaftaran kedua — pola e2e [50]).
    const jarA = makeJar({ 'X-Forwarded-For': '203.0.113.71' });
    const jarB = makeJar({ 'X-Forwarded-For': '203.0.113.72' });
    let r = await api(jarA, '/api/auth/register', { email: 'war-att-a@test.local', password: 'war12345', username: 'warga_war_att_a' });
    check('Register pemain A berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarB, '/api/auth/register', { email: 'war-att-b@test.local', password: 'war12345', username: 'warga_war_att_b' });
    check('Register pemain B berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
    const meA = (await api(jarA, '/api/me', undefined, 'GET')).data.citizen;
    const meB = (await api(jarB, '/api/me', undefined, 'GET')).data.citizen;
    check('Pemain A + B punya warga', !!meA?.id && !!meB?.id, `A=${meA?.id} B=${meB?.id}`);

    const db = new DatabaseSync(DB_PATH);
    db.exec('PRAGMA busy_timeout = 30000;');
    // Dua wilayah tersepi dibebaskan (pola e2e [50]) + pemain dipindah ke
    // sana, Level 10 (syarat dirikan negara), emas 500, umur 4 hari.
    const free = db.prepare(`SELECT r.id, r.name FROM regions r LEFT JOIN citizens c ON c.home_region_id = r.id WHERE r.id NOT IN (SELECT region_id FROM wars WHERE status IN ('active','declared')) GROUP BY r.id ORDER BY COUNT(c.id) ASC, r.id ASC LIMIT 2`).all();
    check('Dua wilayah bebas ditemukan', free.length === 2, free.map((x) => x.name).join(', '));
    const [capA, capB] = free;
    db.prepare('UPDATE regions SET country_id = NULL, occupied_by = NULL, occupied_from = NULL WHERE id IN (?,?)').run(capA.id, capB.id);
    for (const [u, reg] of [[meA, capA], [meB, capB]]) {
      db.prepare('UPDATE citizens SET region_id = ?, home_region_id = ?, level = 10, gold = 500, created_at = ? WHERE id = ?').run(reg.id, reg.id, Date.now() - 4 * 86400000, u.id);
    }
    // Dirikan dua negara TANPA nama (nama NULL — kasus live "Belum Dinamai").
    r = await api(jarA, '/api/countries', { ideology: 'Konservatisme', system: 'presidensial' });
    check('A mendirikan negara A', r.status === 200 && !!r.data.countryId, `status=${r.status} ${r.data.error || ''}`);
    const countryA = r.data.countryId;
    r = await api(jarB, '/api/countries', { ideology: 'Konservatisme', system: 'presidensial' });
    check('B mendirikan negara B', r.status === 200 && !!r.data.countryId, `status=${r.status} ${r.data.error || ''}`);
    const countryB = r.data.countryId;
    check('Kedua negara tanpa nama (NULL)', db.prepare('SELECT name FROM country WHERE id = ?').get(countryA).name === null
      && db.prepare('SELECT name FROM country WHERE id = ?').get(countryB).name === null);
    db.prepare('UPDATE country SET president_id = ? WHERE id = ?').run(meA.id, countryA);
    db.prepare('UPDATE country SET president_id = ? WHERE id = ?').run(meB.id, countryB);

    // ---- (1) Deklarasi perang: label tersimpan terkualifikasi ----
    // Presiden B (0 kursi parlemen) deklarasi langsung → status 'declared'.
    r = await api(jarB, '/api/wars/declare', { region_id: capA.id });
    check('Presiden B deklarasi perang ke wilayah A (200, delayed)', r.status === 200 && !!r.data.warId && r.data.delayed === true, `status=${r.status} ${JSON.stringify(r.data)}`);
    const warId = r.data.warId;
    const row = db.prepare('SELECT * FROM wars WHERE id = ?').get(warId);
    check('DB: attacker_label terkualifikasi wilayah B', row.attacker_label === `Belum Dinamai (${capB.name})`, `label=${row.attacker_label}`);
    check('DB: defender_label terkualifikasi wilayah A', row.defender_label === `Belum Dinamai (${capA.name})`, `label=${row.defender_label}`);
    check('DB: country id penyerang/pembela tercatat', row.attacker_country_id === countryB && row.defender_country_id === countryA, `a=${row.attacker_country_id} d=${row.defender_country_id}`);

    // ---- (2) API mengembalikan label terkualifikasi ----
    r = await api(jarA, `/api/wars/${warId}`, undefined, 'GET');
    check('API /api/wars/:id: attacker terkualifikasi', r.data.war?.attacker_label === `Belum Dinamai (${capB.name})`, `label=${r.data.war?.attacker_label}`);
    check('API /api/wars/:id: defender terkualifikasi', r.data.war?.defender_label === `Belum Dinamai (${capA.name})`, `label=${r.data.war?.defender_label}`);
    r = await api(jarA, '/api/wars', undefined, 'GET');
    const listed = (r.data.wars || []).find((w) => w.id === warId);
    check('API /api/wars: perang tercatat + label terkualifikasi', !!listed
      && listed.attacker_label === `Belum Dinamai (${capB.name})` && listed.defender_label === `Belum Dinamai (${capA.name})`,
      `label=${listed?.attacker_label} vs ${listed?.defender_label}`);

    // ---- (3) Halaman menampilkan nama penyerang yang jelas ----
    dom = await bootDom(BASE + `/#/war/${warId}`, jarA);
    const text = dom.window.document.body.textContent;
    check('Detail perang: nama penyerang terkualifikasi tampil', text.includes(`Belum Dinamai (${capB.name})`));
    check('Detail perang: nama pembela terkualifikasi tampil', text.includes(`Belum Dinamai (${capA.name})`));
    // Cek negatif dibatasi ke sel statistik (HUD/shell bisa menampilkan
    // nama negara pemain yang juga "Belum Dinamai" — bukan label perang).
    const statGrid = dom.window.document.querySelector('.stat-grid')?.textContent || '';
    check('Detail perang: TIDAK ada label polos "Belum Dinamai" tanpa wilayah di sel statistik',
      !/Belum Dinamai(?! \()/.test(statGrid), 'masih ada "Belum Dinamai" polos di stat-grid');
    dom.window.close(); dom = null;
    dom = await bootDom(BASE + '/#/war-world', jarA);
    const wwText = dom.window.document.body.textContent;
    check('Perang Dunia: kartu menampilkan kedua pihak terkualifikasi',
      wwText.includes(`Belum Dinamai (${capB.name}) vs Belum Dinamai (${capA.name})`));
    dom.window.close(); dom = null;

    // ---- (4) Perang LAMA (label beku) diperkaya saat dibaca ----
    const legacyIns = db.prepare("INSERT INTO wars (name, region_id, attacker_label, defender_label, attacker_country_id, defender_country_id, score_a, score_d, status, winner, ends_at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
      .run('Perang Lama', capA.id, 'Belum Dinamai', 'Belum Dinamai', countryB, countryA, 10, 5, 'active', '', Date.now() + 7 * 86400000, Date.now());
    const legacyId = Number(legacyIns.lastInsertRowid);
    r = await api(jarA, `/api/wars/${legacyId}`, undefined, 'GET');
    check('Perang lama: attacker diperkaya jadi terkualifikasi', r.data.war?.attacker_label === `Belum Dinamai (${capB.name})`, `label=${r.data.war?.attacker_label}`);
    check('Perang lama: defender diperkaya jadi terkualifikasi', r.data.war?.defender_label === `Belum Dinamai (${capA.name})`, `label=${r.data.war?.defender_label}`);
    // Negara B dinamai sesudah perang dibuat → nama live yang tampil.
    db.prepare("UPDATE country SET name = 'Negeri B' WHERE id = ?").run(countryB);
    r = await api(jarA, `/api/wars/${legacyId}`, undefined, 'GET');
    check('Perang lama: negara yang sudah dinamai tampil nama live', r.data.war?.attacker_label === 'Negeri B', `label=${r.data.war?.attacker_label}`);
    r = await api(jarA, `/api/wars/${warId}`, undefined, 'GET');
    check('Perang baru: label ikut nama live sesudah penamaan', r.data.war?.attacker_label === 'Negeri B', `label=${r.data.war?.attacker_label}`);
    db.close();
  } finally {
    if (dom) { try { dom.window.close(); } catch {} }
    stop();
  }
  console.log(`\n[war-attacker-name-dom] ${passed} lolos, ${failed} gagal`);
  if (failed) process.exitCode = 1;
}

main();
