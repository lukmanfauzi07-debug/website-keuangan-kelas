// ============================================================================
// js/laporan.js — Laporan Arus Kas Masuk & Keluar (Terhubung ke Supabase)
// ============================================================================
import { supabase, initAuth } from "./auth.js";

const NAMA_BULAN = [
  "Januari", "Februari", "Maret", "April", "Mei", "Juni",
  "Juli", "Agustus", "September", "Oktober", "November", "Desember"
];

const NAMA_BULAN_SINGKAT = [
  "Jan", "Feb", "Mar", "Apr", "Mei", "Jun",
  "Jul", "Agu", "Sep", "Okt", "Nov", "Des"
];

const state = {
  tipePeriode: "bulanan", // "bulanan" | "semester-1" | "semester-2" | "tahunan"
  tahun: new Date().getFullYear(),
  bulan: new Date().getMonth() + 1,
  rekapBulanan: [],       // Data langsung dari view laporan_arus_kas_bulanan
  transaksiPeriode: [],   // Rincian transaksi periode terpilih
  ringkasan: {
    saldoAwal: 0,
    totalMasuk: 0,
    totalKeluar: 0,
    arusKasBersih: 0,
    saldoAkhir: 0
  }
};

// ----------------------------------------------------------------------------
// 1. UTILITAS FORMAT & PERIODE
// ----------------------------------------------------------------------------
function formatRupiah(angka) {
  return "Rp " + Math.abs(Number(angka || 0)).toLocaleString("id-ID");
}

function formatRupiahBertanda(angka) {
  const nilai = Number(angka || 0);
  const tanda = nilai > 0 ? "+ " : nilai < 0 ? "- " : "";
  return `${tanda}${formatRupiah(nilai)}`;
}

