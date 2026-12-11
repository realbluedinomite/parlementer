// Parlementer — tes DOM batas pengali pasukan perang (v8.1.00, Lane 6).
// Menjawab bug #108 ("damage perang tidak sesuai hitungan", army ~1000
// hanya 600 damage): pengali pasukan mentok ×1,5 di kekuatan 100
// (unitDamageMult, game.js) — balance TIDAK diubah (menunggu keputusan
// bos); batasnya kini DITAMPILKAN supaya pemain bisa menghitung sendiri.
// Membuktikan (server sungguhan + jsdom):
//   (1) unitDamageMult murni: 0 → ×1; 50 → ×1,25; 100 → ×1,5;
//       1000 → tetap ×1,5 (mentok); MILITARY_POWER_CAP = 100.
//   (2) GET /api/military: 50 Infanteri = kekuatan 100, mult 1,5;
//       tambah 20 Drone (kekuatan 200) → mult TETAP 1,5.
//   (3) Pratinjau perang: kekuatan 0 → tanpa bonus Pasukan; kekuatan
//       100 → bonus "Pasukan +50% (maks)"; damage pratinjau = damage
//       serangan nyata (rumus sama); respons serangan membawa label
//       "(maks)" yang sama.
//   (4) Halaman #/military menampilkan "maks ×1,5 di kekuatan 100".
//   (5) Halaman #/war/:id menampilkan "maks ×1,5 di kekuatan 100".
//   (6) Statis: app.js memuat kedua teks batas; app.min.js hasil
//       rebuild memuatnya; game.js mengekspor MILITARY_POWER_CAP dan
//       unitDamageMult memakainya.
// Jalankan: node test/military-cap-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
import { unitDamageMult, MILITARY_POWER_CAP } from '../src/game.js';

const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3572);
const DB_PATH = testDbPath('/tmp/parlementer-military-cap.db');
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

