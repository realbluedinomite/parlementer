// Parlementer — ubah pesan sendiri di chat & DM (v8.1.86, Lane 10 — poles berkelanjutan, sosial-29).
// Tombol ✏️ di .msg-actions tiap pesan SENDIRI (dirender app.js di
// renderChatRoom + dmMessageHtml, seperti tombol 🗑️ sosial-28) membuka
// editor sebaris di dalam gelembung: textarea berisi isi mentah pesan +
// tombol Simpan / Batal. Simpan → PATCH /api/chat/messages/:id atau
// PATCH /api/dms/:id → gelembung diperbarui di tempat (tanpa route()
// supaya posisi baca tidak lompat) + penanda "(diedit)" di jam pesan +
// toast "Pesan diubah.". Batal → gelembung kembali seperti semula.
// Modul mandiri (bukan bagian app.js — app.js sudah di ambang 11.260
// baris): tombol dirender dinamis oleh app.js (muat awal + polling tiap
// 5 detik), jadi modul ini memakai delegasi klik di document — tanpa
// MutationObserver dan tanpa perubahan app.js selain tombolnya sendiri.
// Isi mentah dibaca dari .msg[data-content] (dataset diisi app.js saat
// render) — BUKAN textContent gelembung, karena gelembung pesan chat
// bisa memuat kartu artikel/partai yang ikut terbaca sebagai teks.
// Kartu itu dipertahankan saat menyimpan: sisipan <a
// class="article-preview"> dari HTML gelembung lama ditempel lagi di
// belakang teks baru. Bila modul gagal dimuat, tombol ✏️ diam (tidak
// ada handler) — pesan tetap tampil normal.
(function () {
  var MAX_LEN = 500;

  function escHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function escFn(s) {
    return (typeof esc === 'function') ? esc(s) : escHtml(s);
  }
  function hl(text) {
    return (typeof highlightMentions === 'function') ? highlightMentions(text) : escFn(text);
  }
  function showToast(msg) {
    if (typeof toast === 'function') toast(msg);
  }

  // Sisipan kartu artikel/partai di gelembung lama (bila ada) — diawali
  // <a class="article-preview">; teks pesan sendiri selalu di depannya.
  function cardHtml(origHtml) {
    var i = (origHtml || '').indexOf('<a class="article-preview"');
    return i >= 0 ? origHtml.slice(i) : '';
  }

  function closeOpenEditors() {
    var tas = document.querySelectorAll('.msg-edit-input');
    for (var k = 0; k < tas.length; k++) {
      var b = tas[k].closest('.msg-bubble');
      if (b && b.dataset.origHtml != null) b.innerHTML = b.dataset.origHtml;
    }
  }

  function openEditor(btn) {
    var msgEl = btn.closest ? btn.closest('.msg') : null;
    if (!msgEl) return;
    var bubble = msgEl.querySelector('.msg-bubble');
    if (!bubble) return;
    if (bubble.querySelector('.msg-edit-input')) return; // sedang mengedit
    closeOpenEditors();
    var raw = (msgEl.dataset && msgEl.dataset.content) || '';
    if (!raw) raw = (bubble.textContent || '').trim();
    var origHtml = bubble.innerHTML;
    bubble.dataset.origHtml = origHtml;
    bubble.dataset.editId = btn.dataset.editMsg || btn.dataset.editDm || '';
    bubble.dataset.editKind = btn.dataset.editDm ? 'dm' : 'chat';
    bubble.innerHTML = '<textarea class="msg-edit-input" maxlength="500" rows="2" aria-label="Ubah pesan"></textarea>'
      + '<div class="msg-edit-actions"><button type="button" class="btn-gold btn-sm" data-save-edit>Simpan</button>'
      + '<button type="button" class="btn btn-sm" data-cancel-edit>Batal</button></div>';
    var ta = bubble.querySelector('.msg-edit-input');
    ta.value = raw;
    ta.focus();
    // Kursor di akhir teks (bukan di awal) — nyaman untuk koreksi typo.
    try { ta.setSelectionRange(ta.value.length, ta.value.length); } catch (e) {}
  }

  async function saveEdit(saveBtn) {
    var bubble = saveBtn.closest ? saveBtn.closest('.msg-bubble') : null;
    if (!bubble) return;
    var msgEl = bubble.closest ? bubble.closest('.msg') : null;
    var ta = bubble.querySelector('.msg-edit-input');
    if (!ta) return;
    var text = (ta.value || '').trim();
    if (!text || text.length > MAX_LEN) { showToast('Pesan 1–500 karakter.'); return; }
    if (typeof api !== 'function') { showToast('Gagal memuat aplikasi — coba muat ulang.'); return; }
    var id = bubble.dataset.editId;
    var url = bubble.dataset.editKind === 'dm' ? '/api/dms/' + id : '/api/chat/messages/' + id;
    var origHtml = bubble.dataset.origHtml || '';
    try {
      var r = await api(url, { method: 'PATCH', body: { content: text } });
      var next = (r && r.content) || text;
      bubble.innerHTML = hl(next) + cardHtml(origHtml);
      if (msgEl && msgEl.dataset) msgEl.dataset.content = next;
      var timeEl = msgEl ? msgEl.querySelector('.msg-time') : null;
      if (timeEl && timeEl.textContent.indexOf('(diedit)') < 0) timeEl.textContent += ' (diedit)';
      showToast('Pesan diubah.');
    } catch (e) { showToast(e && e.message ? e.message : 'Gagal mengubah pesan.'); }
  }

  function cancelEdit(cancelBtn) {
    var bubble = cancelBtn.closest ? cancelBtn.closest('.msg-bubble') : null;
    if (!bubble) return;
    if (bubble.dataset.origHtml != null) bubble.innerHTML = bubble.dataset.origHtml;
  }

  document.addEventListener('click', function (e) {
    var t = e.target;
    if (!t || !t.closest) return;
    var editBtn = t.closest('[data-edit-msg],[data-edit-dm]');
    if (editBtn) { openEditor(editBtn); return; }
    var saveBtn = t.closest('[data-save-edit]');
    if (saveBtn) { saveEdit(saveBtn); return; }
    var cancelBtn = t.closest('[data-cancel-edit]');
    if (cancelBtn) { cancelEdit(cancelBtn); }
  });

  // Diekspos untuk tes DOM (pola window.__chatReply): pemeriksa boleh
  // memastikan modul termuat + batas panjang yang dipakai editor.
  window.__chatEdit = { MAX_LEN: MAX_LEN };
})();
