# MotoGuard IoT — Sistem Deteksi Jatuh, Pemutusan Mesin, dan Pemanggilan Ambulans Otomatis pada Sepeda Motor

Aplikasi web statis (siap deploy di **GitHub Pages**) yang mengimplementasikan rancangan proposal PKM-KI Kelompok 3 (D4 Teknologi Rekayasa Internet, PENS Surabaya).

Sistem ini dipisah menjadi **2 aplikasi halaman khusus yang berbagi 1 database (Firebase Realtime Database)**:
1. **Aplikasi Motor (`index.html`)** — Dipakai oleh **Pengendara** (atau nanti terhubung ke **ESP32**).
2. **Aplikasi Ambulans (`ambulance.html`)** — Dipakai oleh **Petugas Ambulans** untuk memantau motor aktif, menerima laporan jatuh secara real-time, melihat peta lokasi korban, dan memperbarui status penanganan.

---

## Fitur Utama

1. **Tiga Sumber Data Sensor Fleksibel (`js/sensors.js`)**
   - **Sensor HP (Gyro + GPS)**: Membaca kemiringan real-time via `DeviceOrientationEvent`, benturan via `DeviceMotionEvent`, serta koordinat & kecepatan via `navigator.geolocation.watchPosition`. Mendukung kalibrasi titik `0°`, orientasi `Portrait` / `Landscape`, izin sensor iOS 13+, dan *Screen Wake Lock*.
   - **Simulasi Pengujian**: Slider kemiringan (`-90°` s.d. `90°`), kecepatan (`0–100 km/jam`), G-Force, serta 4 skenario uji cepat sesuai **Tabel 3.2 Proposal** (*Normal*, *Belok Normal*, *Parkir Miring*, dan *Jatuh Setelah Bergerak*).
   - **ESP32 (Firebase RTDB)**: Polling node `/devices/{deviceId}.json` dari Firebase Realtime Database.

2. **Mesin Status Deteksi Jatuh (`js/detector.js`)**
   - Status utama: `NORMAL`, `MIRING`, `JATUH`.
   - **Validasi Konteks Gerak**: Membedakan motor **parkir miring** vs **jatuh setelah bergerak** (jendela riwayat gerak/putaran roda agar roda yang berhenti mendadak saat kecelakaan tetap memicu deteksi).
   - **Latching Engine Cut-Off & Buzzer (`js/audio.js`)**: Setelah `JATUH` terkonfirmasi melewati durasi validasi, relay cut-off terkunci (`TERPUTUS`) dan alarm buzzer berbunyi hingga dilakukan **Reset Manual**.

3. **Sinkronisasi 2 Arah via 1 Database (`js/store.js`)**
   - **Pengendara → Database → Ambulans**: Telemetri `/devices/{deviceId}`, laporan jatuh `/incidents/{incidentId}` (`BARU`), dan log panggilan `/callLogs/{callSid}` langsung tampil di layar **Aplikasi Ambulans (`ambulance.html`)** lengkap dengan notifikasi suara & peta Leaflet.
   - **Ambulans → Database → Pengendara**: Saat petugas mengubah status penanganan (`BARU → DITERIMA → MENUJU LOKASI → SELESAI`), status tersebut langsung tersinkron balik ke **Riwayat Kejadian** di **Aplikasi Motor (`index.html`)**.
   - **Antrean Offline Anti-Duplikasi**: Jika HP Pengendara putus internet saat jatuh, kejadian disimpan lokal dengan ID unik `INC-YYYYMMDD-HHMMSS-XXXX` dan dikirim ulang otomatis saat online kembali.

---

## Cara Menghubungkan 2 Perangkat (HP Pengendara ↔ Laptop/HP Ambulans)

1. Buka [Firebase Console](https://console.firebase.google.com/), buat proyek baru, lalu aktifkan **Realtime Database** (pilih lokasi terdekat, misalnya Singapore `asia-southeast1`, dan mulai dalam *Test Mode* untuk uji coba).
2. Salin URL database Anda, contoh:
   `https://motoguard-pens-default-rtdb.asia-southeast1.firebasedatabase.app`
3. Buka **Aplikasi Motor** (`https://USERNAME.github.io/motor_crash/`):
   - Klik **Kalibrasi & Database** → masukkan **URL Firebase RTDB** → klik **Simpan Pengaturan**.
   - Klik **Salin Link App Ambulans (Auto-Konek DB)** untuk menyalin link `ambulance.html?fb=...`.
4. Buka link tersebut di perangkat **Petugas Ambulans** — kedua aplikasi langsung terhubung ke satu database yang sama tanpa perlu mengetik ulang URL Firebase.

---

## Cara Deploy ke GitHub Pages

1. Push seluruh file proyek (`index.html`, `ambulance.html`, `.nojekyll`, `css/`, `js/`, `README.md`) ke branch `main`.
2. Buka repository di GitHub → **Settings** → **Pages**.
3. Pada **Build and deployment**:
   - **Source**: `Deploy from a branch`
   - **Branch**: `main`, folder `/ (root)`, lalu klik **Save**.
4. Akses via HTTPS:
   - **Aplikasi Motor**: `https://USERNAME.github.io/NAMA-REPO/`
   - **Aplikasi Ambulans**: `https://USERNAME.github.io/NAMA-REPO/ambulance.html`

> **Catatan:** Akses Gyroscope dan GPS pada browser Android/iOS **mewajibkan HTTPS**, yang otomatis aktif di GitHub Pages.
