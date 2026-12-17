// ============================================================================
// js/auth.js — Autentikasi Bendahara, Route Guard, Mode UI, & RPC Iuran
// ============================================================================
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

// Ganti dengan kredensial proyek dari Dashboard Supabase -> Project Settings -> API
const SUPABASE_URL = "https://PROYEK-ANDA.supabase.co";
const SUPABASE_ANON_KEY = "MASUKKAN_SUPABASE_ANON_KEY_ANDA";

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// Pengaturan batas waktu sesi tidak aktif (2 jam)
const IDLE_TIMEOUT_MS = 2 * 60 * 60 * 1000;
const LAST_ACTIVE_KEY = "kas_kelas_last_active";
let idleTimer = null;

// ----------------------------------------------------------------------------
// 1. CEK PROFIL PENGGUNA & STATUS BENDAHARA
// ----------------------------------------------------------------------------
export async function getProfilAktif() {
  const { data: { session }, error: sessionError } = await supabase.auth.getSession();
  if (sessionError || !session) return null;

  // Cek apakah sesi sudah melewati batas 2 jam tidak aktif
  const lastActive = Number(localStorage.getItem(LAST_ACTIVE_KEY) || 0);
  if (lastActive && Date.now() - lastActive > IDLE_TIMEOUT_MS) {
    await logoutBendahara({ redirect: false });
    return null;
  }

  const { data: profil, error: profilError } = await supabase
    .from("pengguna")
    .select("id, nama_lengkap, peran")
    .eq("id", session.user.id)
    .single();

  if (profilError || !profil) return null;
  return profil;
}

// ----------------------------------------------------------------------------
// 2. SINKRONISASI TAMPILAN CSS (.mode-bendahara) & ROUTE GUARD
// ----------------------------------------------------------------------------
function terapkanModeUI(profil) {
  const isBendahara = profil?.peran === "bendahara";

  // Aktifkan/nonaktifkan kelas CSS dari style.css
  document.body.classList.toggle("mode-bendahara", isBendahara);

  // Tampilkan nama bendahara di elemen header (jika elemen tersedia)
  const elNama = document.querySelector("[data-nama-pengguna]");
  if (elNama) {
    elNama.textContent = isBendahara ? profil.nama_lengkap : "";
  }

  if (isBendahara) {
    mulaiPantauAktivitas();
  } else {
    hentikanPantauAktivitas();
  }

  return isBendahara;
}

/**
 * Jalankan di awal setiap halaman.
 * Untuk bendahara.html, panggil: initAuth({ wajibBendahara: true })
 */
export async function initAuth({ wajibBendahara = false } = {}) {
  const profil = await getProfilAktif();
  const isBendahara = terapkanModeUI(profil);

  // Route Guard: cegah akses langsung ke bendahara.html jika bukan bendahara
  if (wajibBendahara && !isBendahara) {
    const tujuan = encodeURIComponent(window.location.pathname.split("/").pop() || "bendahara.html");
    window.location.replace(`login.html?redirect=${tujuan}`);
    return null;
  }

  // Pasang event listener untuk semua tombol logout di halaman
  document.querySelectorAll("[data-action='logout']").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      logoutBendahara();
    });
  });

  // Jaga sinkronisasi status login jika bendahara keluar dari tab browser lain
  supabase.auth.onAuthStateChange(async (event) => {
    if (event === "SIGNED_OUT") {
      terapkanModeUI(null);
      if (wajibBendahara) {
        window.location.replace("login.html");
      }
    }
  });

  return profil;
}

// ----------------------------------------------------------------------------
// 3. LOGIN & LOGOUT BENDAHARA
// ----------------------------------------------------------------------------
export async function loginBendahara(email, password) {
  const { data, error } = await supabase.auth.signInWithPassword({
    email: email.trim(),
    password
  });

  if (error) {
    throw new Error("Email atau kata sandi tidak sesuai.");
  }

  // Pastikan akun yang login benar-benar memiliki peran 'bendahara' di tabel pengguna
  const { data: profil, error: profilError } = await supabase
    .from("pengguna")
    .select("id, nama_lengkap, peran")
    .eq("id", data.user.id)
    .single();

  if (profilError || !profil || profil.peran !== "bendahara") {
    await supabase.auth.signOut();
    throw new Error("Akun ini tidak memiliki hak akses Bendahara.");
  }

  localStorage.setItem(LAST_ACTIVE_KEY, String(Date.now()));
  terapkanModeUI(profil);
  return profil;
}

export async function logoutBendahara({ redirect = true } = {}) {
  hentikanPantauAktivitas();
  localStorage.removeItem(LAST_ACTIVE_KEY);
  await supabase.auth.signOut();
  terapkanModeUI(null);

  if (redirect) {
    window.location.replace("index.html");
  }
}

// ----------------------------------------------------------------------------
// 4. PEMANTAU BATAS WAKTU SESI (IDLE TIMEOUT 2 JAM)
// ----------------------------------------------------------------------------
function catatAktivitas() {
  localStorage.setItem(LAST_ACTIVE_KEY, String(Date.now()));
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    alert("Sesi Bendahara berakhir karena tidak ada aktivitas selama 2 jam.");
    logoutBendahara();
  }, IDLE_TIMEOUT_MS);
}

function mulaiPantauAktivitas() {
  catatAktivitas();
  ["click", "keydown", "touchstart"].forEach((evt) => {
    window.addEventListener(evt, catatAktivitas, { passive: true });
  });
}

function hentikanPantauAktivitas() {
  clearTimeout(idleTimer);
  ["click", "keydown", "touchstart"].forEach((evt) => {
    window.removeEventListener(evt, catatAktivitas);
  });
}

// ----------------------------------------------------------------------------
// 5. PEMANGGIL RPC SINKRONISASI IURAN <-> BUKU KAS
// ----------------------------------------------------------------------------
export async function bayarIuranSiswa({ siswaId, tahun, bulan, mingguKe, nominal }) {
  const { data, error } = await supabase.rpc("bayar_iuran_siswa", {
    p_siswa_id: siswaId,
    p_tahun: tahun,
    p_bulan: bulan,
    p_minggu_ke: mingguKe,
    p_nominal: nominal
  });

  if (error) {
    throw new Error(error.message || "Gagal mencatat pelunasan iuran.");
  }
  return data;
}

export async function batalIuranSiswa(iuranId) {
  const { data, error } = await supabase.rpc("batal_iuran_siswa", {
    p_iuran_id: iuranId
  });

  if (error) {
    throw new Error(error.message || "Gagal membatalkan pelunasan iuran.");
  }
  return data;
}