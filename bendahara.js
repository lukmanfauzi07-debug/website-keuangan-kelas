// ============================================================================
// js/bendahara.js — Panel Khusus Bendahara (bendahara.html)
// ============================================================================
import { supabase, initAuth, bayarIuranSiswa } from "./auth.js";

const BUCKET_NOTA = "bukti-nota";
const UKURAN_MAKS_NOTA_BYTE = 2 * 1024 * 1024; // 2 MB
const EKSTENSI_DIJINKAN = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp"
};

const state = {
  profil: null,
  daftarSiswa: [],
  iuranMingguAktif: new Map() // key: siswa_id -> objek baris iuran
};

// ----------------------------------------------------------------------------
// 1. UTILITAS UMUM & FEEDBACK ANTARMUKA
// ----------------------------------------------------------------------------
function tanggalHariIniLokal() {
  const now = new Date();
  const thn = now.getFullYear();
  const bln = String(now.getMonth() + 1).padStart(2, "0");
  const hri = String(now.getDate()).padStart(2, "0");
  return `${thn}-${bln}-${hri}`;
}

function bulanIniLokal() {
  const now = new Date();
  const thn = now.getFullYear();
  const bln = String(now.getMonth() + 1).padStart(2, "0");
  return `${thn}-${bln}`;
}

function formatRupiah(angka) {
  return "Rp " + Number(angka || 0).toLocaleString("id-ID");
}

