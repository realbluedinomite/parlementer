// Parlementer — reaksi emoji pada pesan chat & DM (v8.1.92, Lane 10 — poles berkelanjutan, sosial-30).
// Tombol 😊 di .msg-actions tiap pesan (dirender app.js di renderChatRoom +
// dmMessageHtml, seperti tombol ✏️ sosial-29) membuka pemilih 8 emoji;
// pilih satu → POST toggle /api/chat/messages/:id/reactions atau
// /api/dms/:id/reactions → chip reaksi di bawah gelembung diperbarui di
// tempat (tanpa route() supaya posisi baca tidak lompat). Klik chip yang
// sudah kamu pakai (.mine) mencabut reaksimu; klik chip orang lain
// menambahkan reaksimu pada emoji yang sama. Modul mandiri (bukan bagian
// app.js — app.js sudah di ambang 11.285 baris): tombol + wadah chip
// dirender dinamis oleh app.js (muat awal + polling tiap 5 detik), jadi
// modul ini memakai delegasi klik di document — tanpa MutationObserver
// dan tanpa perubahan app.js selain tombol + wadah chipnya.
// Catatan: polling chat/DM hanya mengambil pesan BARU — reaksi pemain lain
// pada pesan lama baru terlihat saat ruangan dibuka ulang (muat awal).
// Reaksimu sendiri selalu langsung tampil karena diperbarui di tempat.
// Bila modul gagal dimuat, tombol 😊 diam (tidak ada handler) — pesan
// tetap tampil normal.
(function () {
  var EMOJIS = ['❤️', '👍', '😂', '😮', '😢', '😡', '🔥', '🙏'];

  function escHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function escFn(s) {
    return (typeof esc === 'function') ? esc(s) : escHtml(s);
  }
  function showToast(msg) {
    if (typeof toast === 'function') toast(msg);
  }

  function closePicker() {
    var p = document.querySelector('.reaction-picker');
    if (p) p.remove();
  }

  function openPicker(btn) {
    closePicker();
    var r = btn.getBoundingClientRect ? btn.getBoundingClientRect() : { left: 0, bottom: 0 };
    var picker = document.createElement('div');
    picker.className = 'reaction-picker';
    picker.setAttribute('role', 'menu');
    picker.dataset.mid = btn.dataset.react || '';
    picker.dataset.kind = btn.dataset.kind || 'chat';
    // Posisi tetap di dekat tombol; di jsdom rect = 0 → jatuh ke kiri atas,
    // tetap bisa diklik tes (posisi piksel tidak diuji).
    var left = Math.max(8, (r.left || 0) - 40);
    var top = (r.bottom || 40) + 6;
    picker.style.left = left + 'px';
    picker.style.top = top + 'px';
    picker.innerHTML = EMOJIS.map(function (e) {
      return '<button type="button" class="reaction-pick" data-emoji="' + escFn(e) + '" aria-label="Reaksi ' + escFn(e) + '">' + escFn(e) + '</button>';
    }).join('');
    document.body.appendChild(picker);
  }

  function chipHtml(emoji, count, mine, kind, mid) {
    return '<button class="reaction-chip' + (mine ? ' mine' : '') + '" type="button" data-chip="' + escFn(emoji) + '" data-kind="' + escFn(kind) + '" data-mid="' + escFn(mid) + '" title="' + (mine ? 'Cabut reaksimu' : 'Beri reaksi ini juga') + '">' + escFn(emoji) + ' ' + count + '</button>';
  }

  // Perbarui SATU chip dari balasan toggle { reacted, emoji, count }:
  // tambah bila belum ada + count > 0, perbarui hitungan + .mine bila ada,
  // hapus bila count 0 (tidak ada lagi yang memakai emoji itu).
  function applyToggle(kind, mid, res) {
    if (!res || !res.emoji) return;
    var wrap = document.querySelector('.msg-reactions[data-mid="' + mid + '"][data-kind="' + kind + '"]');
    if (!wrap) return;
    var chip = wrap.querySelector('[data-chip="' + res.emoji + '"]');
    if (res.count <= 0) { if (chip) chip.remove(); return; }
    if (chip) {
      chip.textContent = res.emoji + ' ' + res.count;
      if (res.reacted) chip.classList.add('mine'); else chip.classList.remove('mine');
      chip.title = res.reacted ? 'Cabut reaksimu' : 'Beri reaksi ini juga';
    } else {
      wrap.insertAdjacentHTML('beforeend', chipHtml(res.emoji, res.count, !!res.reacted, kind, mid));
    }
  }

  async function toggleReaction(kind, mid, emoji) {
    if (typeof api !== 'function') { showToast('Gagal memuat aplikasi — coba muat ulang.'); return; }
    var url = kind === 'dm' ? '/api/dms/' + mid + '/reactions' : '/api/chat/messages/' + mid + '/reactions';
    try {
      var r = await api(url, { method: 'POST', body: { emoji: emoji } });
      applyToggle(kind, mid, r);
    } catch (e) { showToast(e && e.message ? e.message : 'Gagal memberi reaksi.'); }
  }

  document.addEventListener('click', function (e) {
    var t = e.target;
    if (!t || !t.closest) return;
    var pick = t.closest('[data-emoji]');
    if (pick) {
      var picker = pick.closest('.reaction-picker');
      var mid = picker ? picker.dataset.mid : '';
      var kind = picker ? picker.dataset.kind : 'chat';
      closePicker();
      if (mid) toggleReaction(kind, mid, pick.dataset.emoji);
      return;
    }
    var reactBtn = t.closest('[data-react]');
    if (reactBtn) { openPicker(reactBtn); return; }
    var chip = t.closest('[data-chip]');
    if (chip) { toggleReaction(chip.dataset.kind || 'chat', chip.dataset.mid, chip.dataset.chip); return; }
    // Klik di luar pemilih → tutup pemilih (tanpa mengganggu klik lain).
    if (!t.closest('.reaction-picker')) closePicker();
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') closePicker();
  });

  // Diekspos untuk tes DOM (pola window.__chatEdit): pemeriksa boleh
  // memastikan modul termuat + daftar emoji yang dipakai pemilih.
  window.__chatReactions = { EMOJIS: EMOJIS };
})();
