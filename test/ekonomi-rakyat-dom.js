// Parlementer — tes DOM item Daftar Perbaikan #114 (jsdom + server sungguhan).
// Stat "Ekonomi" diganti namanya menjadi "Ekonomi Rakyat" (saran Vincent,
// cs-5, 7 Des 2026) — tampil di dua tempat:
//   (1) Kartu latih di dashboard (label i18n dash.training.eco, ID +
//       EN "People's Economy");
//   (2) Panel ATRIBUT di halaman profil sendiri.
// Yang TIDAK berubah: label grup market "Ekonomi" di tab Ekonomi/Pasar
// (bukan stat) + deskripsi gaji shift (+3%/level).
// Jalankan: node test/ekonomi-rakyat-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3576);
const DB_PATH = testDbPath('/tmp/parlementer-ekonomi-rakyat-dom.db');
const EXPECTED_VERSION = '8.1.98';
const BASE = `http://127.0.0.1:${PORT}`;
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
      window.confirm = () => true;
      window.URL.createObjectURL = () => 'blob:stub';
      window.URL.revokeObjectURL = () => {};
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

function kvLabels(document) {
  return [...document.querySelectorAll('.kv .k')].map((el) => el.textContent.trim());
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[ekonomi-rakyat-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'ekonomi-rakyat-dom-test-secret' },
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
    check('API /api/world: versi 8.1.98', world.version === EXPECTED_VERSION, `version=${world.version}`);

    const jar = makeJar();
    const r = await api(jar, '/api/auth/register', { email: 'domEko@test.local', password: 'rahasia123', username: 'warga_eko' });
    check('Daftar warga_eko (API)', r.status === 200 && r.data.ok, `status=${r.status}`);

    // --- (1) Dashboard: kartu latih berlabel "Ekonomi Rakyat" ---
    dom = await bootDom(BASE + '/#/dashboard', jar);
    let { document } = dom.window;
    const dashLabels = kvLabels(document);
    check('Dashboard: kartu latih berlabel "Ekonomi Rakyat"', dashLabels.some((t) => t.startsWith('Ekonomi Rakyat')), dashLabels.join(' | ').slice(0, 300));
    check('Dashboard: TIDAK ada lagi label stat "Ekonomi" saja', !dashLabels.some((t) => t === 'Ekonomi' || t.startsWith('Ekonomi ·')), dashLabels.join(' | ').slice(0, 300));
    const dashText = document.querySelector('#page')?.textContent || '';
    check('Dashboard: deskripsi gaji shift tetap ada (+3%/level)', dashText.includes('Gaji shift lebih besar (+3%/level)'));

    // --- (2) Profil sendiri: panel ATRIBUT berlabel "Ekonomi Rakyat" ---
    await goto(dom, '#/profile');
    ({ document } = dom.window);
    const profileLabels = kvLabels(document);
    check('Profil: panel ATRIBUT berlabel "Ekonomi Rakyat"', profileLabels.includes('Ekonomi Rakyat'), profileLabels.join(' | ').slice(0, 300));
    check('Profil: TIDAK ada lagi label "Ekonomi" saja di ATRIBUT', !profileLabels.includes('Ekonomi'), profileLabels.join(' | ').slice(0, 300));

    // --- (3) i18n: EN memakai "People's Economy" (cek teks sumber:
    // i18n.js memakai window di top-level, tidak bisa di-import Node) ---
    const i18nSrc = fs.readFileSync(ROOT + 'public/js/i18n.js', 'utf8');
    const enStart = i18nSrc.indexOf('  en: {');
    const enEco = enStart >= 0 && i18nSrc.indexOf(`'dash.training.eco': "People's Economy"`, enStart) > enStart;
    check('i18n EN: dash.training.eco = "People\'s Economy"', enEco);

    console.log(`[ekonomi-rakyat-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
    process.exitCode = failed ? 1 : 0;
  } catch (e) {
    console.log('[ekonomi-rakyat-dom] ERROR:', e?.message || e);
    process.exitCode = 1;
  } finally {
    if (dom) { try { dom.window.close(); } catch {} }
    stop();
  }
}
main();
