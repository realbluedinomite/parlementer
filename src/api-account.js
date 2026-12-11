// Parlementer — ganti email & password dari Pengaturan (v7.0.84).
// Perintah pemilik 3 Des 2026 20:02 WIB ("tambahkan mode ganti email dan
// password di menu (prioritas)") — menutup item Daftar Perbaikan #92
// (FITUR GANTI PASSWORD, dari cs-18 setanbajingan PL-002209 + tiket
// JonMoxley PL-002279) dan menambah ganti email yang selama ini tidak ada.
// Sebelum ini pemain yang lupa/ingin ganti password HANYA bisa lewat alur
// "Lupa Password" yang butuh persetujuan admin (api-password-reset.js);
// ganti email sama sekali tidak ada jalurnya.
//   POST /api/auth/change-password { current_password, password, password_confirm? }
//   POST /api/auth/change-email { email, current_password }
//   GET /api/auth/devices?deviceId=... — daftar perangkat yang pernah login
//     (v8.1.88, Lane 14 — pelengkap notifikasi perangkat baru v8.1.82).
//   POST /api/auth/logout-other-devices { current_password } — cabut sesi di
//     semua perangkat lain, sesi saat ini diterbitkan ulang (v8.1.88, Lane 14).
// Semua endpoint HARUS login (authRequired). Yang mengubah keamanan akun
// (ganti password, ganti email, keluar dari perangkat lain) HARUS
// menyertakan password saat ini — supaya sesi yang tertinggal di HP orang
// lain tidak bisa membajak akun hanya karena pemain sedang login. Ganti password mencabut semua
// sesi lain (token_version naik, sesi saat ini diterbitkan ulang); ganti
// email tidak mencabut sesi (token tidak berisi email). Validasi sama
// dengan register/reset: password baru 6–72 karakter (bcrypt memotong di
// atas 72 byte), email format valid + unik (lowercase). Dibatasi 10
// percobaan / 10 menit / akun (DB-backed) supaya password saat ini tidak
// bisa ditebak brute-force.
//   Jejak audit (v8.1.75, Lane 14): perubahan email/password yang BERHASIL
// dicatat di admin_actions + pemilik akun diberi notifikasi in-game —
// sebelumnya ganti email diam-diam mengganti alamat pemulihan akun tanpa
// jejak apa pun (salah ketik = akun tak bisa dipulihkan; sesi yang tahu
// password bisa membajak email tanpa ketahuan). Audit fail-open: kegagalan
// pencatatan tidak boleh menggagalkan perubahan yang sudah sah.
import { sql, one, run } from './db.js';
import { authRequired, isValidEmail, signToken, cookieOptions, COOKIE_NAME } from './util.js';
import { dbRateLimit } from './rate-limit.js';
import { hashPassword, verifyPassword } from './bcrypt-pool.js';
import { isCommonPassword, COMMON_PASSWORD_ERROR } from './common-passwords.js';
import { normalizeDevice } from './api-antiganda.js';
import { UNKNOWN_DEVICE_LABEL } from './api-antiganda.js';
import { notify } from './api-civic.js';

const MAX_PASSWORD_BYTES = 72; // bcrypt memotong password di atas 72 byte

// Jejak audit perubahan akun (v8.1.75, Lane 14): satu baris admin_actions
// (admin_id = target_id = pemilik akun — aksi mandiri, bukan aksi admin)
// + notifikasi in-game ke pemilik akun. Fail-open: audit tidak pernah
// menggagalkan perubahan yang sudah sah; kegagalan hanya dicatat ke log.
async function auditAccountChange(userId, action, detail, notifTitle, notifContent) {
  try {
    await run(
      'INSERT INTO admin_actions (admin_id, target_id, action, detail, created_at) VALUES (?,?,?,?,?) RETURNING id',
      [userId, userId, action, detail, Date.now()]);
    const citizen = await one('SELECT id FROM citizens WHERE user_id = ?', [userId]);
    if (citizen) await notify(citizen.id, 'ADMIN', notifTitle, notifContent);
  } catch (e) { console.error('[account-change] audit gagal:', e.message); }
}

