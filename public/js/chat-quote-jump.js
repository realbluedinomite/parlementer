// Parlementer — lompat ke pesan asli dari kutipan balasan (v8.1.72, Lane 10 — poles berkelanjutan).
// Balas pesan (v8.1.64) mengutip pesan yang dituju sebagai teks biasa di awal
// balasan (`> @Nama: "cuplikan" | `) — tapi kutipan itu mati: pembaca tidak
// bisa melihat pesan aslinya tanpa menggulir manual mencari di tengah
// obrolan ramai. Modul ini menambahkan tombol ⤴ "Lihat pesan asli" di
// .msg-actions tiap pesan balasan: ketuk → daftar menggulir ke pesan asli
// (pengirim sama + isi diawali cuplikan kutipan) dan menyorotnya sebentar
// (.msg-flash, hilang ~1,6 detik). Tombol HANYA muncul bila pesan asli
// masih tampil di daftar — balasan yang aslinya sudah terpotong (di luar
// 100 pesan terakhir / 200 batas render) tidak mendapat tombol, supaya
// tidak ada tombol yang mengecewakan saat diklik.
// Modul mandiri (bukan bagian app.js — app.js sudah di ambang 11.028
// baris): ia mengawasi DOM lewat MutationObserver karena daftar pesan
// dirender dinamis oleh app.js (route #/chat dan #/messages/:id), lalu
// memasang tombol begitu pesan balasan muncul. Pesan baru dari polling
// (tiap 5 detik) ikut mendapat tombol lewat observer childList pada daftar
// — tanpa perubahan app.js sama sekali. Cuplikan terpotong di 80 karakter
// (pola chat-reply.js) dicocokkan sebagai awalan isi pesan asli, jadi
// kutipan yang terpotong '…' tetap menemukan aslinya.
(function () {
  var LIST_IDS = ['chat-list', 'dm-list'];
  var FLASH_MS = 1600;

  function norm(text) {
    return (text || '').replace(/\s+/g, ' ').trim();
  }

  // Nama pengirim dari .msg-name: ambil simpul teks pertama saja — buang
  // " ◆" premium + gelar di belakangnya (itu simpul terpisah). Sama seperti
  // chat-reply.js supaya nama kutipan cocok dengan nama di daftar.
  function senderName(msg) {
    var nameEl = msg.querySelector('.msg-name');
    if (!nameEl) return '';
    var node = nameEl.firstChild;
    var raw = (node && node.nodeType === 3 ? node.textContent : nameEl.textContent) || '';
    return raw.trim();
  }

  function bubbleText(msg) {
    var bubble = msg.querySelector('.msg-bubble');
    return norm(bubble ? bubble.textContent : msg.textContent);
  }

  // Urai kutipan di awal isi pesan: `> @Nama: "cuplikan" | ` → { name, snippet }.
  // Pencarian penutup memakai '" | ' pertama — cuplikan dibuat chat-reply.js
  // maksimal 80 karakter, jadi penutup hampir selalu yang pertama sesudah
  // pembuka; isi balasan sendiri baru sesudah penutup itu.
  function parseQuote(text) {
    var t = norm(text);
    if (t.indexOf('> @') !== 0) return null;
    var open = t.indexOf(': "');
    if (open < 0) return null;
    var name = t.slice(3, open).trim();
    var rest = t.slice(open + 3);
    var end = rest.indexOf('" | ');
    if (end < 0) return null;
    var snippet = rest.slice(0, end);
    if (!name || !snippet) return null;
    return { name: name, snippet: snippet };
  }

  // Pesan asli = pesan TERAKHIR sebelum pesan ini, pengirimnya sama dengan
  // nama kutipan, dan isinya diawali cuplikan (tanpa '…' pemotong).
  function findTarget(list, msg, quote) {
    var needle = quote.snippet.replace(/…$/, '');
    if (!needle) return null;
    var msgs = list.querySelectorAll('.msg');
    var target = null;
    for (var i = 0; i < msgs.length; i++) {
      if (msgs[i] === msg) break;
      if (senderName(msgs[i]) === quote.name && bubbleText(msgs[i]).indexOf(needle) === 0) target = msgs[i];
    }
    return target;
  }

  // Gulir ke pesan asli (tengah daftar) + sorot sebentar. scrollIntoView
  // dijaga (jsdom/tes tidak memilikinya) — sorot tetap jalan tanpanya.
  function jumpTo(target) {
    if (!target) return;
    try {
      if (typeof target.scrollIntoView === 'function') {
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    } catch (e) { /* abaikan */ }
    target.classList.add('msg-flash');
    setTimeout(function () { target.classList.remove('msg-flash'); }, FLASH_MS);
  }

  // Satu tombol ⤴ per pesan balasan, di dalam .msg-actions (di samping
  // balas/salin/laporkan/blokir). Pesan biasa, balasan tanpa kutipan yang
  // bisa diurai, dan balasan yang aslinya tidak tampil TIDAK mendapat
  // tombol. Tombol yang sudah diproses ditandai data-quote-jump-bound
  // supaya polling tidak mengikat ulang (pola salin/balas).
  function bindMsg(msg, list) {
    if (!msg || msg.dataset.quoteJumpBound) return;
    var actions = msg.querySelector('.msg-actions');
    if (!actions) return;
    msg.dataset.quoteJumpBound = '1';
    var quote = parseQuote(bubbleText(msg));
    if (!quote) return;
    var target = findTarget(list, msg, quote);
    if (!target) return;
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('data-quote-jump', '');
    btn.title = 'Lihat pesan asli';
    btn.setAttribute('aria-label', 'Lihat pesan asli');
    btn.textContent = '⤴';
    btn.addEventListener('click', function () { jumpTo(target); });
    actions.appendChild(btn);
  }

  function attach(list) {
    if (!list || list.dataset.chatQuoteJumpAttached) return;
    list.dataset.chatQuoteJumpAttached = '1';
    var msgs = list.querySelectorAll('.msg');
    for (var i = 0; i < msgs.length; i++) bindMsg(msgs[i], list);
    // Polling app.js menambahkan pesan ke daftar yang sama — ikat tombol
    // pada pesan balasan baru supaya lompat tetap bisa dipakai tanpa muat ulang.
    if (typeof MutationObserver === 'function') {
      var obs = new MutationObserver(function (mutations) {
        for (var a = 0; a < mutations.length; a++) {
          var added = mutations[a].addedNodes;
          for (var b = 0; b < added.length; b++) {
            var node = added[b];
            if (!node || node.nodeType !== 1) continue;
            if (node.classList && node.classList.contains('msg')) bindMsg(node, list);
            var nested = node.querySelectorAll ? node.querySelectorAll('.msg') : [];
            for (var c = 0; c < nested.length; c++) bindMsg(nested[c], list);
          }
        }
      });
      obs.observe(list, { childList: true });
    }
    list.__chatQuoteJumpList = list;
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

  // Kait tes (test/chat-quote-jump-dom.js): memanggil attach()/parseQuote()/
  // findTarget() langsung pada daftar sintetis tanpa menunggu observer.
  window.__chatQuoteJump = { attach: attach, parseQuote: parseQuote, findTarget: findTarget, senderName: senderName, bubbleText: bubbleText, FLASH_MS: FLASH_MS, LIST_IDS: LIST_IDS };
})();
