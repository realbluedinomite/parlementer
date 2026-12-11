// Parlementer — cek migrasi kolom account_devices.ua_label (label perangkat,
// v8.1.94 → skema 78).
// Dijalankan sebagai proses terpisah dengan DATABASE_PATH menunjuk file scratch baru:
//   DATABASE_PATH=/tmp/parlementer-device-label-migrate.db node test/migrate-device-label-check.mjs
// Pola bug live 4 Des 2026 (laporan Vincent, #bug-reports 12:28 WIB —
// PR #23 menambah kolom tanpa menaikkan SCHEMA_VERSION, DB live tidak
// pernah dimigrasi, endpoint 500): tes ini mensimulasikan DB live lama
// (skema 77, kolom belum ada — keadaan live v8.1.93) lalu initDb ulang:
//   1. DB segar → skema 78, kolom ua_label ada.
//   2. DROP COLUMN ua_label + penanda skema 77 → initDb ulang → skema 78,
//      kolom ada lagi (inilah yang gagal sebelum perbaikan: initDb jalur
//      cepat melewatkan migrasi, kolom tetap tidak ada).
//   3. Idempotent: initDb ulang lagi tidak mengubah apa-apa.
// Keluar 0 bila semua cek lolos, 1 bila ada yang gagal.
import { initDb, one, run, sql, closeDb } from '../src/db.js';

let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

async function hasUaLabel() {
  const cols = await sql('PRAGMA table_info(account_devices)');
  return cols.some((c) => c.name === 'ua_label');
}

try {
  // ---------- 1. DB segar ----------
  await initDb();
  const ver0 = await one("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('DB segar: schema_version = 78', ver0?.value === '78', `value=${ver0?.value}`);
  check('DB segar: kolom ua_label ada', await hasUaLabel());

  // ---------- 2. Simulasi DB live v8.1.93 (skema 77, kolom belum ada) ----------
  await run('ALTER TABLE account_devices DROP COLUMN ua_label');
  await run("UPDATE db_meta SET value = '77' WHERE key = 'schema_version'");
  check('Simulasi: kolom ua_label sudah dihapus', !(await hasUaLabel()));
  const verSim = await one("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Simulasi: penanda skema = 77', verSim?.value === '77', `value=${verSim?.value}`);

  // initDb ulang = persis jalur boot server live.
  await initDb();
  const ver1 = await one("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Setelah initDb: schema_version = 78', ver1?.value === '78', `value=${ver1?.value}`);
  check('Setelah initDb: kolom ua_label ADA (migrasi jalan di DB lama)', await hasUaLabel());

  // ---------- 3. Idempotent ----------
  await initDb();
  const ver2 = await one("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Idempotent: initDb ke-3 tetap skema 77', ver2?.value === '78', `value=${ver2?.value}`);
  check('Idempotent: kolom ua_label tetap ada', await hasUaLabel());
} catch (e) {
  failed++;
  console.log(`  ✗ EXCEPTION: ${e?.message || e}`);
  console.log(e?.stack || '');
} finally {
  await closeDb();
}

console.log(`\n[migrate-device-label-check] SELESAI: ${passed} lolos, ${failed} gagal`);
process.exit(failed ? 1 : 0);