export function registerAccount(app) {
  const r = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

  // 10 percobaan / 10 menit / akun — cukup untuk salah ketik, terlalu
  // sedikit untuk menebak password saat ini secara brute-force.
  const changeRateLimit = dbRateLimit({
    keyFn: (req) => 'account-change:' + (req.userId || 'unknown'),
    max: 10,
    windowMs: 10 * 60 * 1000,
    message: 'Terlalu banyak percobaan. Coba lagi beberapa menit lagi.',
  });

  // ---------- Pemain: ganti password ----------
  // POST /api/auth/change-password { current_password, password, password_confirm? }
  app.post('/api/auth/change-password', authRequired, changeRateLimit, r(async (req, res) => {
    const current = req.body?.current_password;
    const password = req.body?.password;
    const confirm = req.body?.password_confirm;
    if (!current || typeof current !== 'string') return res.status(400).json({ error: 'Password saat ini wajib diisi.' });
    if (!password || password.length < 6) return res.status(400).json({ error: 'Password baru minimal 6 karakter.' });
    if (Buffer.byteLength(password, 'utf8') > MAX_PASSWORD_BYTES) return res.status(400).json({ error: 'Password baru maksimal 72 karakter.' });
    if (confirm !== undefined && confirm !== password) return res.status(400).json({ error: 'Konfirmasi password tidak sama.' });
    // Kata sandi umum ditolak server (v8.0.58, Lane 14 — daftar yang sama
    // dengan meter klien, src/common-passwords.js).
    if (isCommonPassword(password)) return res.status(400).json({ error: COMMON_PASSWORD_ERROR });
    const user = await one('SELECT id, pass_hash, token_version FROM users WHERE id = ?', [req.userId]);
    if (!user) return res.status(404).json({ error: 'Akun tidak ditemukan.' });
    if (!await verifyPassword(current, user.pass_hash)) return res.status(400).json({ error: 'Password saat ini salah.' });
    if (await verifyPassword(password, user.pass_hash)) return res.status(400).json({ error: 'Password baru sama dengan password lama.' });
    const hash = await hashPassword(password);
    const newTv = (user.token_version || 0) + 1;
    await run('UPDATE users SET pass_hash = ?, pw_reset_required = 0, token_version = ? WHERE id = ?',
      [hash, newTv, user.id]);
    res.cookie(COOKIE_NAME, signToken(user.id, newTv), cookieOptions());
    // Jejak audit + beri tahu pemilik akun (v8.1.75, Lane 14).
    await auditAccountChange(user.id, 'change-password', 'Ganti password dari Pengaturan',
      'Password Berhasil Diubah',
      'Password akunmu baru saja diubah dari Pengaturan. Bila bukan kamu yang mengubahnya, segera hubungi admin.');
    res.json({ ok: true });
  }));

  // ---------- Pemain: ganti email ----------
  // POST /api/auth/change-email { email, current_password }
  app.post('/api/auth/change-email', authRequired, changeRateLimit, r(async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const current = req.body?.current_password;
    if (!isValidEmail(email)) return res.status(400).json({ error: 'Format email tidak valid.' });
    if (!current || typeof current !== 'string') return res.status(400).json({ error: 'Password saat ini wajib diisi.' });
    const user = await one('SELECT id, email, pass_hash FROM users WHERE id = ?', [req.userId]);
    if (!user) return res.status(404).json({ error: 'Akun tidak ditemukan.' });
    if (!await verifyPassword(current, user.pass_hash)) return res.status(400).json({ error: 'Password saat ini salah.' });
    if (email === user.email) return res.status(400).json({ error: 'Email baru sama dengan email saat ini.' });
    const taken = await one('SELECT id FROM users WHERE email = ?', [email]);
    if (taken) return res.status(400).json({ error: 'Email ini sudah dipakai akun lain.' });
    const oldEmail = user.email;
    await run('UPDATE users SET email = ? WHERE id = ?', [email, user.id]);
    // Jejak audit + beri tahu pemilik akun (v8.1.75, Lane 14): alamat lama
    // tercatat supaya salah ketik masih bisa dilacak admin.
    await auditAccountChange(user.id, 'change-email', `Email diubah dari ${oldEmail} ke ${email}`,
      'Email Akun Berubah',
      `Email akunmu berubah menjadi ${email}. Bila bukan kamu yang mengubahnya, segera hubungi admin.`);
    res.json({ ok: true, email });
  }));

  // ---------- Pemain: daftar perangkat yang pernah login ----------
  // GET /api/auth/devices?deviceId=... (v8.1.88, Lane 14 — pelengkap
  // pemberitahuan perangkat baru v8.1.82: pemain kini bisa MELIHAT perangkat
  // apa saja yang pernah login ke akunnya, bukan hanya diberi tahu saat ada
  // yang baru). Baris diambil dari account_devices (satu baris per
  // (akun, device_id), diisi saat registrasi/login). device_id ditampilkan
  // terpotong (8 karakter pertama) — cukup untuk membedakan perangkat,
  // tanpa memamerkan UUID penuh di layar. is_current menandai perangkat
  // yang sedang dipakai (deviceId dari query, divalidasi seperti di login).
  // Label perangkat (v8.1.94): ua_label dari User-Agent saat login
  // ("Chrome di Windows") — baris lama (sebelum skema 77) berlabel kosong
  // dan dikembalikan sebagai "Perangkat tidak dikenal". Hanya data akun
  // sendiri — authRequired + filter user_id.
  app.get('/api/auth/devices', authRequired, r(async (req, res) => {
    const current = normalizeDevice({ deviceId: req.query?.deviceId }).deviceId;
    const rows = await sql(
      `SELECT device_id, device_fp, ip, ua_label, first_seen_at, last_seen_at
       FROM account_devices WHERE user_id = ? ORDER BY last_seen_at DESC`, [req.userId]);
    res.json({
      ok: true,
      devices: (rows || []).map((d) => ({
        device: String(d.device_id || '').slice(0, 8),
        label: (String(d.ua_label || '').trim() || UNKNOWN_DEVICE_LABEL),
        ip: d.ip || '',
        first_seen_at: Number(d.first_seen_at || 0),
        last_seen_at: Number(d.last_seen_at || 0),
        is_current: !!current && d.device_id === current,
      })),
    });
  }));

  // ---------- Pemain: keluar dari semua perangkat lain ----------
  // POST /api/auth/logout-other-devices { current_password } (v8.1.88,
  // Lane 14): mencabut sesi di SEMUA perangkat lain tanpa ganti password —
  // tindak lanjut alami setelah notifikasi \"Login dari Perangkat Baru\"
  // (v8.1.82). Pola sama seperti ganti password: token_version naik (token
  // lama di perangkat lain ditolak authRequired) lalu sesi saat ini
  // diterbitkan ulang (cookie baru dengan token_version baru) supaya
  // perangkat ini tetap login. Password saat ini WAJIB — tanpa itu, sesi
  // curian yang masih valid bisa mengunci pemilik asli keluar dari
  // akunnya sendiri. Dibatasi limiter yang sama dengan ganti akun (10
  // percobaan / 10 menit / akun) supaya password tidak bisa ditebak
  // brute-force. Jejak audit + notifikasi seperti ganti password/email.
  app.post('/api/auth/logout-other-devices', authRequired, changeRateLimit, r(async (req, res) => {
    const current = req.body?.current_password;
    if (!current || typeof current !== 'string') return res.status(400).json({ error: 'Password saat ini wajib diisi.' });
    const user = await one('SELECT id, pass_hash, token_version FROM users WHERE id = ?', [req.userId]);
    if (!user) return res.status(404).json({ error: 'Akun tidak ditemukan.' });
    if (!await verifyPassword(current, user.pass_hash)) return res.status(400).json({ error: 'Password saat ini salah.' });
    const newTv = (user.token_version || 0) + 1;
    await run('UPDATE users SET token_version = ? WHERE id = ?', [newTv, user.id]);
    res.cookie(COOKIE_NAME, signToken(user.id, newTv), cookieOptions());
    // Jejak audit + beri tahu pemilik akun (pola v8.1.75).
    await auditAccountChange(user.id, 'logout-other-devices', 'Keluar dari semua perangkat lain dari Pengaturan',
      'Perangkat Lain Dikeluarkan',
      'Semua perangkat lain sudah dikeluarkan dari akunmu. Bila bukan kamu yang melakukannya, segera ganti password dan hubungi admin.');
    res.json({ ok: true });
  }));
}
