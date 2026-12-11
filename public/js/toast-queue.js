// Parlementer — toast berantre (v8.1.01, Lane 13).
// Modul terpisah (bukan di app.js — ambang 10.479 baris): toast() di app.js
// sebelumnya MENIMPA pesan yang sedang tampil — toast kedua yang datang
// selagi toast pertama masih tampil (3,5 dtk) langsung mengganti teksnya,
// jadi pesan pertama sering tidak sempat dibaca (mis. dua aksi berurutan:
// "Emas +5" lalu "Level naik!"). Kini pesan yang datang selagi toast tampil
// masuk antrean (maks 3, antrean tertua dibuang bila penuh) dan tampil
// berurutan, masing-masing penuh 3,5 dtk + animasi keluar 200ms.
//   Perilaku lama yang DIPERTAHANKAN: toast baru di tengah animasi KELUAR
// (kelas toast-out, 200ms) tetap membatalkan keluarnya dan mengganti teks
// (v8.0.56) — jendela 200ms itu terlalu sempit untuk antrean.
//   v8.1.02 (Lane 13): tiap toast yang tampil membawa bilah progres
// <i class="toast-bar"> di tepi bawahnya — menyusut 100% -> 0 selama
// 3,5 dtk, sinkron dengan timer tampil toast, supaya pemain melihat sisa
// waktu baca. textContent = msg menghapus anak lama, jadi bilah dibuat
// ulang tiap tampil (elemen kosong: textContent toast tetap pesannya
// saja, tes lama yang membaca teks tidak terpengaruh). Bilah dimatikan
// oleh prefers-reduced-motion (lihat style.css).
//   Fallback: bila modul belum termuat, toast() di app.js memakai logika
// lama (tampil langsung, timpa) — 400+ pemanggil tidak berubah.
// jsdom tidak menjalankan animasi sungguhan, jadi "berantre" dibuktikan
// lewat teks + timing tampil/sembunyi (pola yang sama seperti
// toast-exit-dom). Periksa visual akhir di HP.
const TOAST_QUEUE_MAX = 3;
const TOAST_QUEUE = [];
function toastQueueShow(msg) {
  const t = document.getElementById('toast');
  if (!t) return;
  if (!t.hidden && !t.classList.contains('toast-out')) {
    // Sedang tampil penuh — antre, jangan timpa (pesan lama belum dibaca).
    if (TOAST_QUEUE.length >= TOAST_QUEUE_MAX) TOAST_QUEUE.shift();
    TOAST_QUEUE.push(msg);
    return;
  }
  // Tersembunyi, atau sedang keluar (toast-out): tampil langsung seperti dulu.
  t.textContent = msg;
  t.classList.remove('toast-out');
  t.hidden = false; clearTimeout(t._h); clearTimeout(t._h2);
  // v8.1.02: bilah progres — dibuat ulang tiap tampil (textContent di
  // atas menghapus anak lama); elemen segar = animasi 3,5 dtk mulai dari 0.
  const bar = document.createElement('i');
  bar.className = 'toast-bar';
  bar.setAttribute('aria-hidden', 'true');
  t.appendChild(bar);
  t._h = setTimeout(() => {
    t.classList.add('toast-out');
    t._h2 = setTimeout(() => {
      t.hidden = true; t.classList.remove('toast-out');
      if (TOAST_QUEUE.length) toastQueueShow(TOAST_QUEUE.shift());
    }, 200);
  }, 3500);
}
window.ToastQueue = {
  show: toastQueueShow,
  _queueLength: () => TOAST_QUEUE.length, // untuk tes
  _reset: () => { TOAST_QUEUE.length = 0; }, // untuk tes
};
