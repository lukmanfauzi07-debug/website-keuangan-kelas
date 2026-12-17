// ============================================================================
// js/kas-iuran.js — Buku Kas & Status Iuran Siswa (Terhubung ke Supabase)
// ============================================================================
import {
  supabase,
  initAuth,
  bayarIuranSiswa,
  batalIuranSiswa
} from "./auth.js";

// Pengaturan default iuran kelas (ubah sesuai kesepakatan kelas)
const NOMINAL_IURAN_DEFAULT = 5000;
const JUMLAH_MINGGU_PER_BULAN = 4;

// State lokal halaman
const state = {
  isBendahara: false,
  tabAktif: "transaksi", // "transaksi" | "iuran"
  tahun: new Date().getFullYear(),
  bulan: new Date().getMonth() + 1, // 1 - 12
  kataKunci: "",
  filterJenis: "semua",   // "semua" | "masuk" | "keluar"
  filterStatus: "semua",  // "semua" | "lunas" | "belum"
  transaksiBulan: [],
  daftarSiswa: [],
  daftarIuran: [],
  totalSaldoKeseluruhan: 0
};

// ----------------------------------------------------------------------------
// 1. UTILITAS FORMAT & KEAMANAN HTML
// ----------------------------------------------------------------------------
function formatRupiah(angka) {
  return "Rp " + Number(angka || 0).toLocaleString("id-ID");
}

