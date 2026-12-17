// ============================================================================
// js/app.js — Logika Halaman Dashboard Ringkasan (index.html)
// ============================================================================
import { supabase, initAuth } from "./auth.js";

const JUMLAH_MINGGU_PER_BULAN = 4;

const NAMA_BULAN = [
  "Januari", "Februari", "Maret", "April", "Mei", "Juni",
  "Juli", "Agustus", "September", "Oktober", "November", "Desember"
];

// ----------------------------------------------------------------------------
// 1. UTILITAS FORMAT & TANGGAL LOKAL
// ----------------------------------------------------------------------------
function formatRupiah(angka) {
  const nilai = Number(angka || 0);
  const abs = Math.abs(nilai).toLocaleString("id-ID");
  return nilai < 0 ? `- Rp ${abs}` : `Rp ${abs}`;
}

function formatTanggalPendek(tglISO) {
  if (!tglISO) return "-";
  const [thn, bln, hri] = tglISO.split("-").map(Number);
  return new Date(thn, bln - 1, hri).toLocaleDateString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric"
  });
}

function formatWaktuDiperbarui(timestampISO) {
  if (!timestampISO) return "Belum ada transaksi";
  const waktu = new Date(timestampISO);
  if (Number.isNaN(waktu.getTime())) return "-";
  return waktu.toLocaleDateString("id-ID", {
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  });
}

