// Parlementer — tes token sesi hanya HS256 + CAPTCHA timing-safe (v8.1.47,
// Lane 14, server sungguhan). Membuktikan di API:
//   (1) VERSI: /api/world melaporkan 8.1.55;
//   (2) UNIT signToken (src/util.js): header token ber-algoritma HS256
//       (bukan default implisit — disematkan eksplisit di sign);
//   (3) STATIS: kedua jwt.verify di src/util.js memakai
//       `algorithms: ['HS256']` (authRequired + getUserIdFromReq) dan
//       src/captcha.js memakai timingSafeEqual — penjaga regresi;
//   (4) HTTP token PALSU ditolak 401 di GET /api/auth/me walau payload-nya
//       sah (uid + tv akun sungguhan): alg `none` (tanpa signature),
//       RS256 (kunci RSA segar — algorithm-confusion), HS384 (algoritma
//       lain dengan secret yang sama), HS256 dengan secret yang salah
//       (tanda tangan tetap ditegakkan);
//   (5) HTTP token ASLI tetap diterima 200: cookie dari login sungguhan
//       DAN Bearer dari signToken langsung (round-trip sign → verify);
//   (6) UNIT CAPTCHA (src/captcha.js): jawaban benar diterima, jawaban
//       salah ditolak, token sekali pakai (verifikasi kedua gagal).
// Yang TIDAK dibuktikan di sini (dicatat jujur): ketahanan timing
// sebenarnya dari timingSafeEqual — itu sifat implementasi, bukan perilaku
// yang bisa diamati dari luar; yang dibuktikan adalah kabelnya (fungsi
// itu dipakai) + perilaku verifikasi yang tidak berubah.
// Jalankan: flock /tmp/parl-test.lock node test/token-algorithm-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { testPort, testDbPath } from './test-env.js';

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3593);
const DB_PATH = testDbPath('/tmp/parlementer-token-algorithm-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.1.98';
const TEST_SECRET = 'token-algorithm-dom-test-secret';
const WRONG_SECRET = 'token-algorithm-dom-WRONG-secret';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

function b64url(obj) {
  return Buffer.from(JSON.stringify(obj)).toString('base64url');
}

function startServer() {
  return spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: TEST_SECRET },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

async function waitUp(server) {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(BASE + '/api/world'); if (r.ok) return true; } catch { /* belum nyala */ }
    await sleep(250);
  }
  return false;
}

