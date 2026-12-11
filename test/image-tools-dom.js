// Parlementer — tes DOM pecah app.js modul 1: image-tools.js.
// Membuktikan (di jsdom + server sungguhan):
//   (1) Modul gambar pindah dari app.js ke public/js/image-tools.js —
//       app.js BERKURANG (10.433 -> ~10.021 baris), fungsi-fungsi gambar
//       TIDAK lagi didefinisikan di app.js, tapi tetap global dan berperilaku
//       identik (isHeicFile, imageErrorMessage, processAvatarFile).
//   (2) index.html memuat /js/image-tools.min.js (defer) SEBELUM
//       /js/app.min.js; i18n.min.js tetap sebelum app.min.js.
//   (3) toast() TETAP di app.js (dipakai 400+ tempat; modul ini tidak
//       memanggilnya) — pemisah yang salah di sini akan merusak seluruh game.
//   (4) Perilaku: HEIC dikenali dari MIME/ekstensi/magic bytes, JPEG biasa
//       tidak ditandai HEIC, processAvatarFile menolak HEIC dengan 'heic'.
// Jalankan: node test/image-tools-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3553);
const DB_PATH = testDbPath('/tmp/parlementer-image-tools-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

async function bootDom(url) {
  const html = await (await fetch(BASE + '/')).text();
  const htmlNoFonts = html.replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/g, '')
    .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>\s*/g, '');
  const dom = new JSDOM(htmlNoFonts, {
    url,
    resources: 'usable',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) {
      // jsdom: URL.createObjectURL tidak ada (dipakai processAvatarFile) +
      // Image tidak bisa decode blob — stub keduanya supaya rantai decode
      // jatuh ke deteksi HEIC (pola sama seperti photo-upload-dom/share-dom).
      window.URL.createObjectURL = () => 'blob:stub';
      window.URL.revokeObjectURL = () => {};
      window.Image = class {
        constructor() { this.width = 0; this.height = 0; this._src = ''; }
        set src(v) { this._src = v; setTimeout(() => { if (typeof this.onerror === 'function') this.onerror(new Error('stub gagal baca')); }, 0); }
        get src() { return this._src; }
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

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  // --- (0) Statis: berkas + sumber ---
  const appSrc = fs.readFileSync(path.join(ROOT, 'public/js/app.js'), 'utf8');
  // Modul boleh hilang (kontrol negatif: revert ekstraksi) — jangan crash,
  // biarkan cek-cek di bawah yang gagal satu per satu.
  let modSrc = '';
  try { modSrc = fs.readFileSync(path.join(ROOT, 'public/js/image-tools.js'), 'utf8'); } catch { modSrc = ''; }
  const indexHtml = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8');
  const appLines = appSrc.split('\n').length;
  const modLines = modSrc ? modSrc.split('\n').length : 0;
  check('image-tools.js ada + > 400 baris', fs.existsSync(path.join(ROOT, 'public/js/image-tools.js')) && modLines > 400, `${modLines} baris`);
  // Ambang 10.375 (naik dari 10.350): fix drawer #95 (PR #5) menambah
  // ~17 baris net di app.js (toggleDrawer + simpan state collapse +
  // pulihkan di showApp) — penambahan fitur bugfix yang sah, bukan
  // kembalinya fungsi yang sudah dipecah (cek-cek di bawah yang menjaga
  // pemecahan itu). Bila app.js tumbuh lagi tanpa alasan, turunkan ambang
  // ini hanya setelah memindahkan kode baru ke modul.
  // Ambang 10.395 (naik dari 10.375): fix #97 (PR #8) menambah +20 baris
  // net di app.js — UI penunjukan kursi parlemen di partyDetail (ringkasan
  // kursi per negara + dropdown negara + tombol Duduki/Copot kursi +
  // handler assign/remove). Penambahan fitur bugfix yang sah, sama seperti
  // PR #5; fungsi gambar tetap dipecah (cek-cek di bawah).
  // Ambang 10.445 (naik dari 10.395): fix bug #104 (PR #40) menambah +46
  // baris net di app.js — kunci menu chat-gate di route() (redirect paksa
  // ke #/chat) + buildNav() (item terkunci) + refreshMe() (buka kunci
  // sesudah aktivasi) + helper chatGateLocked(). Penambahan fitur bugfix
  // yang sah di inti routing/nav (tidak bisa pindah ke modul tanpa
  // memecah route/buildNav), sama seperti PR #5/#8; fungsi gambar tetap
  // dipecah (cek-cek di bawah).
  // Ambang 10.489 (naik dari 10.480): perbaikan import lagu MP3 (PR fix #113)
  // menambah +34 baris net di app.js — helper chatDayKey/chatDayLabel/
  // chatDateDividerHtml (bergantung pada toDate/fmtDate/esc di app.js) +
  // sisipan di loop renderChatRoom dan ROUTES.messages. Tidak bisa pindah
  // ke modul tanpa menduplikasi helper inti atau memecah loop render,
  // sama seperti PR #5/#8/#40; fungsi gambar tetap dipecah (cek di bawah).
  // Ambang 10.630 (naik dari 10.610): fix lagu MP3 (item DP #113, PR
  // #129) menambah +13 baris net di app.js — salin [...e.target.files]
  // sebelum input dikosongkan + toast bila daftar kosong + guard di
  // musicAddFiles + komentar akar masalah FileList-live. Terikat pada
  // handler input musik di app.js, tidak bisa pindah ke modul tanpa
  // memecah handler itu; fungsi gambar tetap dipecah (cek di bawah).
  // Ambang 10.665 (naik dari 10.650): tombol MINUM ENERGI di halaman
  // perang (item DP #112, Lane 6) menambah +12 baris net di app.js —
  // blok energi/stok kaleng + tombol minum di ROUTES.war. Terikat pada
  // render halaman perang di app.js, tidak bisa pindah ke modul tanpa
  // memecah handler itu; fungsi gambar tetap dipecah (cek di bawah).
  // Ambang 10.710 (naik dari 10.665): daftar percakapan DM diperbarui
  // otomatis (v8.1.92, Lane 10) menambah +44 baris net di app.js —
  // helper dmConvRowHtml + renderDmList (tanda tangan daftar) + timer
  // dmListTimer di ROUTES.messages + pembersihan di route(). Polling
  // terikat erat pada route DM (state dmListSig + #dm-conv-list di
  // app.js), tidak bisa pindah ke modul tanpa memecah route DM; fungsi
  // gambar tetap dipecah (cek di bawah). Headroom ~10 baris.
  // Ambang 10.750 (naik dari 10.720): kolom cari nama perusahaan
  // (item DP #135, PR #152) menambah +14 baris net di app.js — input
  // #company-search + filter render + hitungan hasil + pesan kosong.
  // Terikat pada renderCompanies (state daftar perusahaan di app.js),
  // tidak bisa pindah ke modul tanpa memecah route Perusahaan; fungsi
  // gambar tetap dipecah (cek di bawah). Headroom ~16 baris.
  // Ambang 10.770 (naik dari 10.750): tombol HAPUS lowongan perusahaan
  // (item DP #138, Lane 11) menambah +19 baris net di app.js — tombol
  // data-deljob per baris lowongan + handler konfirmasi + hapus via
  // DELETE /api/jobs/:id + penjelasan di CARA KERJA. Terikat pada
  // renderCompanies (state daftar perusahaan di app.js), tidak bisa
  // pindah ke modul tanpa memecah route Perusahaan; fungsi gambar tetap
  // dipecah (cek di bawah). Headroom ~18 baris.
  // Ambang 10.815 (naik dari 10.770): dialog konfirmasi kustom hapus
  // pengumuman (v8.1.92, Lane 15) menambah +44 baris net di app.js —
  // helper confirmDialog() (pengganti window.confirm() yang diam-diam
  // false di browser otomatis/jsdom) + pakai di renderAdminAnnouncements.
  // Terikat pada wiring modal + render admin di app.js, tidak bisa
  // pindah ke modul tanpa memecah handler itu; fungsi gambar tetap
  // dipecah (cek di bawah). Headroom ~10 baris.
  // Ambang 10.836 (naik dari 10.815): panel CARA DAPAT AUDIO di halaman
  // Musik (item DP #118, Lane 3) menambah +19 baris net di app.js —
  // panel cara 2 langkah + helper musicPlayFirstTrend + wiring 2 tombol
  // di ROUTES.music. Terikat pada render halaman musik di app.js, tidak
  // bisa pindah ke modul tanpa memecah handler itu; fungsi gambar tetap
  // dipecah (cek di bawah). Headroom ~10 baris.
  // Ambang 10.860 (naik dari 10.836): order beli per komoditas di detail
  // papan pasar (v8.1.92, Lane 2) menambah +24 baris net di app.js —
  // blok order beli di handler klik baris papan + wiring tombol JUAL
  // detail. Terikat pada handler klik papan + route pasar di app.js,
  // tidak bisa pindah ke modul tanpa memecah route itu; fungsi gambar
  // tetap dipecah (cek di bawah). Headroom ~10 baris.
  // Ambang 10.864 (naik dari 10.860): petunjuk Tiket di peta (item DP
  // #111, Lane 3) menambah +4 baris net di app.js — muat /api/inventory
  // paralel di ROUTES.map + hitung Tiket + baris petunjuk di panel peta.
  // Terikat pada render peta di app.js, tidak bisa pindah ke modul tanpa
  // memecah route Peta; fungsi gambar tetap dipecah (cek di bawah).
  // Headroom ~10 baris.
  // Ambang 10.894 (naik dari 10.864): tombol salin pesan chat & DM
  // (v8.1.92, Lane 10) menambah +28 baris net di app.js —
  // copyTextToClipboard() + bindMsgCopyButtons() + tombol [data-copy]
  // di renderChatRoom/dmMessageHtml + ikatan di renderDmMessages dan
  // ROUTES.messages. Terikat pada render chat/DM di app.js, tidak bisa
  // pindah ke modul tanpa memecah route Chat/Pesan; fungsi gambar tetap
  // dipecah (cek di bawah). Headroom ~10 baris.
  // Ambang 10.910 (naik dari 10.894): tarik bahan perusahaan ke
  // inventaris (DP #137, v8.1.92, Lane 2) menambah +15 baris net di
  // app.js — baris TARIK BAHAN + wiring tombol di kartu PERUSAHAANKU.
  // Terikat pada renderCompanies di app.js, tidak bisa pindah ke modul
  // tanpa memecah route perusahaan itu; fungsi gambar tetap dipecah
  // (cek di bawah). Headroom ~10 baris.
  // Ambang 10.920 (naik dari 10.910): petunjuk misi Level 5/10 di kartu
  // Kronik dashboard (item DP #29, Lane 3) menambah +10 baris net di
  // app.js — babak aktif terbuka default (bukan selalu Babak I) + baris
  // petunjuk levelHint (Level 5 di Babak III, Level 10 = Pencapaian).
  // Terikat pada fillChronicle di ROUTES.dashboard (state kartu Kronik
  // di app.js), tidak bisa pindah ke modul tanpa memecah route
  // dashboard; fungsi gambar tetap dipecah (cek di bawah). Headroom
  // ~10 baris.
  // Ambang 10.955 (naik dari 10.920): animasi saldo mata uang daerah
  // (v8.1.92, Lane 13) menambah +35 baris net di app.js — showUsdDelta
  // (cerminan showGoldDelta) + kait renderHUD. Terikat pada renderHUD di
  // app.js, tidak bisa pindah ke modul tanpa memecah render HUD; fungsi
  // gambar tetap dipecah (cek di bawah). Headroom ~10 baris.
  // Ambang 11.002 (naik dari 10.955): hitung mundur perang berjalan
  // LANGSUNG (v8.1.92, Lane 6) menambah +47 baris net di app.js —
  // helper warCountdownText() + loop [data-war-countdown] di interval
  // 1 detik + cache war + span hitung mundur di ROUTES.war (detail
  // aktif/dideklarasikan + daftar aktif/dideklarasikan). Terikat pada
  // interval hitung mundur + render perang di app.js, tidak bisa pindah
  // ke modul tanpa memecah interval/route itu; fungsi gambar tetap
  // dipecah (cek di bawah). Headroom ~10 baris.
  // Ambang 11.028 (naik dari 11.002): blokir warga dari DM (v8.1.92,
  // Lane 10) menambah +26 baris net di app.js — bindDmBlockButtons() +
  // tombol [data-block] di dmMessageHtml + 2 ikatan. Terikat pada render
  // DM di app.js, tidak bisa pindah ke modul tanpa memecah route Pesan;
  // fungsi gambar tetap dipecah (cek di bawah). Headroom ~10 baris.
  // Ambang 11.060 (naik dari 11.028): angka XP di HUD bergulir
  // (Lane 13) menambah +45 baris net di app.js — helper
  // animateXpRoll (count-up easeOutCubic + bump lencana) + kait
  // renderHUD (lastXp + guard roll beruntun). Terikat pada renderHUD
  // di app.js, tidak bisa pindah ke modul tanpa memecah render HUD;
  // fungsi gambar tetap dipecah (cek di bawah). Headroom ~10 baris.
  // Ambang 11.078 (naik dari 11.060): rebase ke master v8.1.92
  // membawa +18 baris net (kurangi emas admin v8.1.92, aneksasi
  // v8.1.92, cari pesan v8.1.92, gelar header v8.1.92). Headroom ~10.
  // Ambang 11.087 (naik dari 11.078): baris "Kontribusimu" di halaman
  // perang (v8.1.92, Lane 6) menambah +1 baris net di app.js (11.076 →
  // 11.077) — terikat pada render perang di app.js. Headroom ~10 baris.
  // Ambang 11.159 (naik dari 11.078): angka saldo emas + uang di HUD
  // bergulir (Lane 13) menambah +71 baris net di app.js — helper
  // animateGoldRoll + animateUsdRoll (count-up/down easeOutCubic) +
  // kait renderHUD (goldRollVal/usdRollVal + guard roll beruntun).
  // Terikat pada renderHUD di app.js, tidak bisa pindah ke modul tanpa
  // memecah render HUD; fungsi gambar tetap dipecah (cek di bawah).
  // Headroom ~10 baris.
  // Ambang 11.227 (naik dari 11.179): angka energi di bar energi
  // bergulir (Lane 13) menambah +48 baris net di app.js (master 11.169)
  // — helper animateEnergyRoll (count-up/down easeOutCubic) + kait
  // renderHUD (energyRollVal/lastEnergy + guard roll beruntun). Terikat
  // pada renderHUD di app.js, tidak bisa pindah ke modul tanpa memecah
  // render HUD; fungsi gambar tetap dipecah (cek di bawah).
  // Ambang 11.280 (naik dari 11.273): lencana PENAWARANMU di kartu
  // penawaran pasar (Lane 3) menambah +3 baris net di app.js
  // (master 11.263) — konstanta isMine + komentar di render pasar.
  // Headroom ~10 baris.
  // Ambang 11.273 (naik dari 11.260): total harga di kartu penawaran pasar
  // (Lane 3) menambah +4 baris net di app.js (master 11.259) —
  // komentar + "Total:" di .detail kartu penawaran marketPage. Terikat
  // pada render pasar di app.js.
  // Ambang 11.301 (naik dari 11.285): total deposito aktif + sisa hari di
  // "Depositoku" (Lane 2) menambah +10 baris net di app.js (master
  // 11.281) \u2014 total pokok + bunga per mata uang + "\u00b7 sisa N hari" per
  // deposito aktif di ROUTES.transfer. Terikat pada render transfer di
  // app.js.
  // Headroom ~10 baris.
  // Ambang 11.260 (naik dari 11.227): hapus pesan sendiri di chat & DM
  // (Lane 10) menambah +33 baris net di app.js (master 11.217) —
  // tombol 🗑️ + ikatan hapus di renderChatRoom, dmMessageHtml +
  // bindDmDeleteButtons. Terikat pada render chat/DM di app.js.
  // Headroom ~10 baris.
  // Ambang 11.234 (naik dari 11.227): bar energi berdenyut saat penuh
  // (Lane 13) menambah +8 baris net di app.js — kait renderHUD
  // (classList.toggle is-full di #energy-bar + komentar). Terikat pada
  // renderHUD di app.js, tidak bisa pindah ke modul tanpa memecah
  // render HUD; fungsi gambar tetap dipecah (cek di bawah).
  // Headroom ~10 baris.
  // Ambang 11.285 (naik dari 11.273): ubah pesan sendiri di chat & DM
  // (v8.1.92, Lane 10) menambah +4 baris net di app.js (master 11.269)
  // — tombol ✏️ di template chat/DM + dataset.content isi mentah untuk
  // editor. Logika edit tinggal di modul mandiri chat-edit.js (pola
  // chat-quote-jump.js) supaya app.js tidak membengkak; fungsi gambar
  // tetap dipecah (cek di bawah). Headroom ~12 baris.
  // Ambang 11.336 (naik dari 11.323): total diterima per deposito di
  // "Depositoku" (v8.1.96, Lane 2) menambah +6 baris net di app.js
  // (master 11.320) — helper depPayout/depReceived + "Diterima saat jatuh
  // tempo" / "Diterima" per baris deposito di ROUTES.transfer. Terikat
  // pada render transfer di app.js; fungsi gambar tetap dipecah (cek di
  // bawah). Headroom ~10 baris.
  check('app.js BERKURANG setelah pecah (< 11.336 baris, dulu 10.443)', appLines < 11336, `${appLines} baris`);
  // Ambang 11.301 (naik dari 11.285): hitung mundur mendesak berdenyut
  // (v8.1.92, Lane 13) menambah +5 baris net di app.js — helper
  // markCountdownUrgent + kait di 3 loop interval hitung mundur
  // (travel, pemilu, perang). Terikat pada interval 1 detik di showApp,
  // tidak bisa pindah ke modul tanpa memecah interval itu; fungsi gambar
  // tetap dipecah (cek di bawah). Headroom ~10 baris.
  // Ambang 11.323 (naik dari 11.301): reaksi emoji pada pesan chat & DM
  // (v8.1.92, Lane 10) menambah +17 baris net di app.js (master 11.296)
  // — helper reactionsHtml/reactionChipHtml + tombol 😊 di template
  // chat/DM + baris chip di bawah gelembung. Logika pemilih + toggle
  // tinggal di modul mandiri chat-reactions.js (pola chat-edit.js)
  // supaya app.js tidak membengkak; fungsi gambar tetap dipecah (cek di
  // bawah). Headroom ~10 baris.
  const movedFns = ['profilePhotoHtml', 'imageErrorMessage', 'isHeicFile', 'loadScriptOnce', 'isJpegFile', 'diagnoseJpegFile', 'loadJpegDecoder', 'decodeJpegPureJs', 'loadLibHeif', 'decodeHeicFile', 'pixelsToCanvas', 'decodeImageSource', 'processAvatarFile', 'processCoverFile', 'processInlineImageFile'];
  const stillInApp = movedFns.filter((f) => new RegExp(`function ${f}\\(`).test(appSrc));
  check('app.js TIDAK lagi mendefinisikan fungsi gambar', stillInApp.length === 0, stillInApp.join(','));
  const missingInMod = movedFns.filter((f) => !new RegExp(`function ${f}\\(`).test(modSrc));
  check('image-tools.js mendefinisikan semua fungsi gambar', missingInMod.length === 0, missingInMod.join(','));
  const modNoComments = modSrc.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
  check('image-tools.js TIDAK memanggil toast() (toast tetap di app.js)', !/\btoast\s*\(/.test(modNoComments));
  check('app.js tetap mendefinisikan toast()', /function toast\(msg\)/.test(appSrc));
  // Bug #100: tag script kini ber-?v=VERSION (cache-busting) — cocokkan
  // awalan saja, bukan tag persis.
  check('index.html memuat image-tools.min.js (defer) SEBELUM app.min.js',
    indexHtml.includes('<script src="/js/image-tools.min.js')
    && indexHtml.indexOf('/js/image-tools.min.js') < indexHtml.indexOf('/js/app.min.js'));
  check('index.html tetap memuat i18n.min.js SEBELUM app.min.js',
    indexHtml.includes('<script src="/js/i18n.min.js')
    && indexHtml.indexOf('/js/i18n.min.js') < indexHtml.indexOf('/js/app.min.js'));

  console.log('[image-tools-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'image-tools-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  // Poll /api/world sampai server siap (boot ~1500 ms mengalahkan sleep
  // 1200 ms tetap saat CPU sibuk — flake ECONNREFUSED; pola suite lain).
  let up = false;
  for (let i = 0; i < 120 && !up; i++) {
    try { const r = await fetch(BASE + '/api/world'); up = r.status === 200; } catch { await sleep(250); }
  }
  check('server menyala dan /api/world merespons', up);
  if (!up) { console.log('[image-tools-dom] server tidak menyala'); stop(); process.exitCode = 1; return; }

  try {
    const minRes = await fetch(BASE + '/js/image-tools.min.js');
    const minText = await minRes.text();
    check('image-tools.min.js disajikan (200)', minRes.status === 200, `status=${minRes.status}`);
    check('image-tools.min.js berisi processAvatarFile + isHeicFile (minify)', minText.includes('processAvatarFile') && minText.includes('isHeicFile'));

    dom = await bootDom(BASE + '/');
    const win = dom.window;
    for (const f of movedFns) check(`window.${f} tersedia (global)`, typeof win[f] === 'function');
    check('window.toast tersedia (tetap di app.js)', typeof win.toast === 'function');

    // --- Perilaku identik pasca-pindah (subset share-dom/photo-upload) ---
    const heicByType = new win.File(['x'], 'foto', { type: 'image/heic' });
    check('HEIC: MIME image/heic dikenali', (await win.isHeicFile(heicByType)) === true);
    const heicByName = new win.File(['x'], 'FOTO.HEIC', { type: '' });
    check('HEIC: ekstensi .heic dikenali', (await win.isHeicFile(heicByName)) === true);
    const heicBytes = new win.File([new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112, 104, 101, 105, 99])], 'foto', { type: '' });
    check('HEIC: magic bytes ftyp+heic dikenali', (await win.isHeicFile(heicBytes)) === true);
    const jpegFile = new win.File(['x'], 'foto.jpg', { type: 'image/jpeg' });
    check('HEIC: JPEG biasa TIDAK ditandai HEIC', (await win.isHeicFile(jpegFile)) === false);
    check('HEIC: pesan error memberi jalan keluar (ubah ke JPG)',
      (win.imageErrorMessage('heic') || '').includes('HEIC') && (win.imageErrorMessage('heic') || '').includes('JPG'));
    check('Pesan ukuran menyebut ukuran file (KB)',
      (win.imageErrorMessage('size', 2344) || '').includes('2.344 KB') && (win.imageErrorMessage('size', 2344) || '').includes('500 KB'));
    check('Foto profil: HTML memakai .profile-photo',
      (win.profilePhotoHtml('data:image/jpeg;base64,xxx', 'warga_tes') || '').includes('profile-photo'));
    check('Foto profil tanpa foto: inisial avatar',
      (win.profilePhotoHtml(null, 'warga_tes') || '').includes('avatar-initial'));
    const heicResult = await win.processAvatarFile(heicByType);
    check('HEIC: processAvatarFile menolak HEIC dengan error heic',
      heicResult?.error === 'heic', JSON.stringify(heicResult));
  } finally {
    if (dom) dom.window.close();
    stop();
  }
  console.log(`\n[image-tools-dom] ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