function escapeHtml(teks) {
  return String(teks ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function rentangBulanBerjalan() {
  const sekarang = new Date();
  const tahun = sekarang.getFullYear();
  const bulan = sekarang.getMonth() + 1;
  const blnStr = String(bulan).padStart(2, "0");
  const hariTerakhir = new Date(tahun, bulan, 0).getDate();

  return {
    tahun,
    bulan,
    labelBulan: `${NAMA_BULAN[bulan - 1]} ${tahun}`,
    awal: `${tahun}-${blnStr}-01`,
    akhir: `${tahun}-${blnStr}-${String(hariTerakhir).padStart(2, "0")}`
  };
}

function setTeks(id, teks) {
  const el = document.getElementById(id);
  if (el) el.textContent = teks;
}

function tampilkanError(pesan) {
  const box = document.getElementById("dashboard-error");
  if (!box) return;
  box.textContent = pesan;
  box.hidden = false;
}

// ----------------------------------------------------------------------------
// 2. MUAT DATA DASHBOARD DARI SUPABASE
// ----------------------------------------------------------------------------
async function muatDataDashboard() {
  const periode = rentangBulanBerjalan();
  setTeks("dashboard-periode-aktif", periode.labelBulan);
  setTeks("dashboard-iuran-periode", `Rekap ${periode.labelBulan}`);

  const [
    resSaldo,
    resBulanIni,
    resTerbaru,
    resSiswa,
    resIuran
  ] = await Promise.all([
    // A. Total saldo keseluruhan dari view laporan_arus_kas_bulanan
    supabase.from("laporan_arus_kas_bulanan").select("arus_kas_bersih"),

    // B. Seluruh transaksi pada bulan berjalan untuk hitung ringkasan masuk/keluar
    supabase
      .from("transaksi")
      .select("jenis, nominal")
      .gte("tanggal", periode.awal)
      .lte("tanggal", periode.akhir),

    // C. Lima transaksi paling baru
    supabase
      .from("transaksi")
      .select("tanggal, jenis, kategori, keterangan, nominal, bukti_nota_url, dibuat_pada")
      .order("tanggal", { ascending: false })
      .order("dibuat_pada", { ascending: false })
      .limit(5),

    // D. Daftar ID siswa aktif
    supabase
      .from("siswa")
      .select("id")
      .eq("status_aktif", true),

    // E. Catatan iuran yang sudah lunas pada bulan berjalan
    supabase
      .from("iuran")
      .select("siswa_id")
      .eq("tahun", periode.tahun)
      .eq("bulan", periode.bulan)
      .eq("status", "lunas")
  ]);

  const error =
    resSaldo.error ||
    resBulanIni.error ||
    resTerbaru.error ||
    resSiswa.error ||
    resIuran.error;

  if (error) {
    tampilkanError(`Gagal memuat ringkasan kas dari Supabase: ${error.message}`);
    const tbody = document.getElementById("tbody-transaksi-terbaru");
    if (tbody) {
      tbody.innerHTML = `<tr><td colspan="4" class="text-meta" style="padding: 24px 16px;">Data belum dapat ditampilkan.</td></tr>`;
    }
    return;
  }

  renderSaldoDanArusKas(resSaldo.data || [], resBulanIni.data || [], resTerbaru.data || []);
  renderTabelTerbaru(resTerbaru.data || []);
  renderRingkasanIuran(resSiswa.data || [], resIuran.data || []);
}

// ----------------------------------------------------------------------------
// 3. RENDER KOMPONEN DASHBOARD
// ----------------------------------------------------------------------------
function renderSaldoDanArusKas(rekapSaldo, transaksiBulan, transaksiTerbaru) {
  const totalSaldo = rekapSaldo.reduce(
    (sum, row) => sum + Number(row.arus_kas_bersih || 0),
    0
  );

  let totalMasuk = 0;
  let jumlahMasuk = 0;
  let totalKeluar = 0;
  let jumlahKeluar = 0;

  for (const trx of transaksiBulan) {
    const nominal = Number(trx.nominal || 0);
    if (trx.jenis === "masuk") {
      totalMasuk += nominal;
      jumlahMasuk += 1;
    } else if (trx.jenis === "keluar") {
      totalKeluar += nominal;
      jumlahKeluar += 1;
    }
  }

  // Ambil waktu pembaruan terakhir dari transaksi paling baru
  const terakhir = transaksiTerbaru[0];
  const teksPembaruan = terakhir
    ? formatWaktuDiperbarui(terakhir.dibuat_pada || terakhir.tanggal)
    : "Belum ada transaksi";

  setTeks("dashboard-saldo", formatRupiah(totalSaldo));
  setTeks("dashboard-terakhir-diperbarui", teksPembaruan);
  setTeks("dashboard-masuk-bulan", `+ ${formatRupiah(totalMasuk)}`);
  setTeks("dashboard-jumlah-masuk", `${jumlahMasuk} transaksi masuk`);
  setTeks("dashboard-keluar-bulan", `- ${formatRupiah(totalKeluar)}`);
  setTeks("dashboard-jumlah-keluar", `${jumlahKeluar} transaksi keluar`);
}

function renderTabelTerbaru(daftar) {
  const tbody = document.getElementById("tbody-transaksi-terbaru");
  if (!tbody) return;

  if (daftar.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="4" class="text-meta" style="padding: 28px 16px;">
          Belum ada transaksi yang tercatat.
        </td>
      </tr>`;
    return;
  }

  tbody.innerHTML = daftar
    .map((trx) => {
      const isMasuk = trx.jenis === "masuk";
      const kelasNominal = isMasuk ? "amount-in" : "amount-out";
      const tanda = isMasuk ? "+" : "-";
      const tautanNota = trx.bukti_nota_url
        ? `<div><a href="${escapeHtml(trx.bukti_nota_url)}" target="_blank" rel="noopener" class="text-meta" style="text-decoration: underline;">Bukti nota</a></div>`
        : "";

      return `
        <tr>
          <td class="num" style="white-space: nowrap;">${formatTanggalPendek(trx.tanggal)}</td>
          <td>
            <div>${escapeHtml(trx.keterangan)}</div>
            ${tautanNota}
          </td>
          <td><span class="text-meta">${escapeHtml(trx.kategori)}</span></td>
          <td class="col-num ${kelasNominal}">${tanda} ${formatRupiah(trx.nominal)}</td>
        </tr>`;
    })
    .join("");
}

function renderRingkasanIuran(daftarSiswa, daftarIuranLunas) {
  const idSiswaAktif = new Set(daftarSiswa.map((s) => s.id));
  const hitungLunasPerSiswa = new Map();

  for (const item of daftarIuranLunas) {
    if (!idSiswaAktif.has(item.siswa_id)) continue;
    hitungLunasPerSiswa.set(
      item.siswa_id,
      (hitungLunasPerSiswa.get(item.siswa_id) || 0) + 1
    );
  }

  const totalSiswa = daftarSiswa.length;
  let sudahBayarPenuh = 0;

  for (const siswa of daftarSiswa) {
    if ((hitungLunasPerSiswa.get(siswa.id) || 0) >= JUMLAH_MINGGU_PER_BULAN) {
      sudahBayarPenuh += 1;
    }
  }

  const belumLunas = Math.max(0, totalSiswa - sudahBayarPenuh);

  setTeks("dashboard-sudah-bayar", `${sudahBayarPenuh} Siswa`);
  setTeks("dashboard-belum-bayar", `${belumLunas} Siswa`);
  setTeks("dashboard-total-siswa", `${totalSiswa} Siswa`);
}

// ----------------------------------------------------------------------------
// 4. INISIALISASI HALAMAN
// ----------------------------------------------------------------------------
async function initDashboard() {
  await initAuth(); // Publik: aktifkan Mode Bendahara jika sedang login
  await muatDataDashboard();
}

initDashboard();