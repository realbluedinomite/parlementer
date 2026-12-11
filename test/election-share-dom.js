// Parlementer — tes DOM persentase suara pemilu v8.1.10 (jsdom + server sungguhan).
// Lanjutan kerja Pemilu Lane 5 (v8.0.63 proyeksi kursi, v8.0.79 partisipasi
// pemilih): halaman Pemilu (#/elections) selama ini hanya menampilkan jumlah
// suara mentah per partai/kandidat — "60 suara" — pemilih tidak bisa melihat
// sekilas seberapa besar dukungan tiap peserta. Kini tiap baris menampilkan
// pangsa suaranya — "60 suara · 60%" (parlemen) dan "12 suara · 40%"
// (presiden). Total dihitung dari baris yang tampil; tanpa perubahan API.
// Membuktikan:
//   (1) Fungsi murni electionSharePct / electionShareText: 60/100 → 60;
//       1/3 → 33, 2/3 → 67 (pembulatan per baris); total 0 → null / '';
//       0 suara dari 100 → 0%; baris tak dikenal → ''; baris kandidat
//       presiden dicocokkan lewat citizen_id (bukan id baris);
//   (2) UI #/elections: pemilu parlemen OPEN (Alpha 60, Beta 40) menampilkan
//       "60 suara · 60%" + "40 suara · 40%"; CLOSED (75/25) menampilkan
//       "75 suara · 75%" + "25 suara · 25%"; pemilu presiden OPEN (12/18)
//       menampilkan "12 suara · 40%" + "18 suara · 60%"; teks "N suara",
//       proyeksi kursi "±36 kursi" dan tombol PILIH PARTAI tetap ada.
// Jalankan: node test/election-share-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3539);
const DB_PATH = testDbPath('/tmp/parlementer-election-share-dom.db');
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
      window.URL.createObjectURL = () => 'blob:stub';
      window.URL.revokeObjectURL = () => {};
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

async function main() {
  // --- (1) Fungsi murni (tanpa server) ---
  const modSrc = fs.readFileSync(new URL('../public/js/election-share.js', import.meta.url), 'utf-8');
  const mod = new Function(`${modSrc}; return { electionSharePct, electionShareText };`)();
  check('Murni: electionSharePct 60/100 → 60', mod.electionSharePct(60, 100) === 60);
  check('Murni: electionSharePct 1/3 → 33 (pembulatan)', mod.electionSharePct(1, 3) === 33);
  check('Murni: electionSharePct 2/3 → 67 (pembulatan)', mod.electionSharePct(2, 3) === 67);
  check('Murni: electionSharePct 0/100 → 0', mod.electionSharePct(0, 100) === 0);
  check('Murni: electionSharePct 100/100 → 100', mod.electionSharePct(100, 100) === 100);
  check('Murni: electionSharePct total 0 → null', mod.electionSharePct(5, 0) === null);
  check('Murni: electionShareText 60/40 → " · 60%"', mod.electionShareText([{ id: 1, votes: 60 }, { id: 2, votes: 40 }], 1) === ' · 60%');
  check('Murni: electionShareText 60/40 → " · 40%" (baris kedua)', mod.electionShareText([{ id: 1, votes: 60 }, { id: 2, votes: 40 }], 2) === ' · 40%');
  check('Murni: electionShareText 1/3 → " · 33%"', mod.electionShareText([{ id: 1, votes: 1 }, { id: 2, votes: 2 }], 1) === ' · 33%');
  check('Murni: electionShareText 2/3 → " · 67%"', mod.electionShareText([{ id: 1, votes: 1 }, { id: 2, votes: 2 }], 2) === ' · 67%');
  check('Murni: electionShareText total 0 → kosong', mod.electionShareText([{ id: 1, votes: 0 }, { id: 2, votes: 0 }], 1) === '');
  check('Murni: electionShareText baris tak dikenal → kosong', mod.electionShareText([{ id: 1, votes: 60 }], 99) === '');
  check('Murni: electionShareText daftar kosong → kosong', mod.electionShareText([], 1) === '');
  check('Murni: electionShareText kandidat presiden cocok lewat citizen_id', mod.electionShareText([{ id: 5, citizen_id: 7, votes: 12 }, { id: 6, citizen_id: 9, votes: 18 }], 7) === ' · 40%');
  check('Murni: electionShareText kandidat presiden kedua → " · 60%"', mod.electionShareText([{ id: 5, citizen_id: 7, votes: 12 }, { id: 6, citizen_id: 9, votes: 18 }], 9) === ' · 60%');

  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[election-share-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'election-share-dom-test-secret', ADMIN_BOOTSTRAP_CODE: 'election-share-dom-bootstrap' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/api/world'); up = r.ok; } catch { await sleep(250); }
    }
    check('server menyala dan /api/world merespons', up);
    if (!up) { process.exitCode = 1; return; }
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi ' + EXPECTED_VERSION, world.version === EXPECTED_VERSION, `version=${world.version}`);

    // --- (0) Dua pendiri partai + negara ---
    const jarA = makeJar(); const jarB = makeJar();
    let r = await api(jarA, '/api/auth/register', { email: 'esh-a@test.local', password: 'rahasia123', username: 'esh_a' });
    check('Daftar esh_a (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarB, '/api/auth/register', { email: 'esh-b@test.local', password: 'rahasia123', username: 'esh_b' });
    check('Daftar esh_b (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    const cidA = (await api(jarA, '/api/me', undefined, 'GET')).data.citizen.id;
    const cidB = (await api(jarB, '/api/me', undefined, 'GET')).data.citizen.id;
    {
      const db = new DatabaseSync(DB_PATH);
      db.exec('PRAGMA busy_timeout = 30000;');
      db.prepare('UPDATE citizens SET level = 10, gold = 500 WHERE id IN (?, ?)').run(cidA, cidB);
      db.prepare("UPDATE db_meta SET value = ? WHERE key = 'parliament_opens_at'").run(String(Date.now() - 1000));
      db.close();
    }
    r = await api(jarA, '/api/countries', { name: 'Negara ESH', ideology: 'Konservatisme', system: 'presidensial' });
    check('esh_a mendirikan negara (API)', r.status === 200 && !!r.data.countryId, `status=${r.status} countryId=${r.data.countryId}`);
    const countryId = r.data.countryId;
    r = await api(jarA, '/api/parties', { name: 'Partai Alpha', tag: 'ALFA', ideology: 'Progresif', type: 'open' });
    check('esh_a dirikan Partai Alpha (API)', r.status === 200 && r.data.ok && !!r.data.partyId, `status=${r.status} partyId=${r.data.partyId}`);
    const partyAlpha = r.data.partyId;
    r = await api(jarB, '/api/parties', { name: 'Partai Beta', tag: 'BETA', ideology: 'Konservatif', type: 'open' });
    check('esh_b dirikan Partai Beta (API)', r.status === 200 && r.data.ok && !!r.data.partyId, `status=${r.status} partyId=${r.data.partyId}`);
    const partyBeta = r.data.partyId;

    // --- Seed pemilu parlemen OPEN (60/40) + CLOSED (75/25) + presiden OPEN (12/18), langsung ke DB ---
    const now = Date.now();
    let openId = 0; let closedId = 0; let presId = 0;
    // (Indeks unik parsial: max 1 pemilu AKTIF per negara per jenis —
    // pendirian negara sudah membuat baris 'scheduled'; baris itu dipakai
    // ulang jadi OPEN, bukan insert baru.)
    {
      const db = new DatabaseSync(DB_PATH);
      db.exec('PRAGMA busy_timeout = 30000;');
      const sched = db.prepare("SELECT id FROM elections WHERE country_id = ? AND type = 'parliament' AND status = 'scheduled'").get(countryId);
      db.prepare("UPDATE elections SET status = 'open', opens_at = ?, closes_at = ?, created_at = ? WHERE id = ?").run(now - 3600000, now + 86400000, now - 7200000, sched.id);
      openId = Number(sched.id);
      closedId = Number(db.prepare("INSERT INTO elections (type, status, opens_at, closes_at, country_id, created_at) VALUES ('parliament','closed',?,?,?,?) RETURNING id")
        .get(now - 172800000, now - 86400000, countryId, now - 259200000).id);
      const presSched = db.prepare("SELECT id FROM elections WHERE country_id = ? AND type = 'president' AND status = 'scheduled'").get(countryId);
      if (presSched) {
        db.prepare("UPDATE elections SET status = 'open', opens_at = ?, closes_at = ?, created_at = ? WHERE id = ?").run(now - 3600000, now + 86400000, now - 3600000, presSched.id);
        presId = Number(presSched.id);
      } else {
        presId = Number(db.prepare("INSERT INTO elections (type, status, opens_at, closes_at, country_id, created_at) VALUES ('president','open',?,?,?,?) RETURNING id")
          .get(now - 3600000, now + 86400000, countryId, now - 3600000).id);
      }
      const ins = db.prepare('INSERT INTO election_candidates (election_id, citizen_id, party_id, votes) VALUES (?,?,?,?)');
      ins.run(openId, cidA, partyAlpha, 60);
      ins.run(openId, cidB, partyBeta, 40);
      ins.run(closedId, cidA, partyAlpha, 75);
      ins.run(closedId, cidB, partyBeta, 25);
      ins.run(presId, cidA, partyAlpha, 12);
      ins.run(presId, cidB, partyBeta, 18);
      db.close();
    }
    check('Seed: pemilu parlemen OPEN + CLOSED + presiden OPEN', openId > 0 && closedId > 0 && presId > 0 && new Set([openId, closedId, presId]).size === 3, `open=${openId} closed=${closedId} pres=${presId}`);

    // --- (2) API /api/elections mengembalikan suara per partai/kandidat ---
    const el = (await api(jarA, '/api/elections', undefined, 'GET')).data;
    const openEl = (el.elections || []).find((e) => e.id === openId);
    const closedEl = (el.elections || []).find((e) => e.id === closedId);
    const presEl = (el.elections || []).find((e) => e.id === presId);
    check('API: pemilu parlemen OPEN tampil di /api/elections', !!openEl, `ids=${(el.elections || []).map((e) => e.id).join(',')}`);
    check('API: pemilu parlemen CLOSED tampil di /api/elections', !!closedEl);
    check('API: pemilu presiden OPEN tampil di /api/elections', !!presEl);
    check('API: OPEN parlemen — Alpha 60 suara, Beta 40 suara',
      !!openEl && Array.isArray(openEl.parties)
      && openEl.parties.some((p) => p.id === partyAlpha && Number(p.votes) === 60)
      && openEl.parties.some((p) => p.id === partyBeta && Number(p.votes) === 40),
      `parties=${JSON.stringify(openEl?.parties)}`);
    check('API: presiden OPEN — esh_a 12 suara, esh_b 18 suara',
      !!presEl && Array.isArray(presEl.candidates)
      && presEl.candidates.some((c) => c.citizen_id === cidA && Number(c.votes) === 12)
      && presEl.candidates.some((c) => c.citizen_id === cidB && Number(c.votes) === 18),
      `candidates=${JSON.stringify(presEl?.candidates)}`);

    // --- (3) UI #/elections: pangsa suara di parlemen + presiden ---
    dom = await bootDom(BASE + '/#/elections', jarA);
    const doc = dom.window.document;
    const text = doc.body.textContent || '';
    check('UI: panel PEMILU PARLEMEN — OPEN tampil', text.includes('PEMILU PARLEMEN — OPEN'));
    check('UI: panel PEMILU PARLEMEN — CLOSED tampil', text.includes('PEMILU PARLEMEN — CLOSED'));
    check('UI: panel PEMILU PRESIDEN — OPEN tampil', text.includes('PEMILU PRESIDEN — OPEN'));
    check('UI: OPEN parlemen — Alpha "60 suara · 60%" tampil', text.includes('60 suara · 60%'), text.slice(0, 500));
    check('UI: OPEN parlemen — Beta "40 suara · 40%" tampil', text.includes('40 suara · 40%'), text.slice(0, 500));
    check('UI: CLOSED parlemen — Alpha "75 suara · 75%" tampil', text.includes('75 suara · 75%'), text.slice(0, 500));
    check('UI: CLOSED parlemen — Beta "25 suara · 25%" tampil', text.includes('25 suara · 25%'), text.slice(0, 500));
    check('UI: presiden OPEN — esh_a "12 suara · 40%" tampil', text.includes('12 suara · 40%'), text.slice(0, 500));
    check('UI: presiden OPEN — esh_b "18 suara · 60%" tampil', text.includes('18 suara · 60%'), text.slice(0, 500));
    check('UI: proyeksi kursi "±36 kursi" tetap tampil (tidak tertimpa pangsa)', text.includes('±36 kursi'));
    check('UI: tombol PILIH PARTAI tetap ada di pemilu OPEN', !!doc.querySelector('[data-pvote]'));
  } finally {
    if (dom) dom.window.close();
    stop();
    await sleep(500);
  }

  console.log(`\n[election-share-dom] ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : 0;
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