function formatTanggal(tglISO) {
  if (!tglISO) return "-";
  const [thn, bln, hri] = tglISO.split("-").map(Number);
  return new Date(thn, bln - 1, hri).toLocaleDateString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric"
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

function rentangTanggalBulan(tahun, bulan) {
  const blnStr = String(bulan).padStart(2, "0");
  const hariTerakhir = new Date(tahun, bulan, 0).getDate();
  return {
    awal: `${tahun}-${blnStr}-01`,
    akhir: `${tahun}-${blnStr}-${String(hariTerakhir).padStart(2, "0")}`
  };
}

// ----------------------------------------------------------------------------
// 2. AMBIL DATA DARI SUPABASE
// ----------------------------------------------------------------------------
async function muatSemuaData() {
  tampilkanLoading();

  const { awal, akhir } = rentangTanggalBulan(state.tahun, state.bulan);

  const [resSaldo, resTransaksi, resSiswa, resIuran] = await Promise.all([
    // A. Ambil rekap bulanan dari view untuk menghitung total saldo keseluruhan secara cepat
    supabase.from("laporan_arus_kas_bulanan").select("arus_kas_bersih"),

    // B. Ambil rincian transaksi pada bulan yang dipilih
    supabase
      .from("transaksi")
      .select("id, tanggal, jenis, kategori, keterangan, nominal, bukti_nota_url")
      .gte("tanggal", awal)
      .lte("tanggal", akhir)
      .order("tanggal", { ascending: false })
      .order("dibuat_pada", { ascending: false }),

    // C. Ambil daftar siswa aktif urut nomor absen
    supabase
      .from("siswa")
      .select("id, nomor_absen, nama_lengkap")
      .eq("status_aktif", true)
      .order("nomor_absen", { ascending: true }),

    // D. Ambil catatan iuran pada tahun & bulan yang dipilih
    supabase
      .from("iuran")
      .select("id, siswa_id, minggu_ke, nominal, status, tanggal_bayar, transaksi_id")
      .eq("tahun", state.tahun)
      .eq("bulan", state.bulan)
  ]);

  const error = resSaldo.error || resTransaksi.error || resSiswa.error || resIuran.error;
  if (error) {
    tampilkanErrorTabel(`Gagal memuat data dari Supabase: ${error.message}`);
    return;
  }

  state.totalSaldoKeseluruhan = (resSaldo.data || []).reduce(
    (acc, row) => acc + Number(row.arus_kas_bersih || 0),
    0
  );
  state.transaksiBulan = resTransaksi.data || [];
  state.daftarSiswa = resSiswa.data || [];
  state.daftarIuran = resIuran.data || [];

  renderRingkasanAtas();
  renderTabAktif();
}

// ----------------------------------------------------------------------------
// 3. RENDER 3 KARTU RINGKASAN MINI
// ----------------------------------------------------------------------------
function renderRingkasanAtas() {
  const elSaldo = document.getElementById("ringkasan-saldo");
  const elIuranBulan = document.getElementById("ringkasan-iuran-bulan");
  const elBelumLunas = document.getElementById("ringkasan-belum-lunas");

  // Total iuran berstatus lunas pada bulan terpilih
  const totalIuranTerkumpul = state.daftarIuran
    .filter((item) => item.status === "lunas")
    .reduce((sum, item) => sum + Number(item.nominal || 0), 0);

  // Hitung siswa yang belum melunasi seluruh minggu (M1 - M4) bulan ini
  const lunasPerSiswa = new Map();
  for (const item of state.daftarIuran) {
    if (item.status === "lunas") {
      lunasPerSiswa.set(item.siswa_id, (lunasPerSiswa.get(item.siswa_id) || 0) + 1);
    }
  }

  const jumlahSiswaBelumLunas = state.daftarSiswa.filter(
    (s) => (lunasPerSiswa.get(s.id) || 0) < JUMLAH_MINGGU_PER_BULAN
  ).length;

  if (elSaldo) elSaldo.textContent = formatRupiah(state.totalSaldoKeseluruhan);
  if (elIuranBulan) elIuranBulan.textContent = formatRupiah(totalIuranTerkumpul);
  if (elBelumLunas) elBelumLunas.textContent = `${jumlahSiswaBelumLunas} Siswa`;
}

// ----------------------------------------------------------------------------
// 4. RENDER TAB 1: BUKU KAS (RIWAYAT TRANSAKSI)
// ----------------------------------------------------------------------------
function renderTabelTransaksi() {
  const tbody = document.getElementById("tbody-transaksi");
  const infoBaris = document.getElementById("info-baris-tabel");
  if (!tbody) return;

  const q = state.kataKunci.trim().toLowerCase();
  const dataTersaring = state.transaksiBulan.filter((trx) => {
    const cocokJenis = state.filterJenis === "semua" || trx.jenis === state.filterJenis;
    const cocokCari =
      !q ||
      trx.keterangan.toLowerCase().includes(q) ||
      trx.kategori.toLowerCase().includes(q);
    return cocokJenis && cocokCari;
  });

  if (dataTersaring.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="6" class="text-meta" style="padding: 32px 16px;">
          Belum ada transaksi yang sesuai filter pada periode ini.
        </td>
      </tr>`;
    if (infoBaris) infoBaris.textContent = "Menampilkan 0 transaksi";
    return;
  }

  // Petakan transaksi_id yang terikat ke tabel iuran agar bendahara tidak menghapusnya sembarangan
  const idTerikatIuran = new Set(
    state.daftarIuran.map((i) => i.transaksi_id).filter(Boolean)
  );

  tbody.innerHTML = dataTersaring
    .map((trx) => {
      const isMasuk = trx.jenis === "masuk";
      const kelasNominal = isMasuk ? "amount-in" : "amount-out";
      const tanda = isMasuk ? "+" : "-";
      const tautanNota = trx.bukti_nota_url
        ? `<div><a href="${escapeHtml(trx.bukti_nota_url)}" target="_blank" rel="noopener" class="text-meta" style="text-decoration: underline;">Lihat bukti nota</a></div>`
        : "";

      const terikatIuran = idTerikatIuran.has(trx.id);
      const tombolHapus = terikatIuran
        ? `<span class="text-meta" title="Batalkan lewat tab Status Iuran">Via Iuran</span>`
        : `<button type="button" class="btn btn-ghost btn-sm" data-action="hapus-transaksi" data-id="${trx.id}">Hapus</button>`;

      return `
        <tr>
          <td class="num" style="white-space: nowrap;">${formatTanggal(trx.tanggal)}</td>
          <td>
            <div>${escapeHtml(trx.keterangan)}</div>
            ${tautanNota}
          </td>
          <td><span class="text-meta">${escapeHtml(trx.kategori)}</span></td>
          <td>
            <span class="badge ${isMasuk ? "badge-lunas" : "badge-belum"}">
              ${isMasuk ? "Masuk" : "Keluar"}
            </span>
          </td>
          <td class="col-num ${kelasNominal}">${tanda} ${formatRupiah(trx.nominal)}</td>
          <td class="col-num bendahara-only">${tombolHapus}</td>
        </tr>`;
    })
    .join("");

  if (infoBaris) {
    infoBaris.textContent = `Menampilkan ${dataTersaring.length} dari ${state.transaksiBulan.length} transaksi`;
  }
}

// ----------------------------------------------------------------------------
// 5. RENDER TAB 2: STATUS IURAN SISWA (SINKRON DENGAN RPC)
// ----------------------------------------------------------------------------
function renderTabelIuran() {
  const tbody = document.getElementById("tbody-iuran");
  const infoBaris = document.getElementById("info-baris-tabel");
  if (!tbody) return;

  // Petakan iuran dengan kunci `${siswa_id}_${minggu_ke}`
  const petaIuran = new Map();
  for (const item of state.daftarIuran) {
    petaIuran.set(`${item.siswa_id}_${item.minggu_ke}`, item);
  }

  const q = state.kataKunci.trim().toLowerCase();
  const barisSiswa = state.daftarSiswa
    .map((siswa) => {
      let totalTerbayar = 0;
      let mingguLunas = 0;
      const daftarMinggu = [];

      for (let m = 1; m <= JUMLAH_MINGGU_PER_BULAN; m++) {
        const dataMinggu = petaIuran.get(`${siswa.id}_${m}`);
        const sudahLunas = dataMinggu?.status === "lunas";
        if (sudahLunas) {
          totalTerbayar += Number(dataMinggu.nominal || 0);
          mingguLunas += 1;
        }
        daftarMinggu.push({
          mingguKe: m,
          sudahLunas,
          iuranId: dataMinggu?.id || "",
          tanggalBayar: dataMinggu?.tanggal_bayar || ""
        });
      }

      const lunasPenuh = mingguLunas >= JUMLAH_MINGGU_PER_BULAN;
      return { siswa, totalTerbayar, lunasPenuh, daftarMinggu };
    })
    .filter((row) => {
      const cocokNama =
        !q ||
        row.siswa.nama_lengkap.toLowerCase().includes(q) ||
        String(row.siswa.nomor_absen).includes(q);
      const cocokStatus =
        state.filterStatus === "semua" ||
        (state.filterStatus === "lunas" && row.lunasPenuh) ||
        (state.filterStatus === "belum" && !row.lunasPenuh);
      return cocokNama && cocokStatus;
    });

  if (barisSiswa.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="5" class="text-meta" style="padding: 32px 16px;">
          Tidak ada data siswa yang cocok dengan filter.
        </td>
      </tr>`;
    if (infoBaris) infoBaris.textContent = "Menampilkan 0 siswa";
    return;
  }

  tbody.innerHTML = barisSiswa
    .map(({ siswa, totalTerbayar, lunasPenuh, daftarMinggu }) => {
      const pilMinggu = daftarMinggu
        .map((m) => {
          const kelas = m.sudahLunas ? "week-pill is-paid" : "week-pill";
          const judulTooltip = m.sudahLunas
            ? `Lunas pada ${formatTanggal(m.tanggalBayar)}${state.isBendahara ? " (klik untuk batalkan)" : ""}`
            : `Belum lunas${state.isBendahara ? " (klik untuk tandai lunas)" : ""}`;

          // Untuk Bendahara: tombol interaktif; Untuk Siswa: penanda baca saja
          if (state.isBendahara) {
            return `
              <button
                type="button"
                class="${kelas}"
                style="cursor: pointer;"
                title="${judulTooltip}"
                data-action="toggle-iuran"
                data-status="${m.sudahLunas ? "lunas" : "belum_lunas"}"
                data-iuran-id="${m.iuranId}"
                data-siswa-id="${siswa.id}"
                data-minggu="${m.mingguKe}"
              >M${m.mingguKe}</button>`;
          }

          return `<span class="${kelas}" title="${judulTooltip}">M${m.mingguKe}</span>`;
        })
        .join("");

      return `
        <tr>
          <td class="num">${String(siswa.nomor_absen).padStart(2, "0")}</td>
          <td><strong>${escapeHtml(siswa.nama_lengkap)}</strong></td>
          <td><div class="week-dots">${pilMinggu}</div></td>
          <td class="col-num">${formatRupiah(totalTerbayar)}</td>
          <td>
            <span class="badge ${lunasPenuh ? "badge-lunas" : "badge-belum"}">
              ${lunasPenuh ? "Lunas" : "Belum Lunas"}
            </span>
          </td>
        </tr>`;
    })
    .join("");

  const totalTunggakan = barisSiswa.reduce((acc, row) => {
    const targetBulan = JUMLAH_MINGGU_PER_BULAN * NOMINAL_IURAN_DEFAULT;
    return acc + Math.max(0, targetBulan - row.totalTerbayar);
  }, 0);

  if (infoBaris) {
    infoBaris.textContent = `Menampilkan ${barisSiswa.length} siswa • Estimasi tunggakan tertampil: ${formatRupiah(totalTunggakan)}`;
  }
}

function renderTabAktif() {
  const panelTransaksi = document.getElementById("panel-transaksi");
  const panelIuran = document.getElementById("panel-iuran");
  const filterJenis = document.getElementById("filter-jenis");
  const filterStatus = document.getElementById("filter-status-iuran");

  const isTabTransaksi = state.tabAktif === "transaksi";
  if (panelTransaksi) panelTransaksi.hidden = !isTabTransaksi;
  if (panelIuran) panelIuran.hidden = isTabTransaksi;
  if (filterJenis) filterJenis.hidden = !isTabTransaksi;
  if (filterStatus) filterStatus.hidden = isTabTransaksi;

  document.querySelectorAll("[data-tab]").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.tab === state.tabAktif);
  });

  if (isTabTransaksi) {
    renderTabelTransaksi();
  } else {
    renderTabelIuran();
  }
}

function tampilkanLoading() {
  const pesan = `<tr><td colspan="6" class="text-meta" style="padding: 28px 16px;">Memuat data kas kelas...</td></tr>`;
  const tbodyTrx = document.getElementById("tbody-transaksi");
  const tbodyIuran = document.getElementById("tbody-iuran");
  if (tbodyTrx) tbodyTrx.innerHTML = pesan;
  if (tbodyIuran) tbodyIuran.innerHTML = pesan;
}

function tampilkanErrorTabel(pesan) {
  const html = `<tr><td colspan="6" style="padding: 24px 16px;"><div class="form-error">${escapeHtml(pesan)}</div></td></tr>`;
  const tbodyTrx = document.getElementById("tbody-transaksi");
  const tbodyIuran = document.getElementById("tbody-iuran");
  if (tbodyTrx) tbodyTrx.innerHTML = html;
  if (tbodyIuran) tbodyIuran.innerHTML = html;
}

// ----------------------------------------------------------------------------
// 6. AKSI BENDAHARA (TOGGLE IURAN VIA RPC & HAPUS TRANSAKSI)
// ----------------------------------------------------------------------------
async function handleToggleIuran(btn) {
  if (!state.isBendahara) return;

  const sedangLunas = btn.dataset.status === "lunas";
  if (sedangLunas && !confirm("Batalkan status lunas minggu ini? Pemasukan terkait di Buku Kas juga akan dihapus.")) {
    return;
  }

  btn.disabled = true;
  try {
    if (sedangLunas) {
      await batalIuranSiswa(btn.dataset.iuranId);
    } else {
      await bayarIuranSiswa({
        siswaId: btn.dataset.siswaId,
        tahun: state.tahun,
        bulan: state.bulan,
        mingguKe: Number(btn.dataset.minggu),
        nominal: NOMINAL_IURAN_DEFAULT
      });
    }
    await muatSemuaData();
  } catch (err) {
    alert(err.message);
    btn.disabled = false;
  }
}