function openDb() {
  const db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA busy_timeout = 30000;');
  return db;
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[military-cap-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'military-cap-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let domMil = null;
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

    // ---- (1) Rumus murni: pengali mentok di kekuatan 100 ----
    check('MILITARY_POWER_CAP = 100', MILITARY_POWER_CAP === 100, `cap=${MILITARY_POWER_CAP}`);
    check('unitDamageMult(0) = 1', unitDamageMult(0) === 1, `mult=${unitDamageMult(0)}`);
    check('unitDamageMult(50) = 1,25', unitDamageMult(50) === 1.25, `mult=${unitDamageMult(50)}`);
    check('unitDamageMult(100) = 1,5', unitDamageMult(100) === 1.5, `mult=${unitDamageMult(100)}`);
    check('unitDamageMult(1000) tetap 1,5 (mentok)', unitDamageMult(1000) === 1.5, `mult=${unitDamageMult(1000)}`);

    const jarA = makeJar();
    let r = await api(jarA, '/api/auth/register', { email: 'mil-cap@test.local', password: 'mil12345', username: 'warga_mil_cap' });
    check('Register pemain A berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
    const me0 = (await api(jarA, '/api/me', undefined, 'GET')).data.citizen;
    check('Pemain A baru: tanpa pasukan', !!me0 && !!me0.region_id, `region_id=${me0?.region_id}`);

    // Perang aktif di wilayah pemain A + stok amunisi Senjata tier 1.
    const db = openDb();
    const warIns = db.prepare("INSERT INTO wars (name, region_id, attacker_label, defender_label, score_a, score_d, status, winner, ends_at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)")
      .run('Perang Tes Cap', me0.region_id, 'Penyerang Tes', 'Pembela Tes', 0, 0, 'active', '', Date.now() + 7 * 86400000, Date.now());
    const warId = Number(warIns.lastInsertRowid);
    const senjataId = db.prepare("SELECT id FROM commodities WHERE name = 'Senjata'").get().id;
    db.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,1,?) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = ?').run(me0.id, senjataId, 20, 20);
    db.close();
    check('Perang tes dibuat di wilayah pemain', warId > 0, `warId=${warId}`);

    // ---- (2) /api/military: tanpa pasukan → mult 1 ----
    r = await api(jarA, '/api/military', undefined, 'GET');
    check('Militer awal: kekuatan 0, mult 1', r.status === 200 && r.data.power === 0 && r.data.mult === 1, `power=${r.data.power} mult=${r.data.mult}`);

    // ---- (3) Pratinjau tanpa pasukan: tanpa bonus Pasukan ----
    r = await api(jarA, `/api/wars/${warId}/preview?ammo=Senjata&tier=1&energy=10`, undefined, 'GET');
    check('Pratinjau tanpa pasukan merespons 200', r.status === 200, `status=${r.status}`);
    check('Pratinjau tanpa pasukan: tanpa bonus Pasukan', !(r.data.bonuses || []).some((b) => b.startsWith('Pasukan')), `bonuses=${JSON.stringify(r.data.bonuses)}`);

    // 50 Infanteri (kekuatan 2/unit) = kekuatan 100 = tepat di batas.
    const dbUnits = openDb();
    dbUnits.prepare('INSERT INTO military_units (citizen_id, unit_type, qty, created_at) VALUES (?,?,?,?)').run(me0.id, 'infantry', 50, Date.now());
    dbUnits.close();

    // ---- (2 lanjutan) kekuatan 100 → mult 1,5 ----
    r = await api(jarA, '/api/military', undefined, 'GET');
    check('50 Infanteri: kekuatan 100, mult 1,5', r.data.power === 100 && r.data.mult === 1.5, `power=${r.data.power} mult=${r.data.mult}`);

    // ---- (3 lanjutan) pratinjau di batas: "Pasukan +50% (maks)" ----
    r = await api(jarA, `/api/wars/${warId}/preview?ammo=Senjata&tier=1&energy=10`, undefined, 'GET');
    check('Pratinjau kekuatan 100: bonus "Pasukan +50% (maks)"', (r.data.bonuses || []).includes('Pasukan +50% (maks)'), `bonuses=${JSON.stringify(r.data.bonuses)}`);
    const previewDamage = r.data.damage;
    check('Pratinjau membawa militaryPower 100 + militaryMult 1,5', r.data.militaryPower === 100 && r.data.militaryMult === 1.5, `power=${r.data.militaryPower} mult=${r.data.militaryMult}`);
    // Serangan nyata dengan parameter sama = damage pratinjau.
    const dbE = openDb();
    dbE.prepare('UPDATE citizens SET energy = ?, energy_updated_at = ? WHERE id = ?').run(100, Date.now(), me0.id);
    dbE.close();
    r = await api(jarA, `/api/wars/${warId}/attack`, { side: 'attacker', ammo: 'Senjata', tier: 1, energy: 10 });
    check('Serangan nyata berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
    check('Damage serangan nyata = damage pratinjau', r.data.damage === previewDamage, `attack=${r.data.damage} preview=${previewDamage}`);
    check('Respons serangan membawa label "(maks)"', (r.data.bonuses || []).includes('Pasukan +50% (maks)'), `bonuses=${JSON.stringify(r.data.bonuses)}`);

    // Tambah 20 Drone (kekuatan 5/unit) → kekuatan 200, mult TETAP 1,5.
    const dbMore = openDb();
    dbMore.prepare('INSERT INTO military_units (citizen_id, unit_type, qty, created_at) VALUES (?,?,?,?)').run(me0.id, 'drone', 20, Date.now());
    dbMore.close();
    r = await api(jarA, '/api/military', undefined, 'GET');
    check('Kekuatan 200: mult TETAP 1,5 (mentok)', r.data.power === 200 && r.data.mult === 1.5, `power=${r.data.power} mult=${r.data.mult}`);
    r = await api(jarA, `/api/wars/${warId}/preview?ammo=Senjata&tier=1&energy=10`, undefined, 'GET');
    check('Pratinjau kekuatan 200: tetap "Pasukan +50% (maks)"', (r.data.bonuses || []).includes('Pasukan +50% (maks)'), `bonuses=${JSON.stringify(r.data.bonuses)}`);

    // ---- (4) DOM: halaman #/military menampilkan batas ----
    domMil = await bootDom(BASE + '/#/military', jarA);
    let milText = '';
    for (let i = 0; i < 20; i++) {
      milText = domMil.window.document.querySelector('#page')?.textContent || '';
      if (milText.includes('maks ×1,5')) break;
      await sleep(500);
    }
    check('DOM #/military: teks "maks ×1,5 di kekuatan 100" tampil', milText.includes('maks ×1,5 di kekuatan 100'), 'stat Kekuatan memuat batas');

    // ---- (5) DOM: halaman #/war/:id menampilkan batas ----
    domWar = await bootDom(BASE + '/#/war/' + warId, jarA);
    let warText = '';
    for (let i = 0; i < 20; i++) {
      warText = domWar.window.document.querySelector('#page')?.textContent || '';
      if (warText.includes('maks ×1,5')) break;
      await sleep(500);
    }
    check('DOM #/war/:id: teks "maks ×1,5 di kekuatan 100" tampil', warText.includes('maks ×1,5 di kekuatan 100'), 'baris Kekuatan militermu memuat batas');

    // ---- (6) Statis ----
    const appJs = fs.readFileSync(new URL('../public/js/app.js', import.meta.url), 'utf8');
    check('Statis: app.js halaman perang memuat batas', appJs.includes('maks ×1,5 di kekuatan 100'), 'teks ada di app.js');
    check('Statis: app.js halaman militer memuat batas', appJs.includes('kerusakan perang ×${d.mult} · maks ×1,5 di kekuatan 100'), 'stat-sub ada di app.js');
    const appMin = await (await fetch(BASE + '/js/app.min.js')).text();
    check('Statis: app.min.js hasil rebuild memuat batas', appMin.includes('maks') && appMin.includes('kekuatan 100'), 'teks ada di .min (×/— ter-escape esbuild)');
    const gameJs = fs.readFileSync(new URL('../src/game.js', import.meta.url), 'utf8');
    check('Statis: game.js mengekspor MILITARY_POWER_CAP', gameJs.includes('export const MILITARY_POWER_CAP = 100'), 'konstanta ada');
    check('Statis: unitDamageMult memakai MILITARY_POWER_CAP', gameJs.includes('MILITARY_POWER_CAP) / 200'), 'rumus memakai konstanta');
  } catch (e) {
    console.error('[military-cap-dom] ERROR:', e);
    process.exitCode = 1;
  } finally {
    if (domMil) domMil.window.close();
    if (domWar) domWar.window.close();
    stop();
  }
  console.log(`\n[military-cap-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : process.exitCode || 0;
}

main();