function escapeHtml(teks) {
  return String(teks ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function tampilkanFeedback(idElemen, pesan, tipe = "success") {
  const box = document.getElementById(idElemen);
  if (!box) return;
  box.className = tipe === "error" ? "form-error" : "form-success";
  box.textContent = pesan;
  box.hidden = false;
}

function sembunyikanFeedback(idElemen) {
  const box = document.getElementById(idElemen);
  if (!box) return;
  box.hidden = true;
  box.textContent = "";
}

function buatIdAcak() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return Math.random().toString(36).slice(2, 12);
}

// ----------------------------------------------------------------------------
// 2. SINKRONISASI KATEGORI DENGAN JENIS TRANSAKSI
// ----------------------------------------------------------------------------
function sinkronkanOpsiKategori() {
  const selectJenis = document.getElementById("trx-jenis");
  const selectKategori = document.getElementById("trx-kategori");
  if (!selectJenis || !selectKategori) return;

  const labelTarget =
    selectJenis.value === "masuk" ? "Arus Kas Masuk" : "Arus Kas Keluar";

  let opsiPertamaValid = null;
  let opsiTerpilihValid = false;

  selectKategori.querySelectorAll("optgroup").forEach((grup) => {
    const cocok = grup.label === labelTarget;
    grup.hidden = !cocok;
    grup.disabled = !cocok;

    grup.querySelectorAll("option").forEach((opt) => {
      opt.hidden = !cocok;
      opt.disabled = !cocok;
      if (cocok) {
        if (!opsiPertamaValid) opsiPertamaValid = opt;
        if (opt.value === selectKategori.value) opsiTerpilihValid = true;
      }
    });
  });

  if (!opsiTerpilihValid && opsiPertamaValid) {
    selectKategori.value = opsiPertamaValid.value;
  }
}

// ----------------------------------------------------------------------------
// 3. UNGGAH BUKTI NOTA KE SUPABASE STORAGE
// ----------------------------------------------------------------------------
function validasiFileNota(file) {
  if (!EKSTENSI_DIJINKAN[file.type]) {
    throw new Error("Format bukti nota tidak didukung. Gunakan gambar JPG, PNG, atau WebP.");
  }
  if (file.size > UKURAN_MAKS_NOTA_BYTE) {
    throw new Error("Ukuran bukti nota melebihi batas maksimal 2 MB.");
  }
}

async function unggahBuktiNota(file, tanggalTransaksi) {
  validasiFileNota(file);

  const [tahun, bulan] = tanggalTransaksi.split("-");
  const ekstensi = EKSTENSI_DIJINKAN[file.type];
  const pathFile = `${tahun}/${bulan}/${Date.now()}-${buatIdAcak()}.${ekstensi}`;

  const { error: uploadError } = await supabase.storage
    .from(BUCKET_NOTA)
    .upload(pathFile, file, {
      contentType: file.type,
      cacheControl: "3600",
      upsert: false
    });

  if (uploadError) {
    throw new Error(`Gagal mengunggah bukti nota: ${uploadError.message}`);
  }

  const { data: publicUrlData } = supabase.storage
    .from(BUCKET_NOTA)
    .getPublicUrl(pathFile);

  return {
    pathFile,
    publicUrl: publicUrlData.publicUrl
  };
}

// ----------------------------------------------------------------------------
// 4. FORMULIR CATAT TRANSAKSI BARU
// ----------------------------------------------------------------------------
async function handleSimpanTransaksi(e) {
  e.preventDefault();
  sembunyikanFeedback("transaksi-feedback");

  const form = e.currentTarget;
  const btnSimpan = document.getElementById("btn-simpan-transaksi");
  const jenis = document.getElementById("trx-jenis").value;
  const tanggal = document.getElementById("trx-tanggal").value;
  const kategori = document.getElementById("trx-kategori").value;
  const nominal = Number(document.getElementById("trx-nominal").value);
  const keterangan = document.getElementById("trx-keterangan").value.trim();
  const inputFile = document.getElementById("trx-nota");
  const fileNota = inputFile?.files?.[0] || null;

  if (!tanggal) {
    tampilkanFeedback("transaksi-feedback", "Tanggal transaksi wajib diisi.", "error");
    return;
  }
  if (!Number.isFinite(nominal) || nominal <= 0 || !Number.isInteger(nominal)) {
    tampilkanFeedback("transaksi-feedback", "Nominal harus berupa bilangan bulat lebih dari Rp 0.", "error");
    return;
  }
  if (!keterangan) {
    tampilkanFeedback("transaksi-feedback", "Keterangan transaksi wajib diisi.", "error");
    return;
  }

  btnSimpan.disabled = true;
  btnSimpan.textContent = fileNota ? "Mengunggah & Menyimpan..." : "Menyimpan...";

  let pathTerunggah = null;

  try {
    let buktiNotaUrl = null;
    if (fileNota) {
      const hasilUnggah = await unggahBuktiNota(fileNota, tanggal);
      pathTerunggah = hasilUnggah.pathFile;
      buktiNotaUrl = hasilUnggah.publicUrl;
    }

    const { error: insertError } = await supabase.from("transaksi").insert({
      tanggal,
      jenis,
      kategori,
      keterangan,
      nominal,
      bukti_nota_url: buktiNotaUrl,
      dicatat_oleh: state.profil.id
    });

    if (insertError) {
      throw new Error(`Gagal menyimpan transaksi: ${insertError.message}`);
    }

    form.reset();
    document.getElementById("trx-tanggal").value = tanggalHariIniLokal();
    sinkronkanOpsiKategori();

    tampilkanFeedback(
      "transaksi-feedback",
      `Transaksi "${keterangan}" (${formatRupiah(nominal)}) berhasil dicatat ke Buku Kas.`,
      "success"
    );
  } catch (err) {
    // Hapus file nota dari Storage jika penyimpanan data transaksi ke tabel gagal
    if (pathTerunggah) {
      await supabase.storage.from(BUCKET_NOTA).remove([pathTerunggah]);
    }
    tampilkanFeedback("transaksi-feedback", err.message, "error");
  } finally {
    btnSimpan.disabled = false;
    btnSimpan.textContent = "Simpan Transaksi";
  }
}

// ----------------------------------------------------------------------------
// 5. FORMULIR TAMBAH SISWA BARU
// ----------------------------------------------------------------------------
async function handleTambahSiswa(e) {
  e.preventDefault();
  sembunyikanFeedback("siswa-feedback");

  const form = e.currentTarget;
  const btnSimpan = document.getElementById("btn-simpan-siswa");
  const nomorAbsen = Number(document.getElementById("siswa-absen").value);
  const namaLengkap = document.getElementById("siswa-nama").value.trim();

  if (!Number.isInteger(nomorAbsen) || nomorAbsen < 1 || nomorAbsen > 99) {
    tampilkanFeedback("siswa-feedback", "Nomor absen harus berupa angka bulat antara 1 sampai 99.", "error");
    return;
  }
  if (!namaLengkap) {
    tampilkanFeedback("siswa-feedback", "Nama lengkap siswa wajib diisi.", "error");
    return;
  }

  btnSimpan.disabled = true;
  btnSimpan.textContent = "Menyimpan...";

  try {
    const { error } = await supabase.from("siswa").insert({
      nomor_absen: nomorAbsen,
      nama_lengkap: namaLengkap,
      status_aktif: true
    });

    if (error) {
      if (error.code === "23505") {
        throw new Error(`Nomor absen ${nomorAbsen} sudah terdaftar. Gunakan nomor absen lain.`);
      }
      throw new Error(`Gagal menambahkan siswa: ${error.message}`);
    }

    form.reset();
    tampilkanFeedback(
      "siswa-feedback",
      `Siswa ${namaLengkap} (Absen ${nomorAbsen}) berhasil ditambahkan.`,
      "success"
    );

    await muatDataIuranMassal();
  } catch (err) {
    tampilkanFeedback("siswa-feedback", err.message, "error");
  } finally {
    btnSimpan.disabled = false;
    btnSimpan.textContent = "Tambahkan ke Daftar Kelas";
  }
}

// ----------------------------------------------------------------------------
// 6. PELUNASAN IURAN MINGGUAN MASSAL VIA RPC
// ----------------------------------------------------------------------------
function ambilPeriodeMassal() {
  const inputBulan = document.getElementById("massal-bulan")?.value || bulanIniLokal();
  const [tahun, bulan] = inputBulan.split("-").map(Number);
  const mingguKe = Number(document.getElementById("massal-minggu")?.value || 1);
  const nominal = Number(document.getElementById("massal-nominal")?.value || 0);
  return { tahun, bulan, mingguKe, nominal };
}

async function muatDataIuranMassal() {
  const tbody = document.getElementById("tbody-iuran-massal");
  if (tbody) {
    tbody.innerHTML = `<tr><td colspan="4" class="text-meta" style="padding: 28px 16px;">Memuat daftar siswa...</td></tr>`;
  }

  const { tahun, bulan, mingguKe } = ambilPeriodeMassal();

  const [resSiswa, resIuran] = await Promise.all([
    supabase
      .from("siswa")
      .select("id, nomor_absen, nama_lengkap")
      .eq("status_aktif", true)
      .order("nomor_absen", { ascending: true }),

    supabase
      .from("iuran")
      .select("id, siswa_id, status, tanggal_bayar")
      .eq("tahun", tahun)
      .eq("bulan", bulan)
      .eq("minggu_ke", mingguKe)
  ]);

  if (resSiswa.error || resIuran.error) {
    const pesan = (resSiswa.error || resIuran.error).message;
    tampilkanFeedback("massal-feedback", `Gagal memuat data iuran: ${pesan}`, "error");
    return;
  }

  state.daftarSiswa = resSiswa.data || [];
  state.iuranMingguAktif = new Map(
    (resIuran.data || []).map((row) => [row.siswa_id, row])
  );

  const elTotalSiswa = document.getElementById("panel-total-siswa");
  if (elTotalSiswa) elTotalSiswa.textContent = String(state.daftarSiswa.length);

  renderTabelMassal();
}

function renderTabelMassal() {
  const tbody = document.getElementById("tbody-iuran-massal");
  const chkSemua = document.getElementById("pilih-semua-iuran");
  if (!tbody) return;

  if (chkSemua) {
    chkSemua.checked = false;
    chkSemua.indeterminate = false;
  }

  if (state.daftarSiswa.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="4" class="text-meta" style="padding: 28px 16px;">
          Belum ada siswa aktif. Tambahkan siswa melalui formulir Tambah Siswa di atas.
        </td>
      </tr>`;
    perbaruiRingkasanPilihan();
    return;
  }

  tbody.innerHTML = state.daftarSiswa
    .map((siswa) => {
      const dataIuran = state.iuranMingguAktif.get(siswa.id);
      const sudahLunas = dataIuran?.status === "lunas";

      const checkboxHtml = sudahLunas
        ? `<input type="checkbox" disabled checked aria-label="${escapeHtml(siswa.nama_lengkap)} sudah lunas">`
        : `<input type="checkbox" class="chk-iuran-siswa" data-siswa-id="${siswa.id}" data-nama="${escapeHtml(siswa.nama_lengkap)}" aria-label="Pilih ${escapeHtml(siswa.nama_lengkap)}">`;

      const statusBadge = sudahLunas
        ? `<span class="badge badge-lunas">Lunas</span>`
        : `<span class="badge badge-belum">Belum Lunas</span>`;

      return `
        <tr>
          <td>${checkboxHtml}</td>
          <td class="num">${String(siswa.nomor_absen).padStart(2, "0")}</td>
          <td><strong>${escapeHtml(siswa.nama_lengkap)}</strong></td>
          <td>${statusBadge}</td>
        </tr>`;
    })
    .join("");

  const jumlahBelumLunas = tbody.querySelectorAll(".chk-iuran-siswa").length;
  if (chkSemua) chkSemua.disabled = jumlahBelumLunas === 0;

  perbaruiRingkasanPilihan();
}

function perbaruiRingkasanPilihan() {
  const semuaCheckbox = [...document.querySelectorAll(".chk-iuran-siswa")];
  const terpilih = semuaCheckbox.filter((cb) => cb.checked);
  const chkSemua = document.getElementById("pilih-semua-iuran");
  const teksRingkasan = document.getElementById("massal-ringkasan-pilihan");
  const btnSimpan = document.getElementById("btn-simpan-massal");
  const { nominal } = ambilPeriodeMassal();

  if (chkSemua && semuaCheckbox.length > 0) {
    chkSemua.checked = terpilih.length === semuaCheckbox.length;
    chkSemua.indeterminate = terpilih.length > 0 && terpilih.length < semuaCheckbox.length;
  }

  const totalUang = terpilih.length * (nominal > 0 ? nominal : 0);

  if (teksRingkasan) {
    teksRingkasan.textContent =
      terpilih.length > 0
        ? `${terpilih.length} siswa dipilih • Total masuk Buku Kas: ${formatRupiah(totalUang)}`
        : "0 siswa dipilih untuk dilunasi.";
  }

  if (btnSimpan) {
    btnSimpan.disabled = terpilih.length === 0;
  }
}

async function handleSimpanMassal() {
  sembunyikanFeedback("massal-feedback");

  const daftarCheckbox = [...document.querySelectorAll(".chk-iuran-siswa:checked")];
  if (daftarCheckbox.length === 0) return;

  const { tahun, bulan, mingguKe, nominal } = ambilPeriodeMassal();
  if (!Number.isInteger(nominal) || nominal <= 0) {
    tampilkanFeedback("massal-feedback", "Nominal iuran per siswa harus berupa bilangan bulat lebih dari Rp 0.", "error");
    return;
  }

  const totalNominal = daftarCheckbox.length * nominal;
  const konfirmasi = confirm(
    `Tandai lunas ${daftarCheckbox.length} siswa untuk Minggu ${mingguKe} (${bulan}/${tahun}) dengan total pemasukan ${formatRupiah(totalNominal)}?`
  );
  if (!konfirmasi) return;

  const btnSimpan = document.getElementById("btn-simpan-massal");
  btnSimpan.disabled = true;

  let jumlahBerhasil = 0;
  const daftarGagal = [];

  for (let i = 0; i < daftarCheckbox.length; i++) {
    const cb = daftarCheckbox[i];
    btnSimpan.textContent = `Menyimpan ${i + 1}/${daftarCheckbox.length}...`;

    try {
      await bayarIuranSiswa({
        siswaId: cb.dataset.siswaId,
        tahun,
        bulan,
        mingguKe,
        nominal
      });
      jumlahBerhasil += 1;
    } catch (err) {
      daftarGagal.push(`${cb.dataset.nama} (${err.message})`);
    }
  }

  btnSimpan.textContent = "Tandai Lunas Siswa Terpilih";
  await muatDataIuranMassal();

  if (daftarGagal.length === 0) {
    tampilkanFeedback(
      "massal-feedback",
      `${jumlahBerhasil} siswa berhasil ditandai lunas dan otomatis tercatat di Buku Kas.`,
      "success"
    );
  } else {
    tampilkanFeedback(
      "massal-feedback",
      `${jumlahBerhasil} berhasil, ${daftarGagal.length} gagal: ${daftarGagal.join("; ")}`,
      "error"
    );
  }
}

// ----------------------------------------------------------------------------
// 7. PASANG EVENT & INISIALISASI HALAMAN (ROUTE GUARD)
// ----------------------------------------------------------------------------
function pasangEventListener() {
  // Sinkronisasi opsi kategori berdasarkan jenis transaksi
  document.getElementById("trx-jenis")?.addEventListener("change", sinkronkanOpsiKategori);

  const formTransaksi = document.getElementById("form-transaksi");
  formTransaksi?.addEventListener("submit", handleSimpanTransaksi);
  formTransaksi?.addEventListener("reset", () => {
    setTimeout(() => {
      document.getElementById("trx-tanggal").value = tanggalHariIniLokal();
      sinkronkanOpsiKategori();
    }, 0);
  });

  // Tambah siswa baru
  document.getElementById("form-tambah-siswa")?.addEventListener("submit", handleTambahSiswa);

  // Filter & aksi iuran massal
  document.getElementById("massal-bulan")?.addEventListener("change", () => {
    sembunyikanFeedback("massal-feedback");
    muatDataIuranMassal();
  });
  document.getElementById("massal-minggu")?.addEventListener("change", () => {
    sembunyikanFeedback("massal-feedback");
    muatDataIuranMassal();
  });
  document.getElementById("massal-nominal")?.addEventListener("input", perbaruiRingkasanPilihan);

  document.getElementById("pilih-semua-iuran")?.addEventListener("change", (e) => {
    const centang = e.currentTarget.checked;
    document.querySelectorAll(".chk-iuran-siswa").forEach((cb) => {
      cb.checked = centang;
    });
    perbaruiRingkasanPilihan();
  });

  document.getElementById("tbody-iuran-massal")?.addEventListener("change", (e) => {
    if (e.target.classList.contains("chk-iuran-siswa")) {
      perbaruiRingkasanPilihan();
    }
  });

  document.getElementById("btn-simpan-massal")?.addEventListener("click", handleSimpanMassal);
}

async function initPanelBendahara() {
  // Sembunyikan konten sampai verifikasi hak akses selesai agar tidak berkedip
  const root = document.getElementById("panel-bendahara-root");
  if (root) root.style.visibility = "hidden";

  const profil = await initAuth({ wajibBendahara: true });
  if (!profil) return; // Dialihkan otomatis ke login.html

  state.profil = profil;
  if (root) root.style.visibility = "visible";

  // Set nilai tanggal & bulan default mengikuti waktu lokal perangkat
  const inputTanggal = document.getElementById("trx-tanggal");
  if (inputTanggal) inputTanggal.value = tanggalHariIniLokal();

  const inputBulanMassal = document.getElementById("massal-bulan");
  if (inputBulanMassal) inputBulanMassal.value = bulanIniLokal();

  sinkronkanOpsiKategori();
  pasangEventListener();
  await muatDataIuranMassal();
}

initPanelBendahara();