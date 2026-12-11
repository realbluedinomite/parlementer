// Parlementer — tes DOM partisipasi pemilih pemilu v8.0.95 (jsdom + server sungguhan).
// Lanjutan kerja pemilu Lane 5 (v8.0.77 proyeksi kursi): halaman Pemilu
// (#/elections) selama ini hanya menampilkan jumlah suara per partai /
// kandidat — pemilih tidak tahu berapa banyak warga yang sudah ikut
// memilih dari seluruh warga berhak pilih. Kini tiap pemilu yang sudah
// dibuka/ditutup menampilkan "N dari M warga memilih (P%)" — M = warga
// negara pemilu itu (wilayah asal di negara itu), N = warga yang sudah memberi
// suara (baris election_votes, satu baris per warga). Pemilu terjadwal
// tidak menampilkan apa-apa (belum ada yang bisa memilih).
// Membuktikan:
//   (1) Fungsi murni electionTurnoutText: open 3/5 → " · 🗳️ 3 dari 5 warga
//       memilih (60%)"; closed 2/5 → 40%; scheduled → ''; eligible 0 → '';
//       0 pemilih → "0 dari 5 warga memilih (0%)"; 1/3 → 33% (pembulatan).
//   (2) API /api/elections: pemilu OPEN voters=3 eligible=5, CLOSED
//       voters=2 eligible=5, PRESIDEN terjadwal voters=0 eligible=5.
//   (3) UI #/elections: "3 dari 5 warga memilih (60%)" di panel OPEN,
//       "2 dari 5 warga memilih (40%)" di panel CLOSED, dan frasa "warga
//       memilih" muncul TEPAT 2× (panel presiden terjadwal tidak menampilkan
//       partisipasi); tombol PILIH PARTAI tetap ada.
// Jalankan: node test/election-turnout-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3529);
const DB_PATH = testDbPath('/tmp/parlementer-election-turnout-dom.db');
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
  const modSrc = fs.readFileSync(new URL('../public/js/election-turnout.js', import.meta.url), 'utf-8');
  const mod = new Function(`${modSrc}; return { electionTurnoutText };`)();
  check('Murni: open 3/5 → " · 🗳️ 3 dari 5 warga memilih (60%)"',
    mod.electionTurnoutText({ status: 'open', voters: 3, eligible: 5 }) === ' · 🗳️ 3 dari 5 warga memilih (60%)');
  check('Murni: closed 2/5 → " · 🗳️ 2 dari 5 warga memilih (40%)"',
    mod.electionTurnoutText({ status: 'closed', voters: 2, eligible: 5 }) === ' · 🗳️ 2 dari 5 warga memilih (40%)');
  check('Murni: scheduled → kosong (belum ada yang bisa memilih)',
    mod.electionTurnoutText({ status: 'scheduled', voters: 0, eligible: 5 }) === '');
  check('Murni: eligible 0 → kosong (tidak bisa bagi nol)',
    mod.electionTurnoutText({ status: 'open', voters: 0, eligible: 0 }) === '');
  check('Murni: 0 pemilih → "0 dari 5 warga memilih (0%)"',
    mod.electionTurnoutText({ status: 'open', voters: 0, eligible: 5 }) === ' · 🗳️ 0 dari 5 warga memilih (0%)');
  check('Murni: 1/3 → 33% (pembulatan)',
    mod.electionTurnoutText({ status: 'open', voters: 1, eligible: 3 }) === ' · 🗳️ 1 dari 3 warga memilih (33%)');
  check('Murni: semua memilih → 100%',
    mod.electionTurnoutText({ status: 'closed', voters: 5, eligible: 5 }) === ' · 🗳️ 5 dari 5 warga memilih (100%)');
  check('Murni: tanpa pemilu → kosong',
    mod.electionTurnoutText(null) === '');

  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[election-turnout-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'election-turnout-dom-test-secret', ADMIN_BOOTSTRAP_CODE: 'election-turnout-dom-bootstrap' },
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

    // --- (0) Lima warga + negara + 2 partai ---
    const jars = [];
    const cids = [];
    for (let i = 0; i < 5; i++) {
      const jar = makeJar();
      jars.push(jar);
      const r = await api(jar, '/api/auth/register', { email: `et-${i}@test.local`, password: 'rahasia123', username: `et_${i}` });
      check(`Daftar et_${i} (API)`, r.status === 200 && r.data.ok, `status=${r.status}`);
      cids.push((await api(jar, '/api/me', undefined, 'GET')).data.citizen.id);
    }
    const [cidA, cidB, cidC, cidD, cidE] = cids;
    {
      const db = new DatabaseSync(DB_PATH);
      db.exec('PRAGMA busy_timeout = 30000;');
      db.prepare('UPDATE citizens SET level = 10, gold = 500 WHERE id IN (?, ?)').run(cidA, cidB);
      db.prepare("UPDATE db_meta SET value = ? WHERE key = 'parliament_opens_at'").run(String(Date.now() - 1000));
      db.close();
    }
    let r = await api(jars[0], '/api/countries', { name: 'Negara ET', ideology: 'Konservatisme', system: 'presidensial' });
    check('et_0 mendirikan negara (API)', r.status === 200 && !!r.data.countryId, `status=${r.status} countryId=${r.data.countryId}`);
    const countryId = r.data.countryId;
    r = await api(jars[0], '/api/parties', { name: 'Partai Alpha', tag: 'ALFA', ideology: 'Progresif', type: 'open' });
    check('et_0 dirikan Partai Alpha (API)', r.status === 200 && r.data.ok && !!r.data.partyId, `status=${r.status} partyId=${r.data.partyId}`);
    const partyAlpha = r.data.partyId;
    r = await api(jars[1], '/api/parties', { name: 'Partai Beta', tag: 'BETA', ideology: 'Konservatif', type: 'open' });
    check('et_1 dirikan Partai Beta (API)', r.status === 200 && r.data.ok && !!r.data.partyId, `status=${r.status} partyId=${r.data.partyId}`);
    const partyBeta = r.data.partyId;

    // --- Seed: 5 warga di negara itu; pemilu OPEN (3 pemilih) + CLOSED (2 pemilih) ---
    const now = Date.now();
    let openId = 0; let closedId = 0;
    {
      const db = new DatabaseSync(DB_PATH);
      db.exec('PRAGMA busy_timeout = 30000;');
      // Semua 5 warga jadi warga negara itu (wilayah asal = wilayah pendiri).
      const homeRegion = db.prepare('SELECT home_region_id FROM citizens WHERE id = ?').get(cidA).home_region_id;
      db.prepare('UPDATE citizens SET home_region_id = ? WHERE id IN (?,?,?,?,?)').run(homeRegion, cidA, cidB, cidC, cidD, cidE);
      const eligible = db.prepare('SELECT COUNT(*) AS n FROM citizens WHERE home_region_id IN (SELECT id FROM regions WHERE country_id = ?)').get(countryId).n;
      check('Seed: 5 warga di negara itu (eligible=5)', eligible === 5, `eligible=${eligible}`);
      // (Indeks unik parsial: max 1 pemilu parlemen AKTIF per negara —
      // pendirian negara sudah membuat 1 baris 'scheduled'; baris itu
      // dipakai ulang jadi OPEN, bukan insert baru.)
      const sched = db.prepare("SELECT id FROM elections WHERE country_id = ? AND type = 'parliament' AND status = 'scheduled'").get(countryId);
      db.prepare("UPDATE elections SET status = 'open', opens_at = ?, closes_at = ?, created_at = ? WHERE id = ?").run(now - 3600000, now + 86400000, now - 7200000, sched.id);
      openId = Number(sched.id);
      closedId = Number(db.prepare("INSERT INTO elections (type, status, opens_at, closes_at, country_id, created_at) VALUES ('parliament','closed',?,?,?,?) RETURNING id")
        .get(now - 172800000, now - 86400000, countryId, now - 259200000).id);
      const ins = db.prepare('INSERT INTO election_candidates (election_id, citizen_id, party_id, votes) VALUES (?,?,?,?)');
      ins.run(openId, cidA, partyAlpha, 60);
      ins.run(openId, cidB, partyBeta, 40);
      ins.run(closedId, cidA, partyAlpha, 75);
      ins.run(closedId, cidB, partyBeta, 25);
      const vote = db.prepare('INSERT INTO election_votes (election_id, citizen_id, candidate_id, party_id, ip) VALUES (?,?,NULL,?,?)');
      vote.run(openId, cidA, partyAlpha, '127.0.0.1');
      vote.run(openId, cidB, partyBeta, '127.0.0.2');
      vote.run(openId, cidC, partyAlpha, '127.0.0.3');
      vote.run(closedId, cidA, partyAlpha, '127.0.0.1');
      vote.run(closedId, cidB, partyBeta, '127.0.0.2');
      db.close();
    }
    check('Seed: pemilu OPEN + CLOSED + suara per warga', openId > 0 && closedId > 0 && openId !== closedId, `open=${openId} closed=${closedId}`);

    // --- (2) API /api/elections mengembalikan voters + eligible ---
    const el = (await api(jars[0], '/api/elections', undefined, 'GET')).data;
    const openEl = (el.elections || []).find((e) => e.id === openId);
    const closedEl = (el.elections || []).find((e) => e.id === closedId);
    const schedPres = (el.elections || []).find((e) => e.type === 'president' && e.status === 'scheduled');
    check('API: pemilu OPEN tampil di /api/elections', !!openEl, `ids=${(el.elections || []).map((e) => e.id).join(',')}`);
    check('API: pemilu CLOSED tampil di /api/elections', !!closedEl);
    check('API: OPEN — voters=3, eligible=5',
      !!openEl && openEl.voters === 3 && openEl.eligible === 5,
      `voters=${openEl?.voters} eligible=${openEl?.eligible}`);
    check('API: CLOSED — voters=2, eligible=5',
      !!closedEl && closedEl.voters === 2 && closedEl.eligible === 5,
      `voters=${closedEl?.voters} eligible=${closedEl?.eligible}`);
    check('API: PRESIDEN terjadwal — voters=0, eligible=5',
      !!schedPres && schedPres.voters === 0 && schedPres.eligible === 5,
      `voters=${schedPres?.voters} eligible=${schedPres?.eligible}`);

    // --- (3) UI #/elections: partisipasi di OPEN + CLOSED, bukan di terjadwal ---
    // UI dibuka sebagai et_3 (cidD): warga negara yang BELUM memilih di
    // pemilu OPEN — jars[0] (cidA) sudah memberi suara, jadi tombol
    // PILIH PARTAI memang tidak tampil untuknya (myVote terisi).
    dom = await bootDom(BASE + '/#/elections', jars[3]);
    const doc = dom.window.document;
    const text = doc.body.textContent || '';
    check('UI: panel PEMILU PARLEMEN — OPEN tampil', text.includes('PEMILU PARLEMEN — OPEN'), text.slice(0, 300));
    check('UI: panel PEMILU PARLEMEN — CLOSED tampil', text.includes('PEMILU PARLEMEN — CLOSED'), text.slice(0, 300));
    check('UI: OPEN — "3 dari 5 warga memilih (60%)" tampil', text.includes('3 dari 5 warga memilih (60%)'), text.slice(0, 600));
    check('UI: CLOSED — "2 dari 5 warga memilih (40%)" tampil', text.includes('2 dari 5 warga memilih (40%)'), text.slice(0, 600));
    check('UI: frasa "warga memilih" muncul TEPAT 2× (terjadwal tidak tampil)',
      (text.match(/warga memilih/g) || []).length === 2, `jumlah=${(text.match(/warga memilih/g) || []).length}`);
    check('UI: tombol PILIH PARTAI tetap ada di pemilu OPEN', !!doc.querySelector('[data-pvote]'));
  } finally {
    if (dom) dom.window.close();
    stop();
    await sleep(500);
  }

  console.log(`\n[election-turnout-dom] ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : 0;
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
