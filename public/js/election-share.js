// Parlementer — Persentase suara pemilu (v8.1.10, Lane 5).
// Halaman Pemilu (#/elections) selama ini hanya menampilkan jumlah suara
// mentah ("60 suara") + proyeksi kursi (parlemen) — pemilih tidak bisa
// melihat sekilas seberapa besar dukungan tiap partai/kandidat. Kini tiap
// baris menampilkan pangsa suaranya — "60 suara · 60%" (parlemen) dan
// "12 suara · 40%" (presiden). Total dihitung dari baris yang tampil
// (API /api/elections sudah mengembalikan votes per partai/kandidat,
// tanpa perubahan API).
// Modul terpisah (bukan di app.js — ambang 10.630 baris): fungsi murni
// supaya bisa diuji langsung dari tes DOM. Berlaku untuk kedua jenis
// baris: partai parlemen (baris punya `id` = id partai) dan kandidat
// presiden (baris punya `citizen_id` — `id` barisnya adalah id baris
// election_candidates, bukan id warga, jadi pencocokan memakai
// citizen_id bila ada).
// Catatan pembulatan: pangsa dibulatkan ke persen terdekat per baris,
// jadi jumlah pangsa bisa 99% / 101% — itu tampilan, bukan alokasi
// (alokasi kursi tetap memakai rumus projectParliamentSeats di
// election-seats.js). Bila belum ada suara sama sekali (total 0,
// mis. pemilu terjadwal / baru dibuka) tidak tampil apa-apa.
function electionSharePct(votes, total) {
  const t = Math.max(0, Number(total) || 0);
  if (!t) return null;
  const v = Math.max(0, Number(votes) || 0);
  return Math.round((v / t) * 100);
}
function electionShareText(rows, id) {
  if (!Array.isArray(rows) || !rows.length) return '';
  const total = rows.reduce((s, r) => s + Math.max(0, Number(r.votes) || 0), 0);
  if (!total) return '';
  const row = rows.find((r) => (r.citizen_id !== undefined ? r.citizen_id === id : r.id === id));
  if (!row) return '';
  const pct = electionSharePct(row.votes, total);
  return pct === null ? '' : ` · ${pct}%`;
}
