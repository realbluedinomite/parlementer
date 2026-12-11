// Parlementer — tes ruang sidang per negara (v8.1.11, item DP #124).
// Laporan ZachFreedom di Discord #bug-reports 8 Des 2026 11:44 WIB,
// dikonfirmasi DNR ("Iya"): "chat ruang sidang nyampur semua negara ya?"
// Akar: GET/POST /api/chat/parliament di server hanya memfilter kolom
// room — tanpa country_id — jadi pejabat parlemen SEMUA negara saling
// membaca dan menulis di satu ruangan 'parliament' yang sama. (Saran
// Vincent 6 Des 2026 soal ruang sidang per negara tercatat sebagai
// saran, tapi laporan ini membuktikan perilakunya memang bug.)
// Fix (server saja, tanpa ubah client, tanpa migrasi skema): ruangan
// 'parliament' dipetakan ke 'parliament_<countryId>' pembaca/penulis
// di GET + POST /api/chat/:room; warga tanpa negara mendapat 404 saat
// membaca dan 403 saat menulis. Pesan lama di ruangan global
// 'parliament' tidak lagi tampil.
// Membuktikan (API + server sungguhan, tanpa jsdom):
//   (1) A (presiden negara 1) membaca sidang: hanya pesan negara 1,
//       bukan pesan negara 2 dan bukan pesan legasi ruangan global.
//   (2) B (presiden negara 2) membaca sidang: hanya pesan negara 2.
//   (3) A menulis via API: pesannya tampil untuk A, TIDAK untuk B
//       (dan sebaliknya B menulis, A tidak melihatnya).
//   (4) C (tanpa negara) membaca sidang: 404; menulis: 403.
//   (5) Regresi: chat global tetap bersama (B melihat pesan global A).
//   (6) DB: pesan sidang baru tersimpan di room 'parliament_1' /
//       'parliament_2' (pesan legasi lama tetap di 'parliament' tapi
//       sudah tidak tampil — dibuktikan cek baca di atas).
// Jalankan: node test/parliament-chat-country-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3589);
const DB_PATH = testDbPath('/tmp/parlementer-parliament-chat.db');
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
  const m = method || 'POST';
  const opts = body === undefined && !method ? undefined
    : m === 'GET' ? { method: 'GET' }
    : { method: m, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) };
  const res = await jar(path, opts);
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[parliament-chat-country-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'parliament-chat-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/api/world'); up = r.ok; } catch { await sleep(250); }
    }
    check('server menyala dan /api/world merespons', up);
    if (!up) { process.exitCode = 1; return; }
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi ' + EXPECTED_VERSION, world.version === EXPECTED_VERSION, `version=${world.version}`);

    // --- Tiga warga: A + B presiden dua negara, C tanpa negara. ---
    const jarA = makeJar(); const jarB = makeJar(); const jarC = makeJar();
    let r = await api(jarA, '/api/auth/register', { email: 'sidangA@test.local', password: 'rahasia123', username: 'sidang_a' });
    check('Daftar pemain A (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarB, '/api/auth/register', { email: 'sidangB@test.local', password: 'rahasia123', username: 'sidang_b' });
    check('Daftar pemain B (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarC, '/api/auth/register', { email: 'sidangC@test.local', password: 'rahasia123', username: 'sidang_c' });
    check('Daftar pemain C (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    const meA = await api(jarA, '/api/me');
    const meB = await api(jarB, '/api/me');
    const meC = await api(jarC, '/api/me');
    const idA = meA.data.citizen.id; const idB = meB.data.citizen.id; const idC = meC.data.citizen.id;
    check('A dan B punya citizen id', !!idA && !!idB, `A=${idA} B=${idB}`);
    check('C punya citizen id', !!idC, `C=${idC}`);

    // --- Benih DB: A di Kepulauan Riau / negara 1 (presiden), B di
    // Sumatera Utara / negara 2 (presiden); parlemen sudah dibuka. ---
    const now = Date.now();
    {
      const db = new DatabaseSync(DB_PATH);
      db.exec('PRAGMA busy_timeout = 30000;');
      const r1 = db.prepare("SELECT id FROM regions WHERE name = 'Kepulauan Riau'").get();
      const r2 = db.prepare("SELECT id FROM regions WHERE name = 'Sumatera Utara'").get();
      check('Wilayah Kepri + Sumut ditemukan', !!r1 && !!r2, `r1=${r1?.id} r2=${r2?.id}`);
      db.prepare('UPDATE citizens SET region_id = ?, home_region_id = ? WHERE id = ?').run(r1.id, r1.id, idA);
      db.prepare('UPDATE citizens SET region_id = ?, home_region_id = ? WHERE id = ?').run(r2.id, r2.id, idB);
      const c1 = db.prepare("INSERT INTO country (name, ideology, system, founder_id, president_id, capital) VALUES ('Negara Sidang Satu','Konservatisme','presidensial',?,?, 'Jakarta')").run(idA, idA);
      const c2 = db.prepare("INSERT INTO country (name, ideology, system, founder_id, president_id, capital) VALUES ('Negara Sidang Dua','Konservatisme','presidensial',?,?, 'Medan')").run(idB, idB);
      const country1 = Number(c1.lastInsertRowid); const country2 = Number(c2.lastInsertRowid);
      db.prepare('UPDATE regions SET country_id = ? WHERE id = ?').run(country1, r1.id);
      db.prepare('UPDATE regions SET country_id = ? WHERE id = ?').run(country2, r2.id);
      // Jepit C ke wilayah TANPA negara: pendaftaran memberi home_region
      // acak — bila jatuh di Kepri/Sumut, C ikut bernegara dan cek (4)
      // gagal 404->200 (flake ~2/17 di CI). Pilih wilayah merdeka.
      const rFree = db.prepare('SELECT id FROM regions WHERE country_id IS NULL AND id NOT IN (?, ?) ORDER BY id ASC LIMIT 1').get(r1.id, r2.id);
      check('Wilayah merdeka untuk C ditemukan', !!rFree, `rFree=${rFree?.id}`);
      db.prepare('UPDATE citizens SET region_id = ?, home_region_id = ? WHERE id = ?').run(rFree.id, rFree.id, idC);
      db.prepare("INSERT OR REPLACE INTO db_meta (key, value) VALUES ('parliament_opens_at', ?)").run(String(now - 1000));
      // Pesan benih: satu per negara + satu legasi di ruangan global lama.
      db.prepare('INSERT INTO chat_messages (room, citizen_id, content, article_id, party_id, created_at) VALUES (?,?,?,?,?,?)')
        .run('parliament_' + country1, idA, 'SIDANG-NEGARA-1-UNIK', null, null, now - 60000);
      db.prepare('INSERT INTO chat_messages (room, citizen_id, content, article_id, party_id, created_at) VALUES (?,?,?,?,?,?)')
        .run('parliament_' + country2, idB, 'SIDANG-NEGARA-2-UNIK', null, null, now - 30000);
      db.prepare('INSERT INTO chat_messages (room, citizen_id, content, article_id, party_id, created_at) VALUES (?,?,?,?,?,?)')
        .run('parliament', idA, 'SIDANG-LEGASI-UNIK', null, null, now - 90000);
      db.close();
      check('Dua negara + presiden + 3 pesan benih dibuat', country1 > 0 && country2 > 0 && country1 !== country2, `negara1=${country1} negara2=${country2}`);
    }

    const readParliament = async (jar) => {
      const res = await api(jar, '/api/chat/parliament', undefined, 'GET');
      return res;
    };
    const has = (msgs, needle) => (msgs || []).some((m) => String(m.content || '').includes(needle));

    // (1) A membaca sidang: hanya pesan negara 1.
    let res = await readParliament(jarA);
    check('A membaca sidang: 200', res.status === 200, `status=${res.status}`);
    check('A melihat pesan negara 1', has(res.data.messages, 'SIDANG-NEGARA-1-UNIK'));
    check('A TIDAK melihat pesan negara 2', !has(res.data.messages, 'SIDANG-NEGARA-2-UNIK'));
    check('A TIDAK melihat pesan legasi ruangan global', !has(res.data.messages, 'SIDANG-LEGASI-UNIK'));
    check('Respons tetap menamai ruangan parliament', res.data.room === 'parliament', `room=${res.data.room}`);

    // (2) B membaca sidang: hanya pesan negara 2.
    res = await readParliament(jarB);
    check('B membaca sidang: 200', res.status === 200, `status=${res.status}`);
    check('B melihat pesan negara 2', has(res.data.messages, 'SIDANG-NEGARA-2-UNIK'));
    check('B TIDAK melihat pesan negara 1', !has(res.data.messages, 'SIDANG-NEGARA-1-UNIK'));
    check('B TIDAK melihat pesan legasi ruangan global', !has(res.data.messages, 'SIDANG-LEGASI-UNIK'));

    // (3) A menulis via API: tampil untuk A, TIDAK untuk B.
    r = await api(jarA, '/api/chat/parliament', { content: 'SIDANG-A-BARU-UNIK' });
    check('A menulis di sidang: 200', r.status === 200, `status=${r.status} ${JSON.stringify(r.data).slice(0, 120)}`);
    res = await readParliament(jarA);
    check('A melihat tulisan barunya sendiri', has(res.data.messages, 'SIDANG-A-BARU-UNIK'));
    res = await readParliament(jarB);
    check('B TIDAK melihat tulisan baru A', !has(res.data.messages, 'SIDANG-A-BARU-UNIK'));

    // B menulis via API: tampil untuk B, TIDAK untuk A.
    r = await api(jarB, '/api/chat/parliament', { content: 'SIDANG-B-BARU-UNIK' });
    check('B menulis di sidang: 200', r.status === 200, `status=${r.status}`);
    res = await readParliament(jarB);
    check('B melihat tulisan barunya sendiri', has(res.data.messages, 'SIDANG-B-BARU-UNIK'));
    res = await readParliament(jarA);
    check('A TIDAK melihat tulisan baru B', !has(res.data.messages, 'SIDANG-B-BARU-UNIK'));

    // (4) C tanpa negara: baca 404, tulis 403.
    res = await readParliament(jarC);
    check('C tanpa negara membaca sidang: 404', res.status === 404, `status=${res.status} ${JSON.stringify(res.data).slice(0, 120)}`);
    r = await api(jarC, '/api/chat/parliament', { content: 'SIDANG-C-COBA' });
    check('C tanpa negara menulis di sidang: 403', r.status === 403, `status=${r.status}`);

    // (5) Regresi: chat global tetap bersama — B melihat pesan global A.
    await sleep(5500); // cooldown chat 5 detik per warga (CHAT_COOLDOWN_MS)
    r = await api(jarA, '/api/chat/global', { content: 'GLOBAL-SIDANG-UNIK' });
    check('A menulis di global: 200', r.status === 200, `status=${r.status}`);
    res = await api(jarB, '/api/chat/global', undefined, 'GET');
    check('B melihat pesan global A (regresi)', has(res.data.messages, 'GLOBAL-SIDANG-UNIK'));

    // (6) DB: pesan sidang tersimpan di room per negara, bukan 'parliament'.
    {
      const db = new DatabaseSync(DB_PATH);
      db.exec('PRAGMA busy_timeout = 30000;');
      const rows = db.prepare("SELECT room, content FROM chat_messages WHERE content LIKE 'SIDANG-%'").all();
      const rooms = [...new Set(rows.map((x) => x.room))];
      // Pesan legasi yang memang dibenih di room global 'parliament' tetap
      // di sana (tak lagi tampil — sudah dibuktikan cek baca di atas);
      // yang dicek di sini: pesan BARU tidak pernah masuk room global.
      const newInGlobal = rows.filter((x) => x.room === 'parliament' && x.content !== 'SIDANG-LEGASI-UNIK');
      check('DB: pesan sidang baru tidak ada di room parliament global', newInGlobal.length === 0, `rooms=${rooms.join(',')}`);
      check('DB: ada pesan di dua room parliament_<id>', rooms.filter((x) => String(x).startsWith('parliament_')).length === 2, `rooms=${rooms.join(',')}`);
      db.close();
    }
  } finally {
    stop();
  }
  console.log(`\n[parliament-chat-country-dom] ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : 0;
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
