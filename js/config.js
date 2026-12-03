export const STORAGE_KEYS = {
  SETTINGS: 'motoguard_settings_v1',
  INCIDENTS: 'motoguard_incidents_v1',
  OFFLINE_QUEUE: 'motoguard_offline_queue_v1',
  CALL_LOGS: 'motoguard_call_logs_v1',
  DEVICE_STATE: 'motoguard_device_state_v1',
};

export const CHANNEL_NAME = 'motoguard_iot_sync_v1';

export const DEFAULT_COORDS = {
  lat: -7.2758,
  lng: 112.7937,
  accuracy: 12,
  label: 'PENS Surabaya (Default)',
};

export const DEFAULT_SETTINGS = {
  // Kalibrasi deteksi jatuh (Proposal Bab 3.4)
  ambangMiring: 30, // derajat
  ambangJatuh: 55, // derajat
  durasiValidasi: 2.5, // detik kemiringan berkelanjutan sebelum JATUH
  jendelaRiwayatGerak: 10, // detik riwayat roda/gerak aktif sebelum jatuh
  wajibRiwayatGerak: true, // bedakan parkir miring vs jatuh setelah bergerak
  kecepatanMinimalGerak: 3.0, // km/jam agar dianggap bergerak

  // Parameter Hall Effect A3144 (untuk simulasi / ESP32)
  kelilingRoda: 1.85, // meter (estimasi ban motor ring 14/17)
  pulsaPerPutaran: 1,

  // Kalibrasi orientasi HP
  mountOrientation: 'portrait', // 'portrait' | 'landscape'
  zeroOffsetDeg: 0,

  // Identitas pengendara & perangkat (Lampiran 5)
  deviceId: 'MOTOR-PENS-01',
  riderName: 'Galley Drajad Satrio',
  riderNim: '2424600025',
  vehiclePlate: 'L 2026 PKM',
  vehicleModel: 'Sepeda Motor Uji PENS',
  emergencyPhone: '+6281234567890',

  // Integrasi Firebase RTDB (opsional)
  firebaseUrl: '',
  firebaseAuthToken: '',
  esp32PollIntervalMs: 1500,

  // Audio buzzer
  buzzerEnabled: true,
};

export const INCIDENT_STATUSES = ['BARU', 'DITERIMA', 'MENUJU LOKASI', 'SELESAI'];

export const SCENARIO_PRESETS = {
  normal: {
    id: 'normal',
    label: 'Berkendara Normal',
    description: 'Tegak ±3°, kecepatan 42 km/jam, getaran normal ~1.0 G.',
    tiltDeg: 3,
    speedKmh: 42,
    gForce: 1.02,
  },
  belok: {
    id: 'belok',
    label: 'Belok Normal',
    description: 'Miring 36° sementara (< durasi validasi) sambil melaju 35 km/jam.',
    tiltDeg: 36,
    speedKmh: 35,
    gForce: 1.28,
  },
  parkir: {
    id: 'parkir',
    label: 'Parkir Miring',
    description: 'Miring 62° dalam kondisi diam tanpa riwayat gerak (ditolak sebagai JATUH).',
    tiltDeg: 62,
    speedKmh: 0,
    gForce: 1.0,
  },
  jatuh: {
    id: 'jatuh',
    label: 'Jatuh Setelah Bergerak',
    description: 'Melaju 40 km/jam lalu tiba-tiba rebah 72° dan roda berhenti.',
    tiltDeg: 72,
    speedKmh: 40,
    gForce: 3.4,
    dropAfterMs: 900,
  },
};
