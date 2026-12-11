// Parlementer — tes DOM catatan dirikan negara (bug #82, v8.0.82).
// Laporan pemain (Daftar Perbaikan #82): tombol 'DIRIKAN NEGARA' tidak
// muncul meski Level 10 — karena panel itu hanya dirender di cabang
// "belum bernegara" ROUTES.country; pemain yang wilayah asalnya sudah
// masuk negara TIDAK melihat tombol DAN tidak ada penjelasan.
// Membuktikan (di jsdom + server sungguhan):
//   (1) BERNEGARA: halaman Negara menampilkan catatan #found-note —
//       "Negara baru hanya bisa didirikan dari wilayah asal yang masih
//       merdeka — wilayah asalmu (X) sudah bagian dari (Negara)";
//       tombol #btn-found-country TIDAK ada;
//   (2) BELUM BERNEGARA (negara dihapus lewat DB): panel DIRIKAN NEGARA
//       tampil + tombol #btn-found-country ada + klarifikasi aturan
//       wilayah asal ("hanya bisa didirikan dari wilayah asal yang masih
//       merdeka — bila wilayah asalmu sudah bergabung ... panel ini
//       tidak tampil").
// Jalankan: node test/country-found-note-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3556);
const DB_PATH = testDbPath('/tmp/parlementer-found-note-dom.db');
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

async function bootDom(url, fetchFn) {
  const html = await (await fetch(BASE + '/')).text();
  const htmlNoFonts = html.replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/g, '')
    .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>/g, '');
  const dom = new JSDOM(htmlNoFonts, {
    url,
    resources: 'usable',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) {
      window.fetch = fetchFn;
      window.confirm = () => true;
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
const pageText = (dom) => dom.window.document.querySelector('#page')?.textContent || '';

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[country-found-note-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'found-note-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  try {
    await sleep(1200);

    const jar = makeJar();
    let r = await api(jar, '/api/auth/register', { email: 'domFound@test.local', password: 'rahasia123', username: 'warga_found' });
    check('Daftar warga_found (API)', r.status === 200 && r.data.ok);
    const me = (await api(jar, '/api/me')).data;
    const homeId = me.citizen.home_region_id;
    const homeName = me.homeRegion?.name || me.region?.name || '';
    const world = (await api(jar, '/api/world')).data;
    check('API /api/world: versi 8.1.98', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // Buka gate: 1 pesan chat global (chat-gate) + pasang avatar (photo-gate).
    r = await api(jar, '/api/chat/global', { content: 'halo dunia' });
    check('Chat-gate: 1 pesan global terkirim', r.status === 200 && r.data?.activated === true, `status=${r.status}`);
    const db0 = new DatabaseSync(DB_PATH);
    db0.prepare("UPDATE users SET avatar = 'data:image/png;base64,iVBORw0KGgo=' WHERE id = (SELECT user_id FROM citizens WHERE id = ?)").run(me.citizen.id);
    db0.close();
    const me2 = (await api(jar, '/api/me')).data;
    check('Gate terbuka: chatVerified + hasPhoto', me2.chatVerified === true && me2.hasPhoto === true, `chat=${me2.chatVerified} photo=${me2.hasPhoto}`);

    // --- (1) BERNEGARA: buat negara dari wilayah asal lewat DB ---
    const db = new DatabaseSync(DB_PATH);
    const ins = db.prepare("INSERT INTO country (name, ideology, system, founder_id, capital) VALUES ('Nusantara Raya','Konservatisme','presidensial',?, ?)").run(me.citizen.id, homeName);
    const countryId = Number(ins.lastInsertRowid);
    db.prepare('UPDATE regions SET country_id = ? WHERE id = ?').run(countryId, homeId);
    db.close();
    check('Negara Nusantara Raya dibuat dari wilayah asal (DB)', countryId > 0, `id=${countryId} home=${homeName}`);

    dom = await bootDom(BASE + '/#/country', jar);
    const { document } = dom.window;
    const note = document.querySelector('#found-note');
    check('Bernegara: catatan #found-note TAMPIL', !!note, note?.textContent?.trim().slice(0, 80) || 'tidak ada #found-note');
    check('Bernegara: catatan menyebut wilayah asal', !!note && note.textContent.includes(homeName), note?.textContent?.trim().slice(0, 120) || '');
    check('Bernegara: catatan menyebut negara (Nusantara Raya)', !!note && note.textContent.includes('Nusantara Raya'), note?.textContent?.trim().slice(0, 120) || '');
    check('Bernegara: catatan menyebut aturan wilayah merdeka', !!note && /wilayah asal yang masih merdeka/.test(note.textContent), note?.textContent?.trim().slice(0, 120) || '');
    check('Bernegara: tombol DIRIKAN NEGARA TIDAK ada', !document.querySelector('#btn-found-country'));

    // --- (2) BELUM BERNEGARA: hapus negara lewat DB, halaman dimuat ulang ---
    const db2 = new DatabaseSync(DB_PATH);
    db2.prepare('UPDATE regions SET country_id = NULL WHERE id = ?').run(homeId);
    db2.prepare('DELETE FROM country WHERE id = ?').run(countryId);
    db2.close();
    dom.window.location.hash = '#/dashboard';
    await sleep(1200);
    dom.window.location.hash = '#/country';
    await sleep(1800);
    check('Belum bernegara: panel DIRIKAN NEGARA tampil', pageText(dom).includes('DIRIKAN NEGARA'));
    check('Belum bernegara: tombol #btn-found-country ADA', !!document.querySelector('#btn-found-country'));
    check('Belum bernegara: panel menjelaskan aturan wilayah asal merdeka', pageText(dom).includes('hanya bisa didirikan dari wilayah asal yang masih merdeka'));
    check('Belum bernegara: panel menjelaskan panel hilang bila wilayah asal bernegara', pageText(dom).includes('panel ini tidak tampil di halaman ini'));
    check('Belum bernegara: catatan #found-note TIDAK ada', !document.querySelector('#found-note'));

    // --- (3) Statis: kedua teks ada di app.js ---
    const appJs = fs.readFileSync(ROOT + 'public/js/app.js', 'utf8');
    check('app.js: catatan bernegara ada (id found-note)', appJs.includes('id="found-note"'));
    check('app.js: klarifikasi panel pendirian ada', appJs.includes('panel ini tidak tampil di halaman ini'));
  } finally {
    if (dom) dom.window.close();
    stop();
  }
  console.log(`\n[country-found-note-dom] ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
