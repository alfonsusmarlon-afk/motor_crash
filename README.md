# MotoGuard IoT — Sistem Deteksi Jatuh, Pemutusan Mesin, dan Pemanggilan Ambulans Otomatis pada Sepeda Motor

Aplikasi web statis (siap deploy di **GitHub Pages**) yang mengimplementasikan rancangan proposal PKM-KI Kelompok 3 (D4 Teknologi Rekayasa Internet, PENS Surabaya).

Pada tahap pengembangan awal ini, fungsi sensor **MPU6050 (kemiringan)**, **Hall Effect A3144 (riwayat gerak)**, dan **GPS NEO-6M** dialihkan sementara ke **sensor smartphone (Gyroscope/DeviceOrientation, Accelerometer/DeviceMotion, dan Geolocation API)** serta **Mode Simulasi**. Saat perangkat keras **ESP32** siap, website sudah menyediakan mode polling Firebase RTDB dan kontrak payload JSON yang tinggal dihubungkan tanpa mengubah antarmuka.

---

## Fitur Utama

1. **Tiga Sumber Data Sensor Fleksibel (`js/sensors.js`)**
   - **Sensor HP (Gyro + GPS)**: Membaca kemiringan real-time via `DeviceOrientationEvent`, benturan via `DeviceMotionEvent`, serta koordinat & kecepatan via `navigator.geolocation.watchPosition`. Mendukung kalibrasi titik `0°`, pilihan orientasi pemasangan (`Portrait` / `Landscape`), izin sensor iOS 13+, dan *Screen Wake Lock*.
   - **Simulasi Pengujian**: Slider kemiringan (`-90°` s.d. `90°`), kecepatan (`0–100 km/jam`), G-Force, serta 4 skenario uji cepat sesuai **Tabel 3.2 Proposal** (*Normal*, *Belok Normal*, *Parkir Miring*, dan *Jatuh Setelah Bergerak*).
   - **ESP32 (Firebase RTDB)**: Polling node `/devices/{deviceId}.json` dari Firebase Realtime Database.

2. **Mesin Status Deteksi Jatuh (`js/detector.js`)**
   - Status utama: `NORMAL`, `MIRING`, `JATUH`.
   - **Validasi Konteks Gerak**: Membedakan motor **parkir miring** vs **jatuh setelah bergerak** (menghitung jendela riwayat gerak/putaran roda agar roda yang berhenti mendadak saat kecelakaan tetap memicu deteksi).
   - **Latching Engine Cut-Off & Buzzer (`js/audio.js`)**: Setelah `JATUH` terkonfirmasi melewati durasi validasi, relay cut-off terkunci (`TERPUTUS`) dan alarm buzzer berbunyi hingga dilakukan **Reset Manual**.

3. **Dua Peran Website + Integrasi (`index.html`, `js/store.js`, `js/map.js`)**
   - **Pengendara & Sensor HP**: Indikator horizon motor, grafik kemiringan 30 detik terakhir, peta lokasi langsung (Leaflet + OpenStreetMap), riwayat kejadian, serta simulasi putus jaringan (*Offline Queue* dengan ID unik `INC-YYYYMMDD-HHMMSS-XXXX` anti-duplikasi).
   - **Petugas Ambulans**: Daftar insiden real-time (tersinkron antar-tab via `BroadcastChannel` atau lintas perangkat via Firebase RTDB), pembaruan status `BARU → DITERIMA → MENUJU LOKASI → SELESAI`, tombol rute Google Maps, `tel:` & WhatsApp, serta log simulasi panggilan suara **Twilio Voice API**.
   - **Integrasi ESP32**: Pratinjau payload JSON live dan template kode Arduino C++ (`WiFiClientSecure` + `HTTPClient` HTTPS REST `PUT`).

---

## Cara Deploy ke GitHub Pages

Karena aplikasi ini murni **HTML + CSS + ES Modules JS tanpa build step**, deployment sangat cepat:

1. Buat repository baru di GitHub (misalnya `motoguard-iot`).
2. Upload seluruh file proyek ini (`index.html`, `.nojekyll`, `css/`, `js/`, `README.md`) ke branch `main`.
   ```bash
   git init
   git add .
   git commit -m "Initial MotoGuard IoT web app"
   git branch -M main
   git remote add origin https://github.com/USERNAME/motoguard-iot.git
   git push -u origin main
   ```
3. Buka repository di GitHub → **Settings** → **Pages**.
4. Pada bagian **Build and deployment**:
   - **Source**: pilih `Deploy from a branch`
   - **Branch**: pilih `main` dan folder `/ (root)`, lalu klik **Save**.
5. Tunggu 1–2 menit hingga URL HTTPS aktif (`https://USERNAME.github.io/motoguard-iot/`).

> **Penting:** Browser mobile (Android Chrome & iOS Safari) **mewajibkan HTTPS** agar `DeviceOrientationEvent` (Gyroscope) dan `Geolocation API` (GPS) diizinkan. URL GitHub Pages otomatis menggunakan HTTPS sehingga siap langsung dicoba di HP.

---

## Cara Menguji Menggunakan HP

1. Buka URL GitHub Pages di browser HP (Chrome Android atau Safari iOS).
2. Pilih tab sumber sensor **Sensor HP (Gyro + GPS)** lalu tekan **Aktifkan Gyro & GPS HP** (pada iOS, ketuk *Allow* pada pop-up izin sensor gerak & lokasi).
3. Posisikan HP tegak di dudukan motor/meja, lalu tekan **Kalibrasi Titik 0°**.
4. Uji skenario **Parkir Miring**: miringkan HP > 55° dalam keadaan diam (kecepatan GPS 0 km/j) → status tetap `MIRING` (tidak memicu `JATUH`).
5. Untuk uji **Jatuh Setelah Bergerak** di dalam ruangan (saat GPS indoor masih 0 km/j), gunakan tab **Simulasi Pengujian** → tekan **Simulasi Jatuh (40 km/j → 72°)** atau buka **Kalibrasi & Profil** dan nonaktifkan sementara opsi *Wajibkan riwayat gerak* untuk uji kemiringan HP di meja.

---

## Integrasi ESP32 & Firebase Realtime Database (Tahap Berikutnya)

1. Buat proyek di [Firebase Console](https://console.firebase.google.com/) dan aktifkan **Realtime Database**.
2. Salin URL database (contoh: `https://motoguard-pens-default-rtdb.asia-southeast1.firebasedatabase.app`).
3. Di aplikasi web, klik **Kalibrasi & Profil**, masukkan URL Firebase RTDB tersebut, lalu simpan.
4. Di firmware ESP32, kirim `HTTP PUT` ke `/devices/{deviceId}.json` dan `/incidents/{incidentId}.json` sesuai template pada tab **Integrasi ESP32**.
5. Pindahkan sumber sensor di website ke tab **ESP32 (Firebase RTDB)** dan klik **Mulai Polling Firebase ESP32**.
