// Parlementer — tes DOM lencana PENAWARANMU di kartu penawaran pasar
// (v8.1.87, Lane 3, poles berkelanjutan).
//
// Papan pasar selama ini menampilkan semua penawaran dengan tampilan yang
// sama — penawaran sendiri tidak bisa dibedakan dari penawaran pemain lain,
// padahal tombol BELI di kartu sendiri hanya berujung tolak server
// (400 "Tidak bisa membeli penawaran sendiri"). v8.1.87 menandai kartu
// penawaran milik pemain yang sedang login:
//   (1) /api/world melaporkan versi 8.1.98;
//   (2) sumber app.js memuat penanda milik-sendiri (seller_id vs
//       ME.citizen.id) + lencana PENAWARANMU + kelas offer-mine;
//   (3) sumber CSS memuat .badge-mine + .offer-card.offer-mine;
//   (4) aset min yang disajikan server sudah segar (app.min.js memuat
//       "PENAWARANMU", style.min.css memuat ".badge-mine");
//   (5) di #/global, kartu Gandum T1 milik sendiri (termurah, 10 emas
//       ×25) menampilkan lencana PENAWARANMU + TERBAIK sekaligus,
//       berbingkai emas (.offer-mine), dan tombol BELI + MAKS + input
//       jumlahnya DINONAKTIFKAN;
//   (6) kartu Gandum T1 milik pemain lain (12 emas ×5) TIDAK berlencana
//       PENAWARANMU dan tombol BELInya tetap aktif;
//   (7) kontrol negatif identitas: dilihat sebagai pemain lain, lencana
//       berpindah — kartu yang tadi "milik orang lain" kini PENAWARANMU,
//       kartu yang tadi milik sendiri kini biasa.
// Jalankan: node test/market-offer-mine-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3598);
const DB_PATH = testDbPath('/tmp/parlementer-market-offer-mine-dom.db');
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

async function bootDom(jarFetchFn) {
  const html = await (await fetch(BASE + '/')).text();
  const htmlNoFonts = html.replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/g, '')
    .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>/g, '');
  const dom = new JSDOM(htmlNoFonts, {
    url: BASE + '/',
 // agar fetch relatif & script/style lokal dimuat dari server
    resources: 'usable',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) { window.fetch = jarFetchFn; },
  });
  const { window } = dom;
  const { document } = window;
  await new Promise((resolve) => {
    if (document.readyState === 'complete') resolve();
    else window.addEventListener('load', resolve);
    setTimeout(resolve, 5000);
  });
  await sleep(800);
  return { dom, window, document };
}

