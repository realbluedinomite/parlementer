// Parlementer — tes regresi gelar di header (bug 9 Des 2026, bos).
// Gelar "DEVELOPER" akun PARLEMENTER tiba-tiba tidak terlihat di header
// padahal datanya masih ada (profil + kartu admin tetap menampilkan
// "GELAR: DEVELOPER", log admin tanpa entri title/title_remove).
// Penyebab: tema gelap emas v8.0.0 (4 Des 2026) memberi .hud-name
// `-webkit-text-fill-color: transparent` (teks nama gradasi emas lewat
// background-clip: text). Properti itu DIWARISI .title-tag di dalamnya,
// dan `color: #241a02` pada .title-tag TIDAK bisa mengalahkannya di
// Blink/WebKit — teks gelar jadi transparan, hanya pill emas kosong
// yang tampak (persis screenshot HP bos: "PARLEMENTER ◆" + pill kosong).
// Perbaikan: .title-tag menetapkan `-webkit-text-fill-color: #241a02`
// sendiri (sama dengan color-nya), jadi gelar terbaca di header maupun
// di mana pun .title-tag berada.
// Tes ini membuktikan di jsdom + style.css sungguhan:
//   (1) .title-tag di dalam .hud-name: fill-color gelap tidak transparan.
//   (2) .title-tag tetap pill emas (latar gradasi + color gelap).
//   (3) .hud-name tetap teks gradasi emas (perbaikan tidak merusak nama).
//   (4) Aturan .title-tag di style.css memuat -webkit-text-fill-color,
//       dan override tema tidak mengembalikannya ke transparent.
// Jalankan: node test/hud-title-tag-dom.js
import fs from 'node:fs';
import pkg from 'jsdom';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const CSS_PATH = ROOT + 'public/css/style.css';

let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

async function main() {
  const css = fs.readFileSync(CSS_PATH, 'utf8');

  // (4) Aturan statis di style.css.
  const baseRule = (css.match(/\.title-tag\s*\{[^}]*\}/) || [''])[0];
  check('Aturan .title-tag memuat -webkit-text-fill-color: #241a02',
    baseRule.includes('-webkit-text-fill-color: #241a02'), baseRule.slice(0, 120));
  check('Aturan .title-tag TIDAK memuat text-fill-color: transparent',
    !/text-fill-color:\s*transparent/.test(baseRule));
  // Override tema .title-tag (blok Chrome) hanya menyetel background /
  // color / border — tidak boleh mengembalikan fill transparan.
  const themeRules = [...css.matchAll(/\.title-tag\s*\{[^}]*\}/g)].map((m) => m[0]);
  check('Tidak ada aturan .title-tag yang memakai text-fill-color: transparent',
    themeRules.every((r) => !/text-fill-color:\s*transparent/.test(r)), `${themeRules.length} aturan .title-tag`);

  // (1)-(3) Gaya terhitung di jsdom dengan style.css sungguhan.
  const dom = new JSDOM(
    '<!doctype html><html><head><style>' + css + '</style></head><body>'
    + '<div class="hud-name">PARLEMENTER ◆ <span class="title-tag">DEVELOPER</span></div>'
    + '</body></html>',
    { pretendToBeVisual: true },
  );
  const { window } = dom;
  try {
    const tag = window.document.querySelector('.title-tag');
    const csTag = window.getComputedStyle(tag);
    const fill = csTag.getPropertyValue('-webkit-text-fill-color');
    check('Gelar di header: -webkit-text-fill-color TIDAK transparan',
      fill && fill !== 'rgba(0, 0, 0, 0)' && fill !== 'transparent', `fill=${fill}`);
    check('Gelar di header: fill-color = warna teks gelap #241a02',
      fill === 'rgb(36, 26, 2)', `fill=${fill}`);
    check('Gelar tetap pill emas (latar gradasi kuning)',
      (csTag.backgroundImage || '').includes('linear-gradient'), csTag.backgroundImage.slice(0, 50));
    check('Gelar tetap color gelap #241a02',
      csTag.color === 'rgb(36, 26, 2)', `color=${csTag.color}`);

    const name = window.document.querySelector('.hud-name');
    const csName = window.getComputedStyle(name);
    check('Nama header tetap teks gradasi emas (bukan perbaikan yang menghapus tema)',
      (csName.getPropertyValue('-webkit-background-clip') || '').includes('text')
      && csName.getPropertyValue('-webkit-text-fill-color') === 'rgba(0, 0, 0, 0)',
      `clip=${csName.getPropertyValue('-webkit-background-clip')}`);
  } finally {
    window.close();
  }

  console.log(`\n[hud-title-tag-dom] ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