function escapeHtml(teks) {
  return String(teks ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function hitungRentangPeriode() {
  const thn = state.tahun;
  let bulanMulai = state.bulan;
  let bulanAkhir = state.bulan;
  let label = `${NAMA_BULAN[state.bulan - 1]} ${thn}`;

  if (state.tipePeriode === "semester-1") {
    bulanMulai = 1;
    bulanAkhir = 6;
    label = `Semester 1 (Jan–Jun ${thn})`;
  } else if (state.tipePeriode === "semester-2") {
    bulanMulai = 7;
    bulanAkhir = 12;
    label = `Semester 2 (Jul–Des ${thn})`;
  } else if (state.tipePeriode === "tahunan") {
    bulanMulai = 1;
    bulanAkhir = 12;
    label = `Tahun ${thn}`;
  }

  const hariTerakhir = new Date(thn, bulanAkhir, 0).getDate();
  const tanggalMulai = `${thn}-${String(bulanMulai).padStart(2, "0")}-01`;
  const tanggalAkhir = `${thn}-${String(bulanAkhir).padStart(2, "0")}-${String(hariTerakhir).padStart(2, "0")}`;

  return { tahun: thn, bulanMulai, bulanAkhir, tanggalMulai, tanggalAkhir, label };
}

// ----------------------------------------------------------------------------
// 2. AMBIL DATA DARI VIEW & TABEL TRANSAKSI SUPABASE
// ----------------------------------------------------------------------------
async function muatLaporan() {
  const periode = hitungRentangPeriode();

  const [resView, resTransaksi] = await Promise.all([
    // A. Baca view laporan_arus_kas_bulanan untuk Saldo Awal & Grafik Tren Bulanan
    supabase
      .from("laporan_arus_kas_bulanan")
      .select("tahun, bulan, total_masuk, total_keluar, arus_kas_bersih")
      .order("tahun", { ascending: false })
      .order("bulan", { ascending: false }),

    // B. Baca rincian transaksi pada periode aktif untuk pengelompokan per kategori
    supabase
      .from("transaksi")
      .select("tanggal, jenis, kategori, keterangan, nominal")
      .gte("tanggal", periode.tanggalMulai)
      .lte("tanggal", periode.tanggalAkhir)
      .order("tanggal", { ascending: true })
  ]);

  if (resView.error || resTransaksi.error) {
    const pesan = (resView.error || resTransaksi.error).message;
    tampilkanErrorLaporan(`Gagal memuat laporan arus kas: ${pesan}`);
    return;
  }

  state.rekapBulanan = resView.data || [];
  state.transaksiPeriode = resTransaksi.data || [];

  hitungRingkasanKeuangan(periode);
  renderFocalPoint(periode);
  renderRincianKategori();
  renderGrafikBulanan();
  renderRekapitulasi();
}

function hitungRingkasanKeuangan(periode) {
  // Saldo Awal = akumulasi arus kas bersih seluruh bulan sebelum periode aktif
  const saldoAwal = state.rekapBulanan
    .filter(
      (r) =>
        r.tahun < periode.tahun ||
        (r.tahun === periode.tahun && r.bulan < periode.bulanMulai)
    )
    .reduce((sum, r) => sum + Number(r.arus_kas_bersih || 0), 0);

  let totalMasuk = 0;
  let totalKeluar = 0;

  for (const trx of state.transaksiPeriode) {
    const nom = Number(trx.nominal || 0);
    if (trx.jenis === "masuk") totalMasuk += nom;
    else if (trx.jenis === "keluar") totalKeluar += nom;
  }

  const arusKasBersih = totalMasuk - totalKeluar;
  const saldoAkhir = saldoAwal + arusKasBersih;

  state.ringkasan = { saldoAwal, totalMasuk, totalKeluar, arusKasBersih, saldoAkhir };
}

// ----------------------------------------------------------------------------
// 3. RENDER KOMPONEN LAPORAN
// ----------------------------------------------------------------------------
function renderFocalPoint(periode) {
  const elLabel = document.getElementById("laporan-periode-label");
  const elBersih = document.getElementById("arus-kas-bersih");
  const elSaldoAwal = document.getElementById("saldo-awal");
  const elSaldoAkhir = document.getElementById("saldo-akhir");

  const { saldoAwal, arusKasBersih, saldoAkhir } = state.ringkasan;

  if (elLabel) elLabel.textContent = `Arus Kas Bersih (${periode.label})`;
  if (elBersih) {
    elBersih.textContent = formatRupiahBertanda(arusKasBersih);
    elBersih.classList.toggle("amount-in", arusKasBersih > 0);
  }
  if (elSaldoAwal) elSaldoAwal.textContent = formatRupiah(saldoAwal);
  if (elSaldoAkhir) elSaldoAkhir.textContent = formatRupiah(saldoAkhir);
}

function kelompokkanPerKategori(jenis) {
  const peta = new Map();
  for (const trx of state.transaksiPeriode) {
    if (trx.jenis !== jenis) continue;
    const kat = trx.kategori || "Lainnya";
    peta.set(kat, (peta.get(kat) || 0) + Number(trx.nominal || 0));
  }
  // Urutkan dari nominal terbesar ke terkecil agar mudah dipindai
  return [...peta.entries()].sort((a, b) => b[1] - a[1]);
}

function renderDaftarKategori(elementId, daftar, kelasNominal) {
  const ul = document.getElementById(elementId);
  if (!ul) return;

  if (daftar.length === 0) {
    ul.innerHTML = `<li class="cashflow-row"><span class="text-meta">Belum ada data pada periode ini</span><span class="num text-meta">Rp 0</span></li>`;
    return;
  }

  ul.innerHTML = daftar
    .map(
      ([kategori, total]) => `
        <li class="cashflow-row">
          <span>${escapeHtml(kategori)}</span>
          <span class="num ${kelasNominal}">${formatRupiah(total)}</span>
        </li>`
    )
    .join("");
}

function renderRincianKategori() {
  renderDaftarKategori("list-kas-masuk", kelompokkanPerKategori("masuk"), "amount-in");
  renderDaftarKategori("list-kas-keluar", kelompokkanPerKategori("keluar"), "amount-out");

  const elTotalMasuk = document.getElementById("total-kas-masuk");
  const elTotalKeluar = document.getElementById("total-kas-keluar");

  if (elTotalMasuk) elTotalMasuk.textContent = formatRupiah(state.ringkasan.totalMasuk);
  if (elTotalKeluar) elTotalKeluar.textContent = formatRupiah(state.ringkasan.totalKeluar);
}

function renderGrafikBulanan() {
  const container = document.getElementById("grafik-arus-kas");
  if (!container) return;

  // Ambil 6 bulan terbaru dari view lalu balik urutannya menjadi kronologis (kiri ke kanan)
  const dataGrafik = state.rekapBulanan.slice(0, 6).reverse();

  if (dataGrafik.length === 0) {
    container.innerHTML = `<p class="text-meta">Belum ada data transaksi untuk ditampilkan pada grafik.</p>`;
    return;
  }

  const nilaiMaks = Math.max(
    1,
    ...dataGrafik.flatMap((d) => [Number(d.total_masuk || 0), Number(d.total_keluar || 0)])
  );

  container.innerHTML = dataGrafik
    .map((item) => {
      const masuk = Number(item.total_masuk || 0);
      const keluar = Number(item.total_keluar || 0);
      const tinggiMasuk = masuk > 0 ? Math.max(6, Math.round((masuk / nilaiMaks) * 100)) : 0;
      const tinggiKeluar = keluar > 0 ? Math.max(6, Math.round((keluar / nilaiMaks) * 100)) : 0;
      const labelBulan = `${NAMA_BULAN_SINGKAT[item.bulan - 1]} ${String(item.tahun).slice(-2)}`;

      return `
        <div class="bar-group">
          <div class="bar-pair">
            <div
              class="bar bar-in"
              style="height: ${tinggiMasuk}%;"
              title="Kas Masuk ${labelBulan}: ${formatRupiah(masuk)}"
            ></div>
            <div
              class="bar bar-out"
              style="height: ${tinggiKeluar}%;"
              title="Kas Keluar ${labelBulan}: ${formatRupiah(keluar)}"
            ></div>
          </div>
          <span class="bar-label">${labelBulan}</span>
        </div>`;
    })
    .join("");
}

function renderRekapitulasi() {
  const { saldoAwal, totalMasuk, totalKeluar, saldoAkhir } = state.ringkasan;

  const setTeks = (id, nilai) => {
    const el = document.getElementById(id);
    if (el) el.textContent = nilai;
  };

  setTeks("rekap-saldo-awal", formatRupiah(saldoAwal));
  setTeks("rekap-kas-masuk", `+ ${formatRupiah(totalMasuk)}`);
  setTeks("rekap-kas-keluar", `- ${formatRupiah(totalKeluar)}`);
  setTeks("rekap-saldo-akhir", formatRupiah(saldoAkhir));
  setTeks(
    "tanggal-cetak",
    new Date().toLocaleDateString("id-ID", {
      day: "numeric",
      month: "long",
      year: "numeric"
    })
  );
}

function tampilkanErrorLaporan(pesan) {
  const wadah = document.getElementById("laporan-error");
  if (wadah) {
    wadah.textContent = pesan;
    wadah.hidden = false;
  } else {
    alert(pesan);
  }
}

// ----------------------------------------------------------------------------
// 4. EKSPOR CSV & CETAK PDF
// ----------------------------------------------------------------------------
function unduhLaporanCSV() {
  const periode = hitungRentangPeriode();
  const { saldoAwal, totalMasuk, totalKeluar, arusKasBersih, saldoAkhir } = state.ringkasan;

  const baris = [
    ["Laporan Arus Kas Kelas", periode.label],
    [],
    ["Saldo Awal", saldoAwal],
    ["Total Kas Masuk", totalMasuk],
    ["Total Kas Keluar", totalKeluar],
    ["Arus Kas Bersih", arusKasBersih],
    ["Saldo Akhir", saldoAkhir],
    [],
    ["Tanggal", "Jenis", "Kategori", "Keterangan", "Nominal"],
    ...state.transaksiPeriode.map((t) => [
      t.tanggal,
      t.jenis,
      t.kategori,
      t.keterangan,
      t.nominal
    ])
  ];

  const csvString = baris
    .map((cols) =>
      cols.map((val) => `"${String(val ?? "").replaceAll('"', '""')}"`).join(",")
    )
    .join("\n");

  const blob = new Blob(["\uFEFF" + csvString], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const tautan = document.createElement("a");
  tautan.href = url;
  tautan.download = `laporan-kas-${periode.tanggalMulai}-sd-${periode.tanggalAkhir}.csv`;
  tautan.click();
  URL.revokeObjectURL(url);
}

// ----------------------------------------------------------------------------
// 5. INISIALISASI FILTER & HALAMAN
// ----------------------------------------------------------------------------
function pasangEventListener() {
  const selectTipe = document.getElementById("filter-tipe-periode");
  const inputBulan = document.getElementById("filter-periode-bulan");
  const selectTahun = document.getElementById("filter-periode-tahun");
  const btnCetak = document.getElementById("btn-cetak-pdf");
  const btnCsv = document.getElementById("btn-ekspor-csv");

  if (inputBulan) {
    inputBulan.value = `${state.tahun}-${String(state.bulan).padStart(2, "0")}`;
    inputBulan.addEventListener("change", () => {
      if (!inputBulan.value) return;
      const [thn, bln] = inputBulan.value.split("-").map(Number);
      state.tahun = thn;
      state.bulan = bln;
      if (selectTahun) selectTahun.value = String(thn);
      muatLaporan();
    });
  }

  if (selectTahun) {
    selectTahun.value = String(state.tahun);
    selectTahun.addEventListener("change", () => {
      state.tahun = Number(selectTahun.value);
      muatLaporan();
    });
  }

  if (selectTipe) {
    selectTipe.addEventListener("change", () => {
      state.tipePeriode = selectTipe.value;
      // Sembunyikan pemilih bulan saat mode semester/tahunan aktif
      if (inputBulan) inputBulan.hidden = state.tipePeriode !== "bulanan";
      if (selectTahun) selectTahun.hidden = state.tipePeriode === "bulanan";
      muatLaporan();
    });
  }

  if (btnCetak) {
    btnCetak.addEventListener("click", () => window.print());
  }

  if (btnCsv) {
    btnCsv.addEventListener("click", unduhLaporanCSV);
  }
}

async function initHalamanLaporan() {
  const profil = await initAuth();

  // Otomatis isi nama bendahara di blok pengesahan jika sedang login
  const elNamaBendahara = document.getElementById("nama-bendahara");
  if (elNamaBendahara && profil?.nama_lengkap) {
    elNamaBendahara.textContent = profil.nama_lengkap;
  }

  pasangEventListener();
  await muatLaporan();
}

initHalamanLaporan();