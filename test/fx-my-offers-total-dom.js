// Parlementer — tes DOM VALAS: total nilai penawaran di PENAWARANKU (v8.1.74).
// Cerminan v8.1.68 di PENAWARANKU Pasar: tiap baris penawaran valas milik
// sendiri kini menampilkan total nilai sisa (harga/emas × sisa emas),
// supaya harga satuan tidak dikira total dana yang terkunci:
//   (1) /api/fx mengembalikan penawaran milik sendiri (mine) apa adanya.
//   (2) UI #/fx: panel PENAWARANKU menampilkan baris Jual dengan harga
//       /emas, sisa 3/5 emas, DAN "Total:" = harga × sisa (20 × 3).
//       Angka tampil dalam mata uang daerah (kurs acak per wilayah), jadi
//       bandingkan total dengan harga satuan dari baris yang sama
//       (rasio = sisa), bukan angka mentah.
// Jalankan: node test/fx-my-offers-total-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3566);
const DB_PATH = testDbPath('/tmp/parlementer-fx-my-offers-total-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.1.98';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

// Cookie jar per pemain (node fetch tidak menyimpan cookie sendiri).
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
  const res = await jar(path, body === undefined && !method ? undefined : { method: method || 'POST', headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

async function bootDom(url, jarFetchFn) {
  const html = await (await fetch(BASE + '/')).text();
  const htmlNoFonts = html.replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/g, '')
    .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>\s*/g, '');
  const dom = new JSDOM(htmlNoFonts, {
    url,
    resources: 'usable',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) {
      window.fetch = jarFetchFn;
      window.confirm = () => true;
      window.URL.createObjectURL = () => 'blob:stub';
      window.URL.revokeObjectURL = () => {};
      window.Image = class {
        constructor() { this.width = 800; this.height = 600; this._src = ''; }
        set src(v) {
          this._src = v;
          setTimeout(() => { if (typeof this.onload === 'function') this.onload(); }, 0);
        }
        get src() { return this._src; }
      };
      window.HTMLCanvasElement.prototype.getContext = function () {
        return { drawImage() {} };
      };
      window.HTMLCanvasElement.prototype.toDataURL = function () {
        return 'data:image/jpeg;base64,' + 'x'.repeat(100);
      };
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

async function goto(dom, hash) {
  dom.window.location.hash = hash;
  dom.window.route();
  await sleep(1300);
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[fx-my-offers-total-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'fx-my-offers-total-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;

  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[fx-my-offers-total-dom] server tidak menyala'); failed++; return; }
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.1.98', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // --- Daftarkan 1 pemain, seed 1 penawaran valas miliknya ---
    const jar = makeJar();
    let r = await api(jar, '/api/auth/register', { email: 'penjual@fxtotal.local', password: 'rahasia123', username: 'penjual_fxtotal' });
    check('Daftar penjual_fxtotal (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    const me = (await api(jar, '/api/me', undefined, 'GET')).data;
    // Jual 20 USD/emas, total 5 emas, sudah terisi 2 -> sisa 3, total sisa 60 USD.
    const db = new DatabaseSync(DB_PATH);
    db.exec('PRAGMA busy_timeout = 30000;');
    const now = Date.now();
    db.prepare('INSERT INTO fx_offers (citizen_id, direction, price, qty_gold, qty_filled, expires_at, created_at) VALUES (?,?,?,?,?,?,?)')
      .run(me.citizen.id, 'sell', 20, 5, 2, now + 3600000, now);
    db.close();

    // --- (1) API: mine membawa penawaran itu apa adanya ---
    const fx = (await api(jar, '/api/fx', undefined, 'GET')).data;
    const mine = (fx.mine || [])[0] || {};
    check('API /api/fx: mine berisi 1 penawaran jual 20 USD, 5 emas, terisi 2',
      (fx.mine || []).length === 1 && mine.direction === 'sell' && mine.price === 20
      && mine.qty_gold === 5 && mine.qty_filled === 2,
      `mine=${JSON.stringify(fx.mine)}`);

    // --- (2) UI #/fx: PENAWARANKU menampilkan harga + sisa + Total ---
    dom = await bootDom(BASE + '/#/fx', jar);
    await goto(dom, '#/fx');
    const parseId = (s) => Number(String(s).replace(/\./g, '').replace(',', '.'));
    const minePanel = [...dom.window.document.querySelectorAll('.panel')]
      .find((p) => p.querySelector('h3')?.textContent.includes('PENAWARANKU'));
    const mineText = minePanel?.textContent || '';
    const unitM = mineText.match(/Jual ·\s*([\d.,]+)/);
    const totalM = mineText.match(/Total:\s*([\d.,]+)/);
    check('PENAWARANKU: panel tampil + baris Jual menyebut harga /emas dan sisa 3/5 emas',
      !!minePanel && !!unitM && mineText.includes('3/5 emas'), mineText.slice(0, 140));
    check('PENAWARANKU: Total = harga/emas × sisa 3 (60 USD dalam mata uang daerah)',
      !!unitM && !!totalM
      && Math.abs(parseId(totalM[1]) - parseId(unitM[1]) * 3) < parseId(unitM[1]) * 0.005,
      `satuan=${unitM?.[1]} total=${totalM?.[1]}`);
    dom.window.close(); dom = null;
  } finally {
    if (dom) dom.window.close();
    stop();
  }
  console.log(`\n[fx-my-offers-total-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error('[fx-my-offers-total-dom] ERROR:', e); process.exit(1); });
