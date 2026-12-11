// Parlementer — tes X-Forwarded-For hanya dari proxy tepercaya (v8.1.38,
// Lane 14, server sungguhan + aplikasi Express mini). Membuktikan:
//   (1) VERSI: /api/world melaporkan 8.1.44;
//   (2) UNIT isTrustedProxyIp (src/util.js): loopback + privat = tepercaya,
//       publik / link-local / kosong = TIDAK tepercaya;
//   (3) KABEL: src/app.js memakai isTrustedProxyIp sebagai `trust proxy`
//       Express (bukan lagi angka 1) — statis, penjaga regresi;
//   (4) MINI-APP: dari peer loopback, X-Forwarded-For tetap dihormati
//       (satu nilai → nilai itu; rantai → entri TERAKHIR, yaitu yang
//       ditambahkan nginx — jadi header palsu dari klien di depan nginx
//       tidak pernah menang); tanpa XFF, req.ip = IP socket (127.0.0.1);
//   (5) REGRESI server sungguhan: limiter CAPTCHA tetap berkunci per IP
//       XFF (10× dari IP_A 200, ke-11 429; IP_B tetap 200) — fungsi trust
//       baru tidak merusak perilaku di belakang proxy yang sudah ada.
// Yang TIDAK bisa dibuktikan dari loopback (dan dicatat jujur di sini):
// peer publik yang menulis XFF palsu langsung ke port Node — kasus itu
// ditutup oleh cek unit (2): isTrustedProxyIp mengembalikan false untuk
// IP publik, dan proxy-addr (yang dipakai Express) memanggil persis
// fungsi itu untuk memutuskan apakah XFF boleh dipakai. Bila suatu hari
// ada antarmuka non-loopback untuk menguji peer publik, tambahkan cek
// integrasi di sini.
// Jalankan: flock /tmp/parl-test.lock node test/trust-proxy-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import express from 'express';
import { testPort, testDbPath } from './test-env.js';
// isTrustedProxyIp TIDAK diimpor statis: ia tinggal di src/util.js yang
// menarik src/db.js, dan impor db.js membuka SQLite kecuali DATABASE_PATH
// disetel — jadi impor dilakukan dinamis di main() sesudah DATABASE_PATH
// diarahkan ke ':memory:' (tanpa file; server sungguhan di bawah tetap
// memakai DATABASE_PATH-nya sendiri lewat env spawn).

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3579);
const MINI_PORT = testPort(3580);
const DB_PATH = testDbPath('/tmp/parlementer-trust-proxy-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const MINI_BASE = `http://127.0.0.1:${MINI_PORT}`;
const EXPECTED_VERSION = '8.1.98';
// IP TEST-NET-3 (203.0.113.0/24, RFC 5737) — pola yang sama seperti
// bot-defense-2-dom.js dan captcha-rate-limit-dom.js.
const IP_A = '203.0.113.221';
const IP_B = '203.0.113.222';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

function startServer() {
  return spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'trust-proxy-dom-test-secret' },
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

async function getCaptcha(ip) {
  const res = await fetch(BASE + '/api/auth/captcha', { headers: { 'X-Forwarded-For': ip } });
  return { status: res.status };
}

async function main() {
  // Impor dinamis (lihat catatan di atas): ':memory:' supaya proses tes
  // tidak menyentuh file DB apa pun saat memuat src/util.js.
  process.env.DATABASE_PATH = ':memory:';
  const { isTrustedProxyIp } = await import('../src/util.js');

  // --- (2) Unit: isTrustedProxyIp ---
  for (const ip of ['127.0.0.1', '127.0.0.2', '127.255.255.255', '::1', '::ffff:127.0.0.1', '::ffff:127.9.9.9']) {
    check(`isTrustedProxyIp('${ip}') = true (loopback)`, isTrustedProxyIp(ip) === true);
  }
  for (const ip of ['10.0.0.5', '10.255.255.255', '172.16.0.1', '172.31.255.255', '192.168.0.1', '192.168.255.255', '::ffff:10.1.2.3', 'fc00::1', 'fd12:3456::1']) {
    check(`isTrustedProxyIp('${ip}') = true (privat)`, isTrustedProxyIp(ip) === true);
  }
  for (const ip of ['8.8.8.8', '1.1.1.1', '203.0.113.5', '::ffff:8.8.8.8', '172.15.0.1', '172.32.0.1', '169.254.1.1', '::ffff:203.0.113.9']) {
    check(`isTrustedProxyIp('${ip}') = false (publik/link-local)`, isTrustedProxyIp(ip) === false);
  }
  for (const ip of ['', null, undefined, 'unknown', 'bukan-ip']) {
    check(`isTrustedProxyIp(${JSON.stringify(ip)}) = false`, isTrustedProxyIp(ip) === false);
  }

  // --- (3) Kabel: app.js memakai fungsi trust, bukan angka 1 ---
  const appJs = fs.readFileSync(ROOT + 'src/app.js', 'utf8');
  check('src/app.js: trust proxy = isTrustedProxyIp', appJs.includes("app.set('trust proxy', isTrustedProxyIp)"));
  check('src/app.js: tidak lagi trust proxy 1', !appJs.includes("app.set('trust proxy', 1)"));
  check('src/app.js: impor isTrustedProxyIp dari util.js', appJs.includes('isTrustedProxyIp') && appJs.includes("from './util.js'"));
  const utilJs = fs.readFileSync(ROOT + 'src/util.js', 'utf8');
  check('src/util.js: mengekspor isTrustedProxyIp', utilJs.includes('export function isTrustedProxyIp'));

  // --- (4) Mini-app Express: perilaku req.ip lewat trust function ---
  const mini = express();
  mini.set('trust proxy', isTrustedProxyIp);
  mini.get('/whoami', (req, res) => res.json({ ip: req.ip }));
  const miniServer = await new Promise((resolve) => {
    const s = mini.listen(MINI_PORT, () => resolve(s));
  });
  try {
    const spoof = await (await fetch(MINI_BASE + '/whoami', { headers: { 'X-Forwarded-For': IP_A } })).json();
    check('Mini-app peer loopback: XFF dihormati', spoof.ip === IP_A, `ip=${spoof.ip}`);
    const chain = await (await fetch(MINI_BASE + '/whoami', { headers: { 'X-Forwarded-For': '203.0.113.50, 198.51.100.7' } })).json();
    check('Mini-app rantai XFF: entri terakhir (tambahan nginx) yang menang', chain.ip === '198.51.100.7', `ip=${chain.ip}`);
    const noXff = await (await fetch(MINI_BASE + '/whoami')).json();
    // Node dapat melaporkan socket loopback sebagai ::ffff:127.0.0.1
    // (IPv4-mapped IPv6) — normalisasi awalan itu seperti isTrustedProxyIp.
    check('Mini-app tanpa XFF: req.ip = IP socket', String(noXff.ip).replace(/^::ffff:/, '') === '127.0.0.1', `ip=${noXff.ip}`);
  } finally {
    await new Promise((resolve) => miniServer.close(resolve));
  }

  // --- (1)+(5) Server sungguhan: versi + limiter CAPTCHA per IP XFF ---
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }
  console.log('[trust-proxy-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = startServer();
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  try {
    const up = await waitUp(server);
    check('server menyala dan /api/world merespons', up);
    if (!up) { process.exitCode = 1; return; }
    const world = await (await fetch(BASE + '/api/world')).json();
    check(`API /api/world: versi ${EXPECTED_VERSION}`, world.version === EXPECTED_VERSION, `version=${world.version}`);

    let okCount = 0;
    for (let i = 1; i <= 10; i++) {
      const r = await getCaptcha(IP_A);
      if (r.status === 200) okCount++;
      else check(`Captcha #${i} dari IP_A: 200`, false, `status=${r.status}`);
    }
    check('10 captcha pertama dari IP_A: 200 (XFF dihormati server)', okCount === 10, `ok=${okCount}`);
    const blocked = await getCaptcha(IP_A);
    check('Captcha ke-11 dari IP_A: 429', blocked.status === 429, `status=${blocked.status}`);
    const other = await getCaptcha(IP_B);
    check('IP_B (belum pakai jatah): 200', other.status === 200, `status=${other.status}`);
  } catch (e) {
    console.error('[trust-proxy-dom] ERROR:', e);
    failed++;
  } finally {
    stop();
    await sleep(500);
  }

  console.log(`\n[trust-proxy-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main();
