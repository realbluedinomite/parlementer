// Parlementer — cek migrasi tabel chat_reactions (reaksi emoji, skema 76 → 77, v8.1.92).
// Dijalankan sebagai proses terpisah dengan DATABASE_PATH menunjuk file scratch baru:
//   DATABASE_PATH=/tmp/parlementer-chat-reactions-migrate.db node test/migrate-chat-reactions-check.mjs
// Pelajaran bug #101 (4 Des 2026): PR yang menambah tabel DB WAJIB menaikkan
// SCHEMA_VERSION — kalau tidak, DB live yang sudah di versi kini mengambil jalur
// cepat initDb dan migrasi tidak pernah jalan. Tes DB segar tidak menangkap ini
// (jalur lambat selalu jalan). Tes ini mensimulasikan DB live lama (skema 76,
// tabel chat_reactions belum ada) lalu initDb ulang:
//   1. DB segar → skema 77, tabel chat_reactions ada (+ indeks), UNIQUE
//      (kind, message_id, citizen_id, emoji) menolak duplikat.
//   2. DROP TABLE chat_reactions + penanda skema 76 → initDb ulang → skema 77,
//      tabel ada lagi (migrasi jalan di DB lama) + bisa disisipi reaksi.
//   3. Idempotent: initDb ulang lagi tidak mengubah apa-apa.
// Keluar 0 bila semua cek lolos, 1 bila ada yang gagal.
import { initDb, one, run, sql, closeDb } from '../src/db.js';

let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

async function hasReactionsTable() {
  const rows = await sql("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'chat_reactions'");
  return rows.length > 0;
}

async function hasReactionsIndex() {
  const rows = await sql("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_chat_reactions_msg'");
  return rows.length > 0;
}

try {
  // ---------- 1. DB segar ----------
  await initDb();
  const ver0 = await one("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('DB segar: schema_version = 78', ver0?.value === '78', `value=${ver0?.value}`);
  check('DB segar: tabel chat_reactions ada', await hasReactionsTable());
  check('DB segar: indeks idx_chat_reactions_msg ada', await hasReactionsIndex());

  // Warga + pesan untuk menguji UNIQUE (FK citizen_id harus valid).
  const u = await run("INSERT INTO users (email, username, pass_hash, referral_code, premium_until, is_admin, created_at) VALUES (?,?,?,?,?,?,?) RETURNING id",
    ['reaksi@test.local', 'warga_reaksi', 'x', 'REAKSI01', 0, 0, Date.now()]);
  const c = await run('INSERT INTO citizens (user_id, level, xp, energy, energy_updated_at, gold, usd, region_id, home_region_id, home_changed_at, credit_score, credit_updated_at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id',
    [u.id, 1, 0, 100, Date.now(), 50, 100, 1, 1, 0, 100, Date.now(), Date.now()]);
  const m = await run("INSERT INTO chat_messages (room, citizen_id, content, created_at) VALUES (?,?,?,?) RETURNING id",
    ['global', c.id, 'pesan untuk reaksi', Date.now()]);
  await run('INSERT INTO chat_reactions (kind, message_id, citizen_id, emoji, created_at) VALUES (?,?,?,?,?)',
    ['chat', m.id, c.id, '❤️', Date.now()]);
  let dupFailed = false;
  try {
    await run('INSERT INTO chat_reactions (kind, message_id, citizen_id, emoji, created_at) VALUES (?,?,?,?,?)',
      ['chat', m.id, c.id, '❤️', Date.now()]);
  } catch { dupFailed = true; }
  check('UNIQUE: reaksi sama dari warga sama ditolak', dupFailed);
  await run('INSERT INTO chat_reactions (kind, message_id, citizen_id, emoji, created_at) VALUES (?,?,?,?,?)',
    ['chat', m.id, c.id, '👍', Date.now()]);
  const n1 = await one('SELECT COUNT(*) AS n FROM chat_reactions WHERE message_id = ?', [m.id]);
  check('Emoji lain dari warga sama tetap bisa (2 reaksi)', Number(n1?.n) === 2, `n=${n1?.n}`);

  // ---------- 2. Simulasi DB live skema 76 (tabel belum ada) ----------
  await run('DROP TABLE chat_reactions');
  await run("UPDATE db_meta SET value = '76' WHERE key = 'schema_version'");
  check('Simulasi: tabel chat_reactions sudah dihapus', !(await hasReactionsTable()));
  const verSim = await one("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Simulasi: penanda skema = 76', verSim?.value === '76', `value=${verSim?.value}`);

  // initDb ulang = persis jalur boot server live.
  await initDb();
  const ver1 = await one("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Setelah initDb: schema_version = 78', ver1?.value === '78', `value=${ver1?.value}`);
  check('Setelah initDb: tabel chat_reactions ADA (migrasi jalan di DB lama)', await hasReactionsTable());
  check('Setelah initDb: indeks ada lagi', await hasReactionsIndex());
  await run('INSERT INTO chat_reactions (kind, message_id, citizen_id, emoji, created_at) VALUES (?,?,?,?,?)',
    ['chat', m.id, c.id, '🔥', Date.now()]);
  const n2 = await one('SELECT COUNT(*) AS n FROM chat_reactions WHERE message_id = ?', [m.id]);
  check('Setelah migrasi: reaksi bisa disisipkan lagi', Number(n2?.n) === 1, `n=${n2?.n}`);

  // ---------- 3. Idempotent ----------
  await initDb();
  const ver2 = await one("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Idempotent: initDb ke-3 tetap skema 77', ver2?.value === '78', `value=${ver2?.value}`);
  check('Idempotent: tabel tetap ada', await hasReactionsTable());
  const n3 = await one('SELECT COUNT(*) AS n FROM chat_reactions WHERE message_id = ?', [m.id]);
  check('Idempotent: reaksi tidak hilang (tetap 1)', Number(n3?.n) === 1, `n=${n3?.n}`);
} catch (e) {
  failed++;
  console.log(`  ✗ EXCEPTION: ${e?.message || e}`);
  console.log(e?.stack || '');
} finally {
  await closeDb();
}

console.log(`\n[migrate-chat-reactions-check] SELESAI: ${passed} lolos, ${failed} gagal`);
process.exit(failed ? 1 : 0);
