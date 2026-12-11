// Parlementer — tes DOM label nav bawah di HP 360px (DP #127).
// Membuktikan (di jsdom + server sungguhan):
//   (1) BUG DP #127 (Vincent, cs-5): label nav bawah MENEMPEL di HP 360px —
//       .bn-label sebelumnya tanpa aturan CSS apa pun, label satu kata
//       (PEKERJAAN, DASHBOARD) meluber keluar dari slot ~59px tiap tab dan
//       menempel ke label tetangga saat font fallback lebih lebar dari
//       Roboto Condensed. Kini label satu baris + ellipsis;
//   (2) di layar sempit <=400px label mengecil (10px, tanpa letter-spacing)
//       + ikon lebih ramping supaya label terpanjang tetap muat utuh;
//   (3) regresi: 6 tombol tetap ter-render (5 tab + Menu) dengan label
//       lengkap, dan aturan lama (display:flex di <=899px) tidak berubah;
//   (4) VERSI: /api/world melaporkan 8.1.32.
// Jalankan: TEST_LANE=8 node test/bottom-nav-360-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3497);
const DB_PATH = testDbPath('/tmp/parlementer-bottom-nav-360-dom.db');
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
async function api(jar, path, body) {
  const res = await jar(path, body === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

async function bootDom(url, jarFetchFn) {
  const html = await (await fetch(BASE + '/')).text();
  const htmlNoFonts = html.replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/g, '')
    .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>/g, '');
  const dom = new JSDOM(htmlNoFonts, {
    url,
    resources: 'usable',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) { window.fetch = jarFetchFn; },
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
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[bottom-nav-360-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'bottom-nav-360-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  try {
    // Tunggu server siap (boot bisa >1,2 dtk saat VM sibuk — pola sama
    // seperti bottom-nav-dom.js).
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/api/world'); up = r.ok; } catch { await sleep(250); }
    }
    check('server menyala dan /api/world merespons', up);
    if (!up) return;

    // (4) Versi dulu (tanpa login).
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.1.98', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // (1)+(2) CSS statis di style.css (sumber) + style.min.css (yang dimuat).
    const css = fs.readFileSync(new URL('../public/css/style.css', import.meta.url), 'utf8');
    const minCss = fs.readFileSync(new URL('../public/css/style.min.css', import.meta.url), 'utf8');
    const labelRule = css.match(/\.bottom-nav-item\s+\.bn-label\s*\{([^}]*)\}/);
    check('CSS: ada aturan .bottom-nav-item .bn-label (sebelumnya tidak ada)',
      !!labelRule);
    check('CSS: .bn-label satu baris (white-space: nowrap)',
      !!labelRule && /white-space:\s*nowrap/.test(labelRule[1]));
    check('CSS: .bn-label tidak meluber (overflow: hidden)',
      !!labelRule && /overflow:\s*hidden/.test(labelRule[1]));
    check('CSS: .bn-label terpotong rapi (text-overflow: ellipsis)',
      !!labelRule && /text-overflow:\s*ellipsis/.test(labelRule[1]));
    check('CSS: .bn-label selebar slot tab (max-width: 100%)',
      !!labelRule && /max-width:\s*100%/.test(labelRule[1]));
    const narrow = css.match(/@media\s*\(max-width:\s*400px\)\s*\{([\s\S]*?)\n\}/);
    check('CSS: ada blok @media (max-width: 400px) untuk HP 360px', !!narrow);
    check('CSS: di <=400px label mengecil jadi 10px',
      !!narrow && /\.bottom-nav-item\s*\{[^}]*font-size:\s*10px/.test(narrow[1]));
    check('CSS: di <=400px letter-spacing label dihapus (0)',
      !!narrow && /\.bottom-nav-item\s*\{[^}]*letter-spacing:\s*0/.test(narrow[1]));
    check('CSS: di <=400px ikon lebih ramping (.bn-ico padding 2px 5px)',
      !!narrow && /\.bottom-nav\s+\.bn-ico\s*\{[^}]*padding:\s*2px 5px/.test(narrow[1]));
    check('CSS minified: aturan .bn-label ikut ter-build ke style.min.css',
      /\.bn-label\{[^}]*white-space:nowrap[^}]*text-overflow:ellipsis/.test(minCss));
    check('CSS minified: blok 400px ikut ter-build ke style.min.css',
      /400px\)\{\.bottom-nav-item\{font-size:10px/.test(minCss));

    // (3) Regresi: aturan lama di blok <=899px tidak berubah.
    const mobileBlock = css.match(/@media\s*\(max-width:\s*899px\)\s*\{([\s\S]*?)\n\}/);
    check('CSS: di <=899px .bottom-nav tetap display:flex',
      !!mobileBlock && /\.bottom-nav\s*\{[^}]*display:\s*flex/.test(mobileBlock[1]));

    // --- DOM: boot di dashboard ---
    const jar = makeJar();
    const r = await api(jar, '/api/auth/register', { email: 'domNav360@test.local', password: 'rahasia123', username: 'warga_nav360' });
    check('Daftar warga_nav360 (API)', r.status === 200 && r.data.ok);
    dom = await bootDom(BASE + '/#/dashboard', jar);
    const { document } = dom.window;

    const tabs = [...document.querySelectorAll('#bottom-nav .bottom-nav-item')];
    check('Bar berisi 6 tombol (5 tab + Menu)', tabs.length === 6, `tombol=${tabs.length}`);
    const labels = tabs.map((b) => b.querySelector('.bn-label')?.textContent.trim() || '');
    check('Tiap tab punya .bn-label dengan teks lengkap (tidak terpotong di DOM)',
      labels.join(',') === 'Dashboard,Pekerjaan,Ekonomi,Obrolan,Profil,Menu', `label=${labels.join(',')}`);
    // Label terpanjang (PEKERJAAN, 9 huruf) adalah yang dulu menempel.
    check('Label terpanjang PEKERJAAN tetap utuh di DOM', labels.includes('Pekerjaan'));
    const cs = dom.window.getComputedStyle(tabs[0].querySelector('.bn-label'));
    // Catatan jsdom: aturan .bn-label tinggal di dalam @media (max-width:
    // 899px) dan viewport jsdom default 1024px — media query tidak cocok,
    // jadi getComputedStyle mengembalikan nilai awal (normal/visible/clip),
    // BUKAN kegagalan CSS. Karena itu verifikasi lewat CSSOM: aturan harus
    // ada di stylesheet yang dimuat halaman, lengkap dengan deklarasinya.
    const findBnLabelRule = () => {
      for (const sheet of document.styleSheets) {
        const walk = (rules) => {
          for (const rule of rules) {
            if (rule.selectorText === '.bottom-nav-item .bn-label') return rule;
            if (rule.cssRules) { const hit = walk(rule.cssRules); if (hit) return hit; }
          }
          return null;
        };
        try { const hit = walk(sheet.cssRules); if (hit) return hit; } catch {}
      }
      return null;
    };
    const bnRule = findBnLabelRule();
    check('CSSOM: aturan .bn-label ada di stylesheet yang dimuat halaman', !!bnRule);
    check('CSSOM: .bn-label white-space nowrap', bnRule?.style.whiteSpace === 'nowrap', `white-space=${bnRule?.style.whiteSpace}`);
    check('CSSOM: .bn-label overflow hidden', bnRule?.style.overflow === 'hidden', `overflow=${bnRule?.style.overflow}`);
    check('CSSOM: .bn-label text-overflow ellipsis', bnRule?.style.textOverflow === 'ellipsis', `text-overflow=${bnRule?.style.textOverflow}`);
    void cs;
  } finally {
    if (dom) dom.window.close();
    stop();
  }
  console.log(`\n[bottom-nav-360-dom] ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
