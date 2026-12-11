// Parlementer — tes DOM petisi parlemen batch (v8.1.32, Lane 8, jsdom + server sungguhan).
// Membuktikan parliamentPetitionMet yang kini menghitung dukungan SEMUA wilayah
// dalam SATU query GROUP BY (bukan 1 COUNT per wilayah) TIDAK mengubah perilaku:
//   (1) Statis: src/tick.js memakai GROUP BY ep.region_id; pola lama
//       "AND ep.region_id = ?" sudah tidak ada di parliamentPetitionMet.
//   (2) Negatif: negara 2 wilayah, petisi baru di 1 wilayah -> pemilu parlemen
//       tetap 'scheduled' walau opens_at sudah lewat + maybeTick jalan.
//   (3) Positif: petisi di wilayah ke-2 juga -> maybeTick membuka pemilu
//       (status 'open').
// Jalankan: node test/petition-batch-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3582);
const DB_PATH = testDbPath('/tmp/parlementer-petition-batch-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.1.98';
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
async function me(jar) {
  return (await api(jar, '/api/me')).data?.citizen || {};
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  // (1) Cek statis: batch GROUP BY ada, pola lama per-wilayah hilang.
  const tickSrc = fs.readFileSync(new URL('../src/tick.js', import.meta.url), 'utf8');
  check('Statis: tick.js menghitung petisi dengan GROUP BY ep.region_id', tickSrc.includes('GROUP BY ep.region_id'));
  check('Statis: pola lama "AND ep.region_id = ?" tidak ada lagi di tick.js', !tickSrc.includes('AND ep.region_id = ?'));

  console.log('[petition-batch-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'petition-batch-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  const db = new DatabaseSync(DB_PATH);

  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[petition-batch-dom] server tidak menyala'); process.exitCode = 1; return; }

    // (0) Versi.
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.1.98', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // Pendiri: Level 10 + emas + parlemen sudah buka.
    const jarF = makeJar(BASE);
    let r = await api(jarF, '/api/auth/register', { email: 'pendiri-pet@test.local', password: 'rahasia123', username: 'pendiri_pet' });
    check('Daftar pendiri_pet (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    const founder = await me(jarF);
    const now = Date.now();
    db.prepare('UPDATE citizens SET level = 10, gold = 500, created_at = ? WHERE id = ?').run(now - 4 * 86400000, founder.id);
    db.prepare("UPDATE db_meta SET value = ? WHERE key = 'parliament_opens_at'").run(String(now - 1000));
    const regionF = db.prepare('SELECT home_region_id FROM citizens WHERE id = ?').get(founder.id).home_region_id;

    // Warga ke-2, berdomisili di wilayah lain (R2) yang akan digabung ke negara.
    const jarB = makeJar(BASE);
    r = await api(jarB, '/api/auth/register', { email: 'warga-pet@test.local', password: 'rahasia123', username: 'warga_pet' });
    check('Daftar warga_pet (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    const citizenB = await me(jarB);
    const regionB = db.prepare('SELECT id FROM regions WHERE id <> ? ORDER BY id LIMIT 1').get(regionF).id;
    db.prepare('UPDATE citizens SET home_region_id = ? WHERE id = ?').run(regionB, citizenB.id);
    check('Dua warga di dua wilayah berbeda', regionF !== regionB, `R1=${regionF} R2=${regionB}`);

    // Dirikan negara (wilayah pendiri ikut), lalu gabungkan R2 ke negara itu.
    r = await api(jarF, '/api/countries', { name: 'Negeri Petisi', ideology: 'Konservatisme', system: 'presidensial' });
    check('pendiri_pet mendirikan negara (API)', r.status === 200 && !!r.data.countryId, `status=${r.status}`);
    const countryId = r.data.countryId;
    db.prepare("UPDATE regions SET country_id = ?, controller = 'negara', controller_id = ? WHERE id = ?").run(countryId, countryId, regionB);
    const regions = db.prepare('SELECT id FROM regions WHERE country_id = ? ORDER BY id').all(countryId).map((x) => x.id);
    check('Negara punya tepat 2 wilayah', regions.length === 2 && regions.includes(regionF) && regions.includes(regionB), JSON.stringify(regions));

    // Pemilu parlemen pertama terjadwal; jepit opens_at ke masa lalu.
    let el = db.prepare("SELECT id, opens_at, closes_at FROM elections WHERE country_id = ? AND type = 'parliament' AND status = 'scheduled'").get(countryId);
    check('Pemilu parlemen terjadwal ada', !!el, el ? `id=${el.id}` : 'tidak ada');
    if (el) db.prepare('UPDATE elections SET opens_at = ? WHERE id = ?').run(now - 1000, el.id);
    const elStatus = () => db.prepare('SELECT status FROM elections WHERE id = ?').get(el.id)?.status;
    const triggerTick = async () => { await api(jarF, '/api/me'); await api(jarB, '/api/me'); };

    // (2) Negatif: petisi hanya di wilayah pendiri (1/2 wilayah) -> tetap scheduled.
    db.prepare('INSERT INTO election_petitions (election_id, region_id, citizen_id, created_at) VALUES (?,?,?,?)').run(el.id, regionF, founder.id, now);
    let stillScheduled = true;
    for (let i = 0; i < 12 && stillScheduled; i++) {
      await triggerTick();
      await sleep(500);
      stillScheduled = elStatus() === 'scheduled';
    }
    check('Petisi 1/2 wilayah: pemilu tetap scheduled setelah 6 dtk maybeTick', stillScheduled, `status=${elStatus()}`);

    // (3) Positif: petisi di wilayah ke-2 juga -> maybeTick membuka pemilu.
    db.prepare('INSERT INTO election_petitions (election_id, region_id, citizen_id, created_at) VALUES (?,?,?,?)').run(el.id, regionB, citizenB.id, now);
    let opened = false;
    for (let i = 0; i < 60 && !opened; i++) {
      await triggerTick();
      await sleep(500);
      opened = elStatus() === 'open';
    }
    check('Petisi 2/2 wilayah: pemilu parlemen TERBUKA', opened, `status=${elStatus()}`);

    // Verifikasi API: hitungan petisi per wilayah 1 dan 1.
    const pet = await api(jarF, `/api/elections/${el.id}/petition`, undefined, 'GET');
    const counts = (pet.data?.regions || []).map((x) => x.count).sort();
    check('API petisi: tiap wilayah tercatat 1 pendukung', pet.status === 200 && counts.length === 2 && counts[0] === 1 && counts[1] === 1,
      `status=${pet.status} counts=${JSON.stringify(counts)}`);
  } finally {
    stop();
    try { db.close(); } catch {}
  }

  console.log(`[petition-batch-dom] ${passed} lolos, ${failed} gagal`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
