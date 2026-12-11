// Parlementer — Tutorial awal pemain baru (v8.0.31, Lane 9).
// Modul terpisah (bukan di app.js — ambang 10.445 baris): langkah tur,
// render langkah, tombol Kembali / titik progres yang bisa diklik, dan
// wiring tombol-tombol modal tutorial.
// Bisa diputar ulang dari Buku Panduan / Pengaturan ("Lihat Tutorial Lagi").
// v5.7.13 (saran Vrix): menutup pop-up dengan cara APA PUN = selesai —
// tombol ✕ dan klik latar juga memanggil finishTutorial, supaya pemain
// yang menutup tab / me-refresh di tengah tutorial (flag tetap 0) tidak
// melihat pop-up lagi di setiap login; POST /api/tutorial/done di-retry
// sekali bila gagal, supaya flag server tidak ketinggalan 0.
// v8.0.50: tombol "Kembali" + titik langkah selesai bisa diklik.
// v8.0.50: navigasi keyboard panah (→ lanjut, ← kembali) — lanjutan
// pola keyboard ARIA APG setelah Escape menutup (v7.0.35).
// v8.0.64: geser sentuh (swipe ←/→) di modal untuk HP/Android + titik
// langkah aksesibel — wadah titik bukan lagi aria-hidden (isinya ada
// tombol), titik selesai ber-aria-label, titik aktif aria-current.
// v8.0.85: fokus dialog (pola ARIA APG) — saat tutorial dibuka, fokus
// pindah ke tombol "Lanjut" (aksi utama), supaya pengguna keyboard /
// pembaca layar langsung berada di dalam dialog, bukan di halaman di
// belakang modal; saat ditutup, fokus kembali ke elemen pemicu bila
// masih ada, kalau tidak ke judul halaman (#page h2).
// v8.0.88: perangkap fokus (focus trap, pola ARIA APG) — Tab melingkar
// di dalam dialog, tidak keluar ke halaman di belakang modal.
// v8.1.18: pengumuman langkah (live region ARIA APG) — isi langkah
// (judul + label + teks) dibungkus #tutorial-step aria-live="polite"
// aria-atomic="true" di index.html, supaya pembaca layar mengumumkan
// langkah baru saat pindah — renderTutorialStep() tidak berubah, cukup
// memperbarui isi seperti biasa dan live region yang mengumumkan.
// v8.1.19: tutorial mengingat langkah terakhir (localStorage) —
// refresh/tab tertutup di tengah tur dilanjutkan dari langkah
// terakhir; replay selalu dari langkah 1; selesai = kunci dihapus.
// v8.1.25: langkah terakhir menjelaskan gerbang chat (chat gate,
// v8.0.11) — akun baru WAJIB kirim 1 pesan di chat global untuk
// mengaktifkan akun (chat_verified_at > 0, api-civic.js); tanpa
// penjelasan ini pemain baru bingung saat spanduk "AKUNMU BELUM
// AKTIF" muncul di dashboard begitu tur selesai.
// v8.1.29: langkah terakhir MENGANTAR ke chat global — tombol utama
// langkah 7 menjadi "BUKA CHAT GLOBAL"; pemain BARU yang
// menyelesaikannya langsung mendarat di #/chat (bukan #/profile),
// supaya 1 pesan aktivasi bisa langsung dikirim; replay (pemain lama,
// tutorial_done sudah 1) tidak mengantar. Lewati/✕/Esc tetap hanya
// menutup — hanya tombol utama yang mengantar.
// Catatan: route() di app.js sengaja TIDAK memfokuskan judul halaman
// (#page h2) selama modal tutorial terbuka — tanpa penjaga itu, render
// halaman di belakang tiap langkah tutorial (pindah #/jobs, #/market,
// ...) menarik fokus keluar dari dialog tepat sesudah showTutorial()
// memfokuskannya (showApp memanggil tutorial LEBIH DULU daripada
// route() menyelesaikan render).
// Dipanggil dari app.js (maybeShowTutorial + replay + wiring) — skrip ini
// dimuat SEBELUM app.min.js di index.html supaya fungsinya sudah ada saat
// app.js berjalan. Memakai global $() dari app.js dan finishTutorial()
// dari app.js (keduanya ada saat fungsi-fungsi ini dipanggil).
const TUTORIAL_STEPS = [
  { title: 'Selamat datang di Parlementer!', text: 'Kamu warga baru di dunia yang dijalankan para pemain — bukan bot. Tur singkat ini mengenalkan alur inti game. Bisa dilewati kapan saja dengan tombol Lewati.', route: '#/dashboard' },
  { title: 'Energi adalah bahan bakarmu', text: 'Bar energi di bawah pulih +2 per menit (2,2 bila ada Rumah Sakit Lapangan aktif di konvoimu). Bekerja, berlatih, dan berperang memakai energi. Habis? Makan roti atau ambil pasokan harian.', route: '#/dashboard' },
  { title: 'Ambil pasokan harianmu', text: 'Ketuk 📦 di atas setiap hari: +5 emas, +Rp915.000, +40 XP (80 XP selama level 1–9). Roti mengisi energi — jatah harianmu ada di dashboard.', route: '#/dashboard' },
  { title: 'Cari pekerjaan, kerjakan shift', text: 'Di halaman Pekerjaan ada lowongan ADMIN (dibayar bahan mentah) dan perusahaan pemain (dibayar Rupiah dari uang pemilik). Satu shift = gaji + XP.', route: '#/jobs' },
  { title: 'Jual beli di pasar', text: 'Pasar Lokal memakai Rupiah, Pasar Global memakai emas. Jual hasil kerjamu, beli bahan, pantau harga — semua harga ditentukan pemain.', route: '#/market' },
  { title: 'Kronikmu: misi berbabak', text: 'Ikuti 5 babak Kronik — selesaikan tugasnya, klaim hadiah emas. Kronik ada di dashboard dan halaman KRONIKMU. Tidak wajib diselesaikan sekarang.', route: '#/chronicle' },
  { title: 'Naik level, gabung partai, dirikan negara', text: 'Naik level lewat XP. Gabung partai, dirikan perusahaan, dan saat Level 10 kamu bisa mendirikan negaramu sendiri. Satu hal terakhir: kirim 1 pesan di chat global untuk mengaktifkan akunmu — ketuk BUKA CHAT GLOBAL di bawah, kamu langsung diantar ke sana. Selamat bermain!', route: '#/profile' },
];
// v8.1.19: tutorial mengingat langkah terakhir — bila pemain baru
// menutup tab / me-refresh di tengah tur (tutorial_done masih 0, jadi
// ✕/klik latar yang menandai selesai tidak sempat terpanggil), tur
// dibuka lagi dari langkah terakhir, bukan dari langkah 1. Langkah
// disimpan di localStorage per perangkat (pola yang sama dengan
// `parlementer_donasi_popup_last`); replay ("Lihat Tutorial Lagi")
// selalu mulai dari langkah 1. Nilai rusak/di luar jangkauan
// diabaikan (kembali ke langkah 1). Selesai/lepas menutup = kunci
// dihapus (finishTutorial di app.js memanggil tutorialClearStep()).
const TUTORIAL_STEP_KEY = 'parlementer_tutorial_step';
function tutorialSavedStep() {
  try {
    const n = Number(localStorage.getItem(TUTORIAL_STEP_KEY));
    return Number.isInteger(n) && n >= 0 && n < TUTORIAL_STEPS.length ? n : 0;
  } catch { return 0; }
}
function tutorialClearStep() {
  try { localStorage.removeItem(TUTORIAL_STEP_KEY); } catch { /* abaikan */ }
}
let tutorialStep = 0;
// v8.0.85 (Lane 9, poles onboarding — fokus dialog ARIA APG): elemen
// yang difokuskan sebelum tutorial dibuka — dikembalikan saat tutorial
// ditutup (finishTutorial di app.js), supaya pengguna keyboard tidak
// terlempar ke awal halaman setelah menutup dialog.
let __tutorialReturnFocus = null;
// v8.0.50: langkah maju/mundur sebagai fungsi bernama — dipakai tombol
// Lanjut/Kembali DAN navigasi keyboard panah, supaya satu perilaku.
// v8.1.29: di langkah terakhir, pemain BARU langsung diantar ke #/chat
// (gerbang chat — kirim 1 pesan untuk mengaktifkan akun); replay tidak
// mengantar (tutorial_done sudah 1). Lewati/✕/Esc tidak mengantar.
function tutorialNext() {
  if (tutorialStep < TUTORIAL_STEPS.length - 1) { tutorialStep++; renderTutorialStep(); }
  else {
    const firstTime = !ME?.citizen?.tutorial_done;
    finishTutorial('complete');
    if (firstTime) location.hash = '#/chat';
  }
}
function tutorialPrev() {
  if (tutorialStep > 0) { tutorialStep--; renderTutorialStep(); }
}
function renderTutorialStep() {
  const step = TUTORIAL_STEPS[tutorialStep];
  const last = tutorialStep === TUTORIAL_STEPS.length - 1;
  $('#tutorial-title').textContent = step.title;
  $('#tutorial-step-label').textContent = `Langkah ${tutorialStep + 1} dari ${TUTORIAL_STEPS.length} · Tutorial Awal`;
  $('#tutorial-text').textContent = step.text;
  // v8.1.29: tombol utama langkah terakhir = "BUKA CHAT GLOBAL" (bukan
  // lagi "MULAI BERMAIN") — label yang sama dipakai spanduk gerbang chat
  // di dashboard, dan aksinya mengantar ke #/chat (lihat tutorialNext).
  $('#tutorial-next').textContent = last ? 'BUKA CHAT GLOBAL' : 'Lanjut';
  $('#tutorial-next').title = last ? 'Buka chat global (→)' : 'Lanjut (→)';
  // v8.0.31 (Lane 9): "Kembali" hanya dari langkah 2 — di langkah 1
  // tidak ada yang bisa diulang, jadi tombol disembunyikan.
  $('#tutorial-back').hidden = tutorialStep === 0;
  // v8.0.31: titik langkah yang SUDAH dilewati bisa diklik untuk kembali
  // membacanya (pola "completed steps clickable"); titik aktif / depan
  // tetap <span> dekoratif (wadah aria-hidden).
  // v8.0.64: titik selesai ber-aria-label (bukan hanya title) dan titik
  // aktif ber-aria-current — wadah titik di index.html bukan lagi
  // aria-hidden, jadi pembaca layar bisa memakai tombol-tombol ini.
  $('#tutorial-dots').innerHTML = TUTORIAL_STEPS.map((_, i) => i < tutorialStep
    ? `<button type="button" class="tutorial-dot done" data-step="${i}" title="Kembali ke langkah ${i + 1}" aria-label="Kembali ke langkah ${i + 1}"></button>`
    : `<span class="tutorial-dot${i === tutorialStep ? ' active' : ''}"${i === tutorialStep ? ' aria-current="step"' : ''}></span>`).join('');
  // v8.1.19: simpan langkah terakhir supaya refresh / tab tertutup di
  // tengah tur bisa dilanjutkan (bukan mengulang dari langkah 1).
  try { localStorage.setItem(TUTORIAL_STEP_KEY, String(tutorialStep)); } catch { /* abaikan */ }
  // Arahkan halaman ke konteks langkah (modal tetap di atas, di luar #page).
  if (step.route && location.hash !== step.route) location.hash = step.route;
}
function showTutorial(startStep) {
  // v8.1.19: tanpa argumen = lanjutkan dari langkah terakhir yang
  // tersimpan (tampil otomatis saat login); replay memanggil
  // showTutorial(0) supaya selalu mulai dari langkah 1.
  tutorialStep = Number.isInteger(startStep)
    ? Math.max(0, Math.min(startStep, TUTORIAL_STEPS.length - 1))
    : tutorialSavedStep();
  renderTutorialStep();
  // v8.0.85: simpan elemen yang sedang difokuskan (hanya bila modal
  // sedang tertutup — replay saat modal sudah terbuka tidak menimpa
  // pemicu aslinya), lalu pindahkan fokus ke tombol "Lanjut" begitu
  // dialog terbuka (pola ARIA APG: fokus masuk ke dalam dialog).
  const modal = $('#tutorial-modal');
  const wasHidden = !modal || modal.hidden;
  if (wasHidden) {
    try {
      const ae = document.activeElement;
      __tutorialReturnFocus = (ae && ae !== document.body && document.contains(ae)) ? ae : null;
    } catch { __tutorialReturnFocus = null; }
  }
  $('#tutorial-modal').hidden = false;
  try { $('#tutorial-next')?.focus?.(); } catch { /* fokus tidak boleh merusak buka tutorial */ }
  // Bila modal pengumuman sempat terbuka, tutup — tutorial lebih dulu;
  // pengumuman yang belum dibaca muncul lagi di sesi berikut.
  const am = $('#announce-modal'); if (am) am.hidden = true;
}
// v8.0.85 (Lane 9, poles onboarding — fokus dialog ARIA APG):
// kembalikan fokus ke elemen pemicu yang disimpan showTutorial()
// (tombol "Lihat Tutorial Lagi" saat replay — BILA masih ada di
// dokumen); pemicu replay TIDAK selamat: langkah 1 tutorial selalu
// mengarahkan halaman ke #/dashboard, jadi tombol replay di Buku
// Panduan / Pengaturan sudah diganti render dashboard saat tutorial
// ditutup. Karena itu rantai kembali: (1) pemicu bila masih menempel,
// (2) judul halaman (#page h2 — pola yang sama dipakai route() saat
// halaman termuat, supaya pembaca layar tahu sedang di mana),
// (3) body (blur dari tombol "Lanjut" yang kini tersembunyi).
// Dipanggil finishTutorial() di app.js. Fungsi ini tinggal di sini
// (bukan di app.js) supaya app.js tetap di bawah ambang 10.445 baris.
function restoreTutorialFocus() {
  try {
    const el = __tutorialReturnFocus;
    __tutorialReturnFocus = null;
    if (el && document.contains(el) && el.focus) { el.focus(); return; }
    const h = document.querySelector('#page h2');
    if (h) { h.focus({ preventScroll: true }); return; }
    if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
  } catch { /* pemulihan fokus tidak boleh merusak tutup tutorial */ }
}
// v8.0.88 (Lane 9, poles onboarding — perangkap fokus, pola ARIA APG):
// Tab tidak boleh keluar dari dialog (aria-modal="true"); Tab di elemen
// terakhir melingkar ke elemen pertama, Shift+Tab di elemen pertama
// melingkar ke elemen terakhir. Tanpa ini, pengguna keyboard yang
// menekan Tab berulang kali terlempar ke halaman di belakang modal
// padahal dialog masih terbuka.
function tutorialFocusable(modal) {
  return [...modal.querySelectorAll('button, [href], input, select, textarea, [tabindex]')]
    .filter((el) => !el.disabled && !el.hidden && el.getAttribute('tabindex') !== '-1');
}
function wireTutorialButtons() {
  $('#tutorial-next').onclick = () => tutorialNext();
  $('#tutorial-skip').onclick = () => finishTutorial('skip');
  // v8.0.31 (Lane 9, poles onboarding): "Kembali" satu langkah — pemain
  // baru yang menekan "Lanjut" terlalu cepat bisa membaca ulang langkah
  // sebelumnya tanpa menutup + memutar ulang seluruh tur 7 langkah.
  // Tidak menyentuh tutorial_done (tetap 0 sampai selesai/lewati/tutup).
  $('#tutorial-back').onclick = () => tutorialPrev();
  // v8.0.50 (Lane 9, poles onboarding): navigasi keyboard panah —
  // ArrowRight = lanjut (di langkah terakhir = selesai + antar ke chat,
  // sama seperti "BUKA CHAT GLOBAL"), ArrowLeft = kembali (di langkah 1 diam). Hanya
  // saat modal tutorial terbuka; abaikan bila fokus di kolom isian
  // (modal ini tidak punya input — jaga-jaga bila ditambah nanti).
  // Lanjutan pola keyboard ARIA APG setelah Escape menutup (v7.0.35).
  document.addEventListener('keydown', (e) => {
    const m = $('#tutorial-modal');
    if (!m || m.hidden) return;
    if (e.target?.matches?.('input, textarea, select')) return;
    if (e.key === 'Tab') {
      const focusable = tutorialFocusable(m);
      if (!focusable.length) return;
      const first = focusable[0], last = focusable[focusable.length - 1];
      const ae = document.activeElement;
      if (e.shiftKey) {
        if (ae === first || !m.contains(ae)) { e.preventDefault(); last.focus(); }
      } else if (ae === last || !m.contains(ae)) { e.preventDefault(); first.focus(); }
      return;
    }
    if (e.key === 'ArrowRight') { e.preventDefault(); tutorialNext(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); tutorialPrev(); }
  });
  // v8.0.31: klik titik langkah yang sudah dilewati = lompat kembali ke
  // langkah itu (delegasi: titik di-render ulang tiap langkah).
  $('#tutorial-dots').addEventListener('click', (e) => {
    const b = e.target.closest?.('[data-step]');
    if (!b) return;
    const i = Number(b.dataset.step);
    if (Number.isInteger(i) && i < tutorialStep) { tutorialStep = i; renderTutorialStep(); }
  });
  // v8.0.64 (Lane 9, poles onboarding): geser sentuh (swipe) — pola yang
  // sama seperti panah keyboard, untuk HP/Android (bos: Android dulu).
  // Geser kiri = lanjut (di langkah terakhir = selesai), geser kanan =
  // kembali (di langkah 1 diam). Ambang 40px + harus dominan horizontal
  // supaya geser vertikal (scroll) tidak ikut pindah langkah. Hanya saat
  // modal tutorial terbuka; abaikan bila mulai dari kolom isian.
  let swipeX = null, swipeY = null;
  const tm = $('#tutorial-modal');
  tm.addEventListener('touchstart', (e) => {
    const t = e.changedTouches?.[0];
    if (!t) return;
    swipeX = t.clientX; swipeY = t.clientY;
  }, { passive: true });
  tm.addEventListener('touchend', (e) => {
    if (swipeX === null) return;
    const t = e.changedTouches?.[0];
    const x0 = swipeX, y0 = swipeY;
    swipeX = swipeY = null;
    if (!t || tm.hidden) return;
    if (e.target?.matches?.('input, textarea, select')) return;
    const dx = t.clientX - x0, dy = t.clientY - y0;
    if (Math.abs(dx) < 40 || Math.abs(dx) < Math.abs(dy)) return;
    if (dx < 0) tutorialNext(); else tutorialPrev();
  }, { passive: true });
  // v5.7.13 — menutup pop-up dengan cara APA PUN = tutorial selesai (sama
  // seperti "Lewati"): tombol ✕ dan klik latar modal juga menandai selesai
  // di server, supaya pop-up tidak muncul lagi setelah pemain menutupnya.
  // Tanpa ini, pemain yang menutup tab / me-refresh di tengah tutorial
  // (flag tetap 0) melihat pop-up lagi di setiap login dan dashboard.
  $('#tutorial-close').onclick = () => finishTutorial('close');
  $('#tutorial-modal').addEventListener('click', (e) => { if (e.target.id === 'tutorial-modal') finishTutorial('close'); });
}
