// Parlementer — tes DOM addXp tulis sekali (v8.1.15, Lane 8).
// Membuktikan (server sungguhan + DB langsung):
//   (1) Hemat tulis (cek statis): addXp di src/api-core.js hanya berisi
//       SATU statement UPDATE level/xp — duplikat tanpa syarat yang
//       tersisa sejak v5.7.3 (tiap pemberian XP menulis level/xp 2×)
//       sudah dibuang; grant emas naik level tetap dalam UPDATE yang sama.
//   (2) Perilaku tidak berubah — klaim pasokan harian (+40 XP dasar):
//       warga Lv1 XP 30 → naik Lv2, XP sisa = 30 + granted − 100,
//       emas +15 (5 pasokan hari 1 + 10 hadiah Lv2). granted dibaca dari
//       respons (40 × pengali level 2 × jam ganda/festival bila aktif),
//       jadi cek ini deterministik kapan pun dijalankannya.
//   (3) Tanpa naik level: warga Lv10 XP 0 → tetap Lv10, XP = granted,
//       emas +5 saja (tanpa hadiah naik level); granted maks 120 < 1000
//       (xpForLevel(10)) sehingga tidak mungkin naik level.
//   (4) /api/world tetap 200 + versi 8.1.98.
// Jalankan: TEST_LANE=8 node test/addxp-single-write-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3484);
const DB_PATH = testDbPath('/tmp/parlementer-addxp-single-write-dom.db');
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

async function main() {
  // (1) Cek statis — hitung statement UPDATE level/xp di dalam addXp.
  const src = fs.readFileSync(ROOT + 'src/api-core.js', 'utf8');
  const start = src.indexOf('async function addXp(');
  const end = src.indexOf('// Bonus referral', start);
  check('addXp ditemukan di src/api-core.js', start >= 0 && end > start);
  const body = start >= 0 && end > start ? src.slice(start, end) : '';
  // Pola tanpa emas: '... xp = ? WHERE' — baris hadiah emas
  // ('... xp = ?, gold = gold + ? WHERE') tidak ikut terhitung.
  const levelUpdates = (body.match(/UPDATE citizens SET level = \?, xp = \? WHERE id = \?/g) || []).length;
  const goldUpdates = (body.match(/gold = gold \+ \? WHERE id = \?/g) || []).length;
  check('addXp: TEPAT 1 UPDATE level/xp (tanpa duplikat)', levelUpdates === 1, `ditemukan=${levelUpdates}`);
  check('addXp: hadiah emas naik level tetap 1 UPDATE', goldUpdates === 1, `ditemukan=${goldUpdates}`);

  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[addxp-single-write-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'addxp-single-write-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  try {
    await sleep(1200);
    const db = new DatabaseSync(DB_PATH);
    db.exec('PRAGMA busy_timeout = 30000;');
    const cit = (id) => db.prepare('SELECT * FROM citizens WHERE id = ?').get(id);

    // (4) Versi tetap benar setelah renumber.
    const world = await (await fetch(BASE + '/api/world')).json().catch(() => ({}));
    check('/api/world 200 + versi 8.1.98', world.version === EXPECTED_VERSION, `version=${world.version}`);

    async function register(tag) {
      const jar = makeJar();
      const r = await api(jar, '/api/auth/register', { email: `ax${tag}@test.local`, password: 'rahasia123', username: `warga_ax${tag}` });
      check(`Daftar warga_ax${tag} (API)`, r.status === 200 && r.data.ok, `status=${r.status}`);
      const me = (await api(jar, '/api/me')).data;
      return { jar, cid: me.citizen.id };
    }

    // (2) Warga A: Lv1, XP 30 → klaim pasokan harus naik Lv2 tepat 1×.
    const A = await register('a');
    db.prepare('UPDATE citizens SET xp = 30 WHERE id = ?').run(A.cid);
    const beforeA = cit(A.cid);
    const claimA = await api(A.jar, '/api/claim', {});
    check('A: klaim pasokan berhasil', claimA.status === 200 && claimA.data.ok, `status=${claimA.status} ${claimA.data.error || ''}`);
    const grantedA = Number(claimA.data?.reward?.xp);
    check('A: respons klaim membawa granted XP', Number.isFinite(grantedA) && grantedA > 0, `granted=${grantedA}`);
    const afterA = cit(A.cid);
    // granted 80–240 (40 × 2 pengali Lv<10 × jam ganda/festival bila aktif):
    // XP akhir 30 + granted − 100 selalu < 200 → tepat 1× naik level.
    check('A: naik tepat ke Lv2', afterA.level === 2, `level=${afterA.level}`);
    check('A: XP sisa = 30 + granted − 100', afterA.xp === 30 + grantedA - 100, `xp=${afterA.xp} granted=${grantedA}`);
    check('A: emas +15 (5 pasokan + 10 hadiah Lv2)', afterA.gold - beforeA.gold === 15, `emas ${beforeA.gold} → ${afterA.gold}`);

    // (3) Warga B: Lv10, XP 0 → klaim TIDAK naik level, emas +5 saja.
    const B = await register('b');
    db.prepare('UPDATE citizens SET level = 10, xp = 0 WHERE id = ?').run(B.cid);
    const beforeB = cit(B.cid);
    const claimB = await api(B.jar, '/api/claim', {});
    check('B: klaim pasokan berhasil', claimB.status === 200 && claimB.data.ok, `status=${claimB.status} ${claimB.data.error || ''}`);
    const grantedB = Number(claimB.data?.reward?.xp);
    check('B: respons klaim membawa granted XP', Number.isFinite(grantedB) && grantedB > 0, `granted=${grantedB}`);
    const afterB = cit(B.cid);
    check('B: tetap Lv10 (granted < 1000)', afterB.level === 10, `level=${afterB.level}`);
    check('B: XP = granted', afterB.xp === grantedB, `xp=${afterB.xp} granted=${grantedB}`);
    check('B: emas +5 saja (tanpa hadiah naik level)', afterB.gold - beforeB.gold === 5, `emas ${beforeB.gold} → ${afterB.gold}`);

    db.close();
  } finally {
    stop();
  }

  console.log(`[addxp-single-write-dom] ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error('[addxp-single-write-dom] ERROR:', e); process.exit(1); });