function makeJar() {
  let cookie = '';
  return async (url, opts = {}) => {
    const res = await fetch(BASE + url, {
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

async function meWithToken(token) {
  const res = await fetch(BASE + '/api/auth/me', {
    headers: { Authorization: 'Bearer ' + token },
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

async function main() {
  // Impor dinamis (pola trust-proxy-dom.js): ':memory:' supaya proses tes
  // tidak menyentuh file DB apa pun saat memuat src/util.js; JWT_SECRET
  // disetel DULU ke secret yang sama dengan server supaya signToken di
  // proses tes menghasilkan token yang server terima.
  process.env.DATABASE_PATH = ':memory:';
  process.env.JWT_SECRET = TEST_SECRET;
  process.env.CAPTCHA_TEST_MODE = '1';
  const { signToken } = await import('../src/util.js');
  const { createCaptcha, verifyCaptcha } = await import('../src/captcha.js');

  // --- (2) Unit: signToken menyematkan HS256 ---
  const probe = signToken(999001, 0);
  const header = JSON.parse(Buffer.from(probe.split('.')[0], 'base64url').toString('utf8'));
  check('signToken: header alg = HS256', header.alg === 'HS256', `alg=${header.alg}`);
  check('signToken: token 3 bagian', probe.split('.').length === 3);

  // --- (3) Statis: pinning algoritma + timing-safe CAPTCHA ---
  const utilJs = fs.readFileSync(ROOT + 'src/util.js', 'utf8');
  const pinnedVerifies = (utilJs.match(/jwt\.verify\(token, JWT_SECRET, \{ algorithms: \['HS256'\] \}\)/g) || []).length;
  check("src/util.js: kedua jwt.verify memakai algorithms: ['HS256']", pinnedVerifies === 2, `ditemukan=${pinnedVerifies}`);
  check("src/util.js: signToken memakai algorithm: 'HS256'", utilJs.includes("algorithm: 'HS256'"));
  check('src/util.js: tidak ada lagi jwt.verify tanpa pinning', !/jwt\.verify\(token, JWT_SECRET\)/.test(utilJs));
  const captchaJs = fs.readFileSync(ROOT + 'src/captcha.js', 'utf8');
  check('src/captcha.js: memakai timingSafeEqual', captchaJs.includes('timingSafeEqual'));
  check('src/captcha.js: tidak lagi membandingkan hash dengan ===', !captchaJs.includes('rec.hash === hashAnswer(answer)'));

  // --- (6) Unit: CAPTCHA tetap sekali pakai + jawaban salah ditolak ---
  const c1 = createCaptcha();
  check('CAPTCHA: jawaban benar diterima', verifyCaptcha(c1.token, c1.answer) === true);
  const c2 = createCaptcha();
  check('CAPTCHA: token sekali pakai (verifikasi kedua gagal)', verifyCaptcha(c2.token, c2.answer) === true && verifyCaptcha(c2.token, c2.answer) === false);
  const c3 = createCaptcha();
  check('CAPTCHA: jawaban salah ditolak', verifyCaptcha(c3.token, 'XXXXXX') === false);
  const c4 = createCaptcha();
  check('CAPTCHA: jawaban benar tapi huruf kecil tetap diterima (normalisasi)', verifyCaptcha(c4.token, String(c4.answer).toLowerCase()) === true);

  // --- (1)+(4)+(5) Server sungguhan ---
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }
  console.log('[token-algorithm-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = startServer();
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  try {
    const up = await waitUp(server);
    check('server menyala dan /api/world merespons', up);
    if (!up) { process.exitCode = 1; return; }
    const world = await (await fetch(BASE + '/api/world')).json();
    check(`API /api/world: versi ${EXPECTED_VERSION}`, world.version === EXPECTED_VERSION, `version=${world.version}`);

    // Akun sungguhan: daftar + login (CAPTCHA_OFF=1 dari test-env.js).
    const jar = makeJar();
    let r = await api(jar, '/api/auth/register', { email: 'tokenalg@test.local', password: 'rahasia123', username: 'warga_tokenalg' });
    check('register akun tes: 200', r.status === 200, `status=${r.status} ${JSON.stringify(r.data).slice(0, 120)}`);
    const uid = r.data?.user?.id || r.data?.citizen?.user_id;
    check('register mengembalikan id user', Number.isInteger(uid), `uid=${uid}`);
    r = await api(jar, '/api/auth/login', { email: 'tokenalg@test.local', password: 'rahasia123' });
    check('login akun tes: 200', r.status === 200, `status=${r.status}`);
    r = await api(jar, '/api/auth/me', undefined, 'GET');
    check('GET /api/auth/me dengan cookie login: 200', r.status === 200, `status=${r.status}`);

    // Token HS256 asli dari signToken langsung (Bearer) — round-trip.
    const good = signToken(uid, 0);
    r = await meWithToken(good);
    check('GET /api/auth/me Bearer signToken (HS256): 200', r.status === 200, `status=${r.status}`);

    // --- (4) Token palsu: semuanya 401 walau uid + tv sah ---
    // (a) alg none — header + payload valid, signature kosong.
    const noneToken = b64url({ alg: 'none', typ: 'JWT' }) + '.' + b64url({ uid, tv: 0, exp: Math.floor(Date.now() / 1000) + 3600 }) + '.';
    r = await meWithToken(noneToken);
    check('GET /api/auth/me token alg=none: 401', r.status === 401, `status=${r.status}`);
    // (b) RS256 — kunci RSA segar (algorithm-confusion).
    const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const rsToken = jwt.sign({ uid, tv: 0 }, privateKey, { algorithm: 'RS256', expiresIn: '1h' });
    r = await meWithToken(rsToken);
    check('GET /api/auth/me token RS256: 401', r.status === 401, `status=${r.status}`);
    // (c) HS384 — secret sama, algoritma lain.
    const hs384 = jwt.sign({ uid, tv: 0 }, TEST_SECRET, { algorithm: 'HS384', expiresIn: '1h' });
    r = await meWithToken(hs384);
    check('GET /api/auth/me token HS384: 401', r.status === 401, `status=${r.status}`);
    // (d) HS256 tapi secret salah — tanda tangan tetap ditegakkan.
    const wrongSecret = jwt.sign({ uid, tv: 0 }, WRONG_SECRET, { algorithm: 'HS256', expiresIn: '1h' });
    r = await meWithToken(wrongSecret);
    check('GET /api/auth/me token HS256 secret salah: 401', r.status === 401, `status=${r.status}`);
    // (e) Tanpa token sama sekali tetap 401 (kontrol).
    const noAuth = await fetch(BASE + '/api/auth/me');
    check('GET /api/auth/me tanpa token: 401', noAuth.status === 401, `status=${noAuth.status}`);
  } catch (e) {
    console.error('[token-algorithm-dom] ERROR:', e);
    failed++;
  } finally {
    stop();
    await sleep(500);
  }

  console.log(`\n[token-algorithm-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main();