async function handleHapusTransaksi(btn) {
  if (!state.isBendahara) return;
  if (!confirm("Hapus transaksi ini secara permanen dari Buku Kas?")) return;

  btn.disabled = true;
  const { error } = await supabase
    .from("transaksi")
    .delete()
    .eq("id", btn.dataset.id);

  if (error) {
    alert(`Gagal menghapus transaksi: ${error.message}`);
    btn.disabled = false;
    return;
  }

  await muatSemuaData();
}

// ----------------------------------------------------------------------------
// 7. INISIALISASI EVENT & HALAMAN
// ----------------------------------------------------------------------------
function pasangEventListener() {
  // Switch Tab
  document.querySelectorAll("[data-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.tabAktif = btn.dataset.tab;
      renderTabAktif();
    });
  });

  // Input Bulan (YYYY-MM)
  const inputBulan = document.getElementById("filter-bulan");
  if (inputBulan) {
    inputBulan.value = `${state.tahun}-${String(state.bulan).padStart(2, "0")}`;
    inputBulan.addEventListener("change", () => {
      if (!inputBulan.value) return;
      const [thn, bln] = inputBulan.value.split("-").map(Number);
      state.tahun = thn;
      state.bulan = bln;
      muatSemuaData();
    });
  }

  // Pencarian teks
  const inputCari = document.getElementById("filter-cari");
  if (inputCari) {
    inputCari.addEventListener("input", () => {
      state.kataKunci = inputCari.value;
      renderTabAktif();
    });
  }

  // Filter Jenis Transaksi (Tab 1)
  const selectJenis = document.getElementById("filter-jenis");
  if (selectJenis) {
    selectJenis.addEventListener("change", () => {
      state.filterJenis = selectJenis.value;
      renderTabelTransaksi();
    });
  }

  // Filter Status Iuran (Tab 2)
  const selectStatus = document.getElementById("filter-status-iuran");
  if (selectStatus) {
    selectStatus.addEventListener("change", () => {
      state.filterStatus = selectStatus.value;
      renderTabelIuran();
    });
  }

  // Delegasi klik untuk tombol di dalam tabel
  document.addEventListener("click", (e) => {
    const btnIuran = e.target.closest("[data-action='toggle-iuran']");
    if (btnIuran) {
      handleToggleIuran(btnIuran);
      return;
    }

    const btnHapus = e.target.closest("[data-action='hapus-transaksi']");
    if (btnHapus) {
      handleHapusTransaksi(btnHapus);
    }
  });
}

async function initHalamanKasIuran() {
  const profil = await initAuth();
  state.isBendahara = profil?.peran === "bendahara";

  pasangEventListener();
  await muatSemuaData();
}

initHalamanKasIuran();