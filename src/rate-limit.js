// Rate limit berbasis database (Tahap 2, audit §4.3).
// Disimpan di tabel rate_limits agar konsisten antar instance serverless
// (rate limit in-memory di app.js hanya berlaku per instance). Pola:
// INSERT baris jendela bila belum ada (di luar tx, abaikan bentrok), lalu
// tx() + SELECT ... FOR UPDATE + update kondisional — dua request paralel
// pada kunci yang sama ter-serialisasi, jadi hitungan tidak pernah lolos.
import { run, tx, forUpdate } from './db.js';

// Cek + tambah hitungan untuk `key` dalam jendela `windowMs`.
// Mengembalikan { allowed, count, retryAfterSec, resetSec }. Jendela
// dihitung dari epoch (bukan sliding window) — cukup untuk membatasi
// pendaftaran massal & grant admin. Bila ditolak, retryAfterSec = detik
// sampai jendela berikutnya (untuk header Retry-After, RFC 9110
// §10.2.3) — minimal 1. resetSec = detik epoch saat jendela berakhir
// (untuk header X-RateLimit-Reset, draft IETF rate-limit).
export async function checkRateLimit(key, max, windowMs) {
  const now = Date.now();
  const windowStart = Math.floor(now / windowMs) * windowMs;
  const retryAfterSec = Math.max(1, Math.ceil((windowStart + windowMs - now) / 1000));
  const resetSec = Math.floor((windowStart + windowMs) / 1000);
  try {
    await run('INSERT INTO rate_limits (key, count, window_start) VALUES (?,?,?) RETURNING key', [key, 0, windowStart]);
  } catch { /* baris sudah ada (balapan insert) — lanjut ke tx */ }
  return tx(async (t) => {
    const row = await t.one(forUpdate('SELECT * FROM rate_limits WHERE key = ?'), [key]);
    if (!row) return { allowed: true, count: 0, resetSec };
    if (Number(row.window_start) !== windowStart) {
      await t.run('UPDATE rate_limits SET count = 1, window_start = ? WHERE key = ?', [windowStart, key]);
      return { allowed: true, count: 1, resetSec };
    }
    if (Number(row.count) >= max) return { allowed: false, count: Number(row.count), retryAfterSec, resetSec };
    await t.run('UPDATE rate_limits SET count = count + 1 WHERE key = ?', [key]);
    return { allowed: true, count: Number(row.count) + 1, resetSec };
  });
}


// Middleware Express: keyFn(req) mengembalikan kunci (atau null = lewati).
// Bila DB error, fail-open (log saja) agar gangguan DB tidak memblokir
// semua pemain; batas tetap ditegakkan saat DB sehat.
export function dbRateLimit({ keyFn, max, windowMs, message }) {
  return async (req, res, next) => {
    let key = null;
    try { key = keyFn(req); } catch { /* abaikan */ }
    if (!key) return next();
    try {
      const r = await checkRateLimit(key, max, windowMs);
      // Header X-RateLimit-* (v8.1.08, poles backend Lane 1): klien tahu
      // sisa jatah + kapan jendela reset TANPA menunggu 429 — berguna
      // saat login gagal beruntun ("Terlalu banyak percobaan") dan saat
      // badai reconnect pasca-deploy. Limit = max limiter ini, Remaining
      // = max - count (0 bila sudah habis), Reset = detik epoch akhir
      // jendela (draft IETF rate-limit). Dipasang di SEMUA respons yang
      // lewat limiter ini — yang lolos maupun yang ditolak 429 — supaya
      // klien bisa mundur teratur sebelum kena batas. Hanya rute yang
      // memakai dbRateLimit (auth, register, forgot-password, ganti
      // password, push) yang membawa header ini; /api lain tidak.
      if (Number.isFinite(r.resetSec)) {
        res.setHeader('X-RateLimit-Limit', String(max));
        res.setHeader('X-RateLimit-Remaining', String(Math.max(0, max - (r.count || 0))));
        res.setHeader('X-RateLimit-Reset', String(r.resetSec));
      }
      if (!r.allowed) {
        // Header Retry-After (v8.0.44): klien tahu kapan boleh mencoba lagi
        // tanpa menebak — penting saat badai reconnect pasca-deploy, supaya
        // klien mundur teratur alih-alih menghantam server tiap detik.
        res.setHeader('Retry-After', String(r.retryAfterSec ?? 60));
        // Badan 429 ikut membawa requestId (v8.1.39, poles backend Lane 1):
        // standar yang sama dengan error handler pusat — 400/413/404/500
        // sudah membawa requestId sejak v8.1.10, tapi penolakan limiter ini
        // masih { error } polos, jadi laporan "saya kena 429" tidak bisa
        // dilacak ke baris log. req.requestId sudah terisi (middleware /api/
        // terdaftar sebelum limiter ini).
        const body = { error: message || 'Terlalu banyak percobaan. Coba lagi nanti.' };
        if (req.requestId) body.requestId = req.requestId;
        return res.status(429).json(body);
      }
    } catch (e) {
      console.error('[rate-limit] gagal:', e.message);
    }
    next();
  };
}
