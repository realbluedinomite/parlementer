// Parlementer — Partisipasi pemilih pemilu (v8.0.79, Lane 5).
// Halaman Pemilu (#/elections) selama ini hanya menampilkan jumlah suara
// per partai/kandidat — pemilih tidak tahu berapa banyak warga yang sudah
// ikut memilih dari seluruh warga berhak pilih. Kini tiap pemilu yang
// sudah dibuka/ditutup menampilkan "N dari M warga memilih (P%)" —
// M = warga negara pemilu itu (wilayah asal di negara itu —
// citizens.home_region_id -> regions.country_id), N = warga yang sudah
// memberi suara (baris election_votes, satu baris per warga).
// Modul terpisah (bukan di app.js — ambang 10.479 baris): fungsi murni
// supaya bisa diuji langsung dari tes DOM. Pemilu terjadwal tidak
// menampilkan apa-apa (belum ada yang bisa memilih).
function electionTurnoutText(e) {
  if (!e || e.status === 'scheduled') return '';
  const voters = Math.max(0, Number(e.voters) || 0);
  const eligible = Math.max(0, Number(e.eligible) || 0);
  if (!eligible) return '';
  const pct = Math.round((voters / eligible) * 100);
  return ` · 🗳️ ${voters} dari ${eligible} warga memilih (${pct}%)`;
}
