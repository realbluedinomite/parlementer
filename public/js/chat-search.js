// Parlementer — cari pesan di chat & DM (v8.1.58, Lane 10 — poles berkelanjutan).
// Ruangan chat dan thread DM bisa memuat ratusan pesan (render dibatasi
// 200 pesan) tapi tidak ada cara menemukan pesan lama — pemain harus
// scroll manual. Modul ini menambahkan kolom "🔍 Cari pesan..." di atas
// daftar pesan: mengetik kata kunci menyaring pesan yang tampil
// (isi gelembung + nama pengirim, tanpa membedakan huruf besar/kecil),
// menyembunyikan pembatas tanggal (.msg-date) yang harinya tidak punya
// pesan cocok, dan menampilkan hitungan "N dari M pesan cocok".
// Modul mandiri (bukan bagian app.js — app.js sudah di ambang 11.028
// baris): ia mengawasi DOM lewat MutationObserver karena daftar pesan
// dirender dinamis oleh app.js (route #/chat dan #/messages/:id), lalu
// memasang kolom cari begitu daftar muncul. Pesan baru dari polling
// (tiap 5 detik) ikut tersaring lewat observer childList pada daftar —
// tanpa perubahan app.js sama sekali. Pencarian hanya menyaring pesan
// yang SUDAH dirender (bukan arsip server); itu yang ditulis di status.
(function () {
  var LIST_IDS = ['chat-list', 'dm-list'];

  function norm(s) { return (s || '').toLowerCase(); }

  // Satu pesan cocok bila kata kunci ada di isi gelembung ATAU nama
  // pengirim — mencari "vincent" menampilkan semua pesan Vincent.
  function msgMatches(msg, q) {
    var bubble = msg.querySelector('.msg-bubble');
    var name = msg.querySelector('.msg-name');
    var hay = norm((bubble ? bubble.textContent : msg.textContent) + ' ' + (name ? name.textContent : ''));
    return hay.indexOf(q) !== -1;
  }

  // Saring daftar: sembunyikan .msg yang tidak cocok; pembatas tanggal
  // disembunyikan bila tidak ada .msg terlihat sesudahnya sebelum
  // pembatas berikutnya (atau akhir daftar). Mengembalikan { total,
  // shown } untuk baris status.
  function applyFilter(list, q) {
    var msgs = list.querySelectorAll('.msg');
    var total = msgs.length;
    var shown = 0;
    var i, el;
    for (i = 0; i < msgs.length; i++) {
      var show = !q || msgMatches(msgs[i], q);
      msgs[i].style.display = show ? '' : 'none';
      if (show) shown++;
    }
    // Pembatas tanggal: terlihat hanya bila ada pesan terlihat di bawahnya
    // sebelum pembatas berikutnya — hitung mundur dari akhir daftar.
    var hasVisibleBelow = false;
    var children = list.children;
    for (i = children.length - 1; i >= 0; i--) {
      el = children[i];
      if (el.classList && el.classList.contains('msg-date')) {
        el.style.display = hasVisibleBelow ? '' : 'none';
        hasVisibleBelow = false;
      } else if (el.classList && el.classList.contains('msg')) {
        if (el.style.display !== 'none') hasVisibleBelow = true;
      }
    }
    return { total: total, shown: shown };
  }

  function updateStatus(state) {
    if (!state.status) return;
    var q = state.input.value.trim();
    if (!q) { state.status.textContent = ''; return; }
    state.status.textContent = state.last.shown === 0
      ? 'Tidak ada pesan yang cocok'
      : state.last.shown + ' dari ' + state.last.total + ' pesan cocok';
  }

  function attach(list) {
    if (!list || list.dataset.chatSearchAttached) return;
    list.dataset.chatSearchAttached = '1';
    var row = document.createElement('div');
    row.className = 'chat-search-row';
    row.innerHTML = '<input class="chat-search" type="search" placeholder="🔍 Cari pesan..." aria-label="Cari pesan" autocomplete="off">'
      + '<button class="btn-ghost btn-sm chat-search-clear" type="button" hidden>✕ Bersihkan</button>'
      + '<span class="chat-search-status muted small" aria-live="polite"></span>';
    list.insertAdjacentElement('beforebegin', row);
    var input = row.querySelector('.chat-search');
    var clearBtn = row.querySelector('.chat-search-clear');
    var status = row.querySelector('.chat-search-status');
    var state = { list: list, input: input, status: status, last: { total: 0, shown: 0 } };
    var run = function () {
      var q = norm(input.value.trim());
      clearBtn.hidden = !q;
      state.last = applyFilter(list, q);
      updateStatus(state);
    };
    input.addEventListener('input', run);
    clearBtn.addEventListener('click', function () {
      input.value = '';
      input.focus();
      run();
    });
    // Polling app.js menambahkan pesan ke daftar yang sama — saring ulang
    // pesan baru supaya pesan cocok tetap muncul walau sedang mencari.
    if (typeof MutationObserver === 'function') {
      var obs = new MutationObserver(function () { run(); });
      obs.observe(list, { childList: true });
    }
    list.__chatSearchState = state;
  }

  function scan(root) {
    if (!root || !root.querySelectorAll) return;
    for (var i = 0; i < LIST_IDS.length; i++) {
      var lists = root.querySelectorAll('#' + LIST_IDS[i]);
      for (var j = 0; j < lists.length; j++) attach(lists[j]);
    }
  }

  function scanNode(node) {
    if (!node) return;
    if (node.nodeType === 1) {
      if (LIST_IDS.indexOf(node.id) !== -1) attach(node);
      scan(node);
    }
  }

  function init() {
    scan(document);
    if (typeof MutationObserver === 'function') {
      var observer = new MutationObserver(function (mutations) {
        for (var i = 0; i < mutations.length; i++) {
          var added = mutations[i].addedNodes;
          for (var j = 0; j < added.length; j++) scanNode(added[j]);
        }
      });
      observer.observe(document.body || document.documentElement, { childList: true, subtree: true });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  // Kait tes (test/chat-search-dom.js): memanggil attach()/applyFilter()
  // langsung pada daftar sintetis tanpa menunggu observer.
  window.__chatSearch = { attach: attach, applyFilter: applyFilter, LIST_IDS: LIST_IDS };
})();
