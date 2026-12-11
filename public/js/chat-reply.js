// Parlementer — balas pesan di chat & DM (v8.1.64, Lane 10 — poles berkelanjutan).
// Ruangan chat dan thread DM selama ini hanya bisa dibalas dengan mengetik
// ulang nama + isi pesan yang dituju — di obrolan ramai, balasan tanpa
// konteks mudah salah sangka. Modul ini menambahkan tombol ↩ "Balas" di
// tiap pesan: ketuk → kolom terisi kutipan satu baris
// `> @Nama: "cuplikan pesan" | ` + kursor siap mengetik, dan bar kecil
// "Membalas @Nama ✕" muncul di atas kolom sampai balasan dikirim atau
// dibatalkan. Kutipan terkirim sebagai teks biasa (bagian dari isi pesan),
// jadi tampil di semua perangkat tanpa perubahan server/skema.
// Modul mandiri (bukan bagian app.js — app.js sudah di ambang 11.028
// baris): ia mengawasi DOM lewat MutationObserver karena daftar pesan
// dirender dinamis oleh app.js (route #/chat dan #/messages/:id), lalu
// memasang tombol begitu pesan muncul. Pesan baru dari polling (tiap
// 5 detik) ikut mendapat tombol lewat observer childList pada daftar —
// tanpa perubahan app.js sama sekali. Kolom chat/DM adalah <input>
// satu baris, jadi kutipan memang satu baris (bukan blok multi-baris).
(function () {
  var LIST_IDS = ['chat-list', 'dm-list'];
  var INPUT_IDS = { 'chat-list': 'chat-text', 'dm-list': 'dm-text' };
  var MAX_QUOTE = 80;

  // Nama pengirim dari .msg-name: ambil simpul teks pertama saja — buang
  // " ◆" premium + gelar di belakangnya (itu simpul terpisah).
  function senderName(msg) {
    var nameEl = msg.querySelector('.msg-name');
    if (!nameEl) return '';
    var node = nameEl.firstChild;
    var raw = (node && node.nodeType === 3 ? node.textContent : nameEl.textContent) || '';
    return raw.trim();
  }

  // Cuplikan isi gelembung: ratakan spasi/baris baru, potong 80 karakter.
  function snippet(msg) {
    var bubble = msg.querySelector('.msg-bubble');
    var text = (bubble ? bubble.textContent : msg.textContent) || '';
    text = text.replace(/\s+/g, ' ').trim();
    if (text.length > MAX_QUOTE) text = text.slice(0, MAX_QUOTE - 1).trimEnd() + '…';
    return text;
  }

  // `> @Nama: "cuplikan" | ` — kosong bila nama/isi tidak terbaca.
  function buildQuote(msg) {
    var name = senderName(msg);
    var text = snippet(msg);
    if (!name || !text) return '';
    return '> @' + name + ': "' + text + '" | ';
  }

  function showChip(state) {
    if (!state.chip) return;
    state.chip.hidden = false;
    var label = state.chip.querySelector('.chat-reply-chip-name');
    if (label) label.textContent = '@' + state.name;
  }

  function hideChip(state) {
    if (state.chip) state.chip.hidden = true;
  }

  // Mulai membalas: ganti kutipan lama (bila ada) dengan yang baru, lalu
  // sisipkan di awal kolom — ketikan yang sudah ada tetap terjaga di
  // belakang kutipan. Beri tahu penghitung karakter lewat event input.
  function startReply(state, msg) {
    var quote = buildQuote(msg);
    if (!quote || !state.input) return;
    var cur = state.input.value || '';
    if (state.quote && cur.indexOf(state.quote) === 0) cur = cur.slice(state.quote.length);
    state.input.value = quote + cur;
    state.quote = quote;
    state.name = senderName(msg);
    showChip(state);
    state.input.focus();
    state.input.dispatchEvent(new Event('input', { bubbles: true }));
  }

  // Batalkan balasan: buang kutipan dari awal kolom (bila masih di sana),
  // sembunyikan bar. Dipakai tombol ✕ pada bar.
  function cancelReply(state) {
    if (!state.input) return;
    var cur = state.input.value || '';
    if (state.quote && cur.indexOf(state.quote) === 0) {
      state.input.value = cur.slice(state.quote.length);
      state.input.dispatchEvent(new Event('input', { bubbles: true }));
    }
    state.quote = '';
    state.name = '';
    hideChip(state);
  }

  // Pasang bar "Membalas @Nama ✕" di atas kolom (sebelum .chat-input) +
  // pengamat input: bila kutipan hilang dari kolom (dihapus manual, atau
  // pesan terkirim → kolom dikosongkan app.js), bar ikut hilang.
  function attachComposer(state) {
    var input = state.input;
    if (!input || input.dataset.chatReplyAttached) return;
    input.dataset.chatReplyAttached = '1';
    var wrap = input.parentElement;
    var chip = document.createElement('div');
    chip.className = 'chat-reply-chip';
    chip.hidden = true;
    chip.innerHTML = '<span>Membalas <b class="chat-reply-chip-name"></b></span>'
      + '<button type="button" aria-label="Batalkan balasan">✕</button>';
    if (wrap && wrap.parentElement) wrap.parentElement.insertBefore(chip, wrap);
    else input.insertAdjacentElement('beforebegin', chip);
    state.chip = chip;
    chip.querySelector('button').addEventListener('click', function () { cancelReply(state); });
    input.addEventListener('input', function () {
      if (state.quote && (input.value || '').indexOf(state.quote) !== 0) {
        state.quote = '';
        state.name = '';
        hideChip(state);
      }
    });
    // Pesan terkirim → app.js mengosongkan kolom tanpa event input, jadi
    // bar harus ikut hilang lewat jalur kirimnya: tombol KIRIM + Enter
    // sama-sama memicu kirim — bersihkan state tertunda (setTimeout 0,
    // sesudah handler app.js membaca nilai kolom); nilai kolom TIDAK
    // disentuh di sini, supaya kutipan tetap terkirim.
    var clearAfterSend = function () {
      setTimeout(function () { state.quote = ''; state.name = ''; hideChip(state); }, 0);
    };
    var sendBtn = document.getElementById(input.id === 'chat-text' ? 'btn-send' : 'btn-dm-send');
    if (sendBtn) sendBtn.addEventListener('click', clearAfterSend);
    input.addEventListener('keydown', function (e) { if (e.key === 'Enter') clearAfterSend(); });
  }

  // Satu tombol ↩ per pesan, di dalam .msg-actions (di samping salin/
  // laporkan/blokir). Tombol yang sudah diikat ditandai data-reply-bound
  // supaya polling tidak mengikat ulang (pola salin).
  function bindMsg(msg, state) {
    if (!msg || msg.dataset.replyBound) return;
    var actions = msg.querySelector('.msg-actions');
    if (!actions) return;
    msg.dataset.replyBound = '1';
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('data-reply', '');
    btn.title = 'Balas pesan';
    btn.setAttribute('aria-label', 'Balas pesan');
    btn.textContent = '↩';
    btn.addEventListener('click', function () { startReply(state, msg); });
    actions.appendChild(btn);
  }

  function attach(list) {
    if (!list || list.dataset.chatReplyAttached) return;
    list.dataset.chatReplyAttached = '1';
    var inputId = INPUT_IDS[list.id];
    var input = inputId ? document.getElementById(inputId) : null;
    var state = { list: list, input: input, chip: null, quote: '', name: '' };
    if (input) attachComposer(state);
    var msgs = list.querySelectorAll('.msg');
    for (var i = 0; i < msgs.length; i++) bindMsg(msgs[i], state);
    // Polling app.js menambahkan pesan ke daftar yang sama — ikat tombol
    // pada pesan baru supaya balasan tetap bisa dipakai tanpa muat ulang.
    if (typeof MutationObserver === 'function') {
      var obs = new MutationObserver(function (mutations) {
        for (var a = 0; a < mutations.length; a++) {
          var added = mutations[a].addedNodes;
          for (var b = 0; b < added.length; b++) {
            var node = added[b];
            if (!node || node.nodeType !== 1) continue;
            if (node.classList && node.classList.contains('msg')) bindMsg(node, state);
            var nested = node.querySelectorAll ? node.querySelectorAll('.msg') : [];
            for (var c = 0; c < nested.length; c++) bindMsg(nested[c], state);
          }
        }
      });
      obs.observe(list, { childList: true });
    }
    list.__chatReplyState = state;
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

  // Kait tes (test/chat-reply-dom.js): memanggil attach()/buildQuote()
  // langsung pada daftar sintetis tanpa menunggu observer.
  window.__chatReply = { attach: attach, buildQuote: buildQuote, senderName: senderName, snippet: snippet, MAX_QUOTE: MAX_QUOTE, LIST_IDS: LIST_IDS };
})();