async function openCards(window, document, hash) {
  window.location.hash = hash;
  window.route();
  let rows = [];
  for (let i = 0; i < 40 && rows.length === 0; i++) { await sleep(250); rows = [...document.querySelectorAll('.board-row')]; }
  const row = rows.find((r) => r.textContent.includes('Gandum Mentah'));
  if (!row) return [];
  let cards = [];
  for (let attempt = 0; attempt < 2 && cards.length === 0; attempt++) {
    const r2 = [...document.querySelectorAll('.board-row')].find((r) => r.textContent.includes('Gandum Mentah'));
    if (!r2) break;
    r2.click();
    for (let i = 0; i < 20 && cards.length === 0; i++) {
      await sleep(250);
      cards = [...document.querySelectorAll('#offer-detail .offer-card')];
    }
  }
  return cards;
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[market-offer-mine-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'market-offer-mine-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let domA = null;
  let domB = null;
  let windowA; let docA; let windowB; let docB;

  try {
    let up = false;
    for (let i = 0; i < 120 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[market-offer-mine-dom] server tidak menyala'); process.exitCode = 1; return; }

    const world = await (await fetch(BASE + '/api/world')).json();
    check(`API /api/world: versi ${EXPECTED_VERSION}`, world.version === EXPECTED_VERSION, `version=${world.version}`);

    const jarA = makeJar();
    const jarB = makeJar();
    const regA = await jarA('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'offermine@test.local', password: 'rahasia123', username: 'offer_mine' }),
    });
    check('daftar warga A (offer_mine) berhasil', regA.status === 200, `status=${regA.status}`);
    const meA = await (await jarA('/api/me')).json();
    const regB = await jarB('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'offerother@test.local', password: 'rahasia123', username: 'offer_other' }),
    });
    check('daftar warga B (offer_other) berhasil', regB.status === 200, `status=${regB.status}`);
    const meB = await (await jarB('/api/me')).json();
    check('kedua warga punya citizen id berbeda', !!meA.citizen?.id && !!meB.citizen?.id && meA.citizen.id !== meB.citizen.id, `A=${meA.citizen?.id} B=${meB.citizen?.id}`);

    // Seed: Gandum T1 global — A termurah (10 emas ×25), B lebih mahal
    // (12 emas ×5) supaya keduanya tampil dan urutan stabil.
    const db = new DatabaseSync(DB_PATH);
    const gandumId = db.prepare("SELECT id FROM commodities WHERE name = 'Gandum Mentah'").get().id;
    const now = Date.now();
    const insOffer = db.prepare('INSERT INTO market_offers (seller_id, scope, commodity_id, tier, qty, price, created_at) VALUES (?,?,?,?,?,?,?)');
    insOffer.run(meA.citizen.id, 'global', gandumId, 1, 25, 10, now);
    insOffer.run(meB.citizen.id, 'global', gandumId, 1, 5, 12, now + 1);
    db.close();
    check('2 penawaran Gandum T1 global di-seed (A 10×25, B 12×5)', true);

    // --- Sumber + aset min segar ---
    const js = fs.readFileSync(new URL('../public/js/app.js', import.meta.url), 'utf8');
    check('sumber: kartu membandingkan seller_id dengan ME.citizen.id', js.includes('o.seller_id === ME.citizen.id'));
    check('sumber: lencana PENAWARANMU + kelas offer-mine', js.includes('PENAWARANMU') && js.includes('offer-mine'));
    const css = fs.readFileSync(new URL('../public/css/style.css', import.meta.url), 'utf8');
    check('CSS: .badge-mine + .offer-card.offer-mine ada', css.includes('.badge-mine') && css.includes('.offer-card.offer-mine'));
    const jsMin = await (await fetch(BASE + '/js/app.min.js')).text();
    check('aset sajian: app.min.js memuat PENAWARANMU (build segar)', jsMin.includes('PENAWARANMU'));
    const cssMin = await (await fetch(BASE + '/css/style.min.css')).text();
    check('aset sajian: style.min.css memuat .badge-mine (build segar)', cssMin.includes('.badge-mine'));

    // --- (5)+(6) Dilihat sebagai A ---
    ({ dom: domA, window: windowA, document: docA } = await bootDom(jarA));
    check('aplikasi tampil setelah boot sebagai A', docA.querySelector('#app').hidden === false);
    const cardsA = await openCards(windowA, docA, '#/global');
    check('dilihat A: 2 kartu Gandum tampil', cardsA.length === 2, `kartu=${cardsA.length}`);
    const ownA = cardsA.find((c) => c.textContent.includes('offer_mine'));
    const otherA = cardsA.find((c) => c.textContent.includes('offer_other'));
    check('dilihat A: kartu sendiri + kartu orang lain ketemu', !!ownA && !!otherA);
    check('kartu sendiri: lencana PENAWARANMU tampil', !!ownA?.querySelector('.badge-mine'), `teks="${ownA?.textContent.slice(0, 80)}"`);
    check('kartu sendiri: TERBAIK tetap tampil berdampingan (termurah)', !!ownA?.querySelector('.badge-best'));
    check('kartu sendiri: berbingkai emas (.offer-mine)', !!ownA?.classList.contains('offer-mine'));
    check('kartu sendiri: tombol BELI dinonaktifkan', ownA?.querySelector('[data-buy]')?.disabled === true);
    check('kartu sendiri: tombol MAKS + input jumlah dinonaktifkan', ownA?.querySelector('[data-max]')?.disabled === true && ownA?.querySelector('input[type="number"]')?.disabled === true);
    check('kartu orang lain: TANPA lencana PENAWARANMU', !otherA?.querySelector('.badge-mine'));
    check('kartu orang lain: TANPA kelas offer-mine', !otherA?.classList.contains('offer-mine'));
    check('kartu orang lain: tombol BELI tetap aktif', otherA?.querySelector('[data-buy]')?.disabled === false);

    // --- (7) Kontrol negatif: dilihat sebagai B, lencana berpindah ---
    ({ dom: domB, window: windowB, document: docB } = await bootDom(jarB));
    check('aplikasi tampil setelah boot sebagai B', docB.querySelector('#app').hidden === false);
    const cardsB = await openCards(windowB, docB, '#/global');
    check('dilihat B: 2 kartu Gandum tampil', cardsB.length === 2, `kartu=${cardsB.length}`);
    const ownB = cardsB.find((c) => c.textContent.includes('offer_other'));
    const otherB = cardsB.find((c) => c.textContent.includes('offer_mine'));
    check('dilihat B: kartu B kini PENAWARANMU', !!ownB?.querySelector('.badge-mine'));
    check('dilihat B: tombol BELI kartu B dinonaktifkan', ownB?.querySelector('[data-buy]')?.disabled === true);
    check('dilihat B: kartu A kini TANPA lencana + BELI aktif', !otherB?.querySelector('.badge-mine') && otherB?.querySelector('[data-buy]')?.disabled === false);
  } finally {
    stop();
    if (domA) domA.window.close();
    if (domB) domB.window.close();
  }

  console.log(`[market-offer-mine-dom] ${passed} lolos, ${failed} gagal`);
  if (failed) process.exitCode = 1;
}

main();
