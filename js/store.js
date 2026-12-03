import {
  CHANNEL_NAME,
  DEFAULT_COORDS,
  DEFAULT_SETTINGS,
  INCIDENT_STATUSES,
  STORAGE_KEYS,
} from './config.js';

function safeJsonParse(raw, fallback) {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function generateIncidentId(date = new Date()) {
  const pad = (n, len = 2) => String(n).padStart(len, '0');
  const y = date.getFullYear();
  const m = pad(date.getMonth() + 1);
  const d = pad(date.getDate());
  const hh = pad(date.getHours());
  const mm = pad(date.getMinutes());
  const ss = pad(date.getSeconds());
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `INC-${y}${m}${d}-${hh}${mm}${ss}-${rand}`;
}

export class DataStore {
  constructor() {
    this.listeners = new Set();
    this.channel =
      typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(CHANNEL_NAME) : null;

    this.settings = {
      ...DEFAULT_SETTINGS,
      ...safeJsonParse(localStorage.getItem(STORAGE_KEYS.SETTINGS), {}),
    };

    // Baca parameter ?fb=... dan ?token=... dari URL agar 2 perangkat mudah tersambung ke 1 database
    this.applyUrlConfigOverrides();

    this.incidents = safeJsonParse(localStorage.getItem(STORAGE_KEYS.INCIDENTS), []);
    this.offlineQueue = safeJsonParse(localStorage.getItem(STORAGE_KEYS.OFFLINE_QUEUE), []);
    this.callLogs = safeJsonParse(localStorage.getItem(STORAGE_KEYS.CALL_LOGS), []);
    this.deviceState = safeJsonParse(localStorage.getItem(STORAGE_KEYS.DEVICE_STATE), null);
    this.remoteDevices = {};

    this.simulateOffline = false;
    this.isSyncingQueue = false;
    this.cloudSyncTimer = null;
    this.cloudSyncStatus = {
      connected: false,
      lastSyncAt: null,
      lastError: '',
    };

    if (this.channel) {
      this.channel.addEventListener('message', (event) => {
        if (event.data?.type === 'SYNC_STATE') {
          this.reloadFromStorage();
          this.emit('sync');
        }
      });
    }

    window.addEventListener('storage', () => {
      this.reloadFromStorage();
      this.emit('sync');
    });

    window.addEventListener('online', () => {
      this.flushOfflineQueue();
      this.syncFromFirebase();
    });
  }

  applyUrlConfigOverrides() {
    try {
      const params = new URLSearchParams(window.location.search);
      const fb = params.get('fb');
      const token = params.get('token');
      let changed = false;

      if (fb && fb.trim().startsWith('http')) {
        this.settings.firebaseUrl = fb.trim().replace(/\/+$/, '');
        changed = true;
      }
      if (token !== null && token.trim() !== '') {
        this.settings.firebaseAuthToken = token.trim();
        changed = true;
      }
      if (changed) {
        localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(this.settings));
      }
    } catch {
      // Abaikan jika URL invalid
    }
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(reason) {
    for (const fn of this.listeners) {
      try {
        fn(reason, this);
      } catch {
        // Jaga listener lain tetap berjalan
      }
    }
  }

  broadcast() {
    if (this.channel) {
      try {
        this.channel.postMessage({ type: 'SYNC_STATE', at: Date.now() });
      } catch {
        // Abaikan
      }
    }
  }

  reloadFromStorage() {
    this.settings = {
      ...DEFAULT_SETTINGS,
      ...safeJsonParse(localStorage.getItem(STORAGE_KEYS.SETTINGS), {}),
    };
    this.incidents = safeJsonParse(localStorage.getItem(STORAGE_KEYS.INCIDENTS), []);
    this.offlineQueue = safeJsonParse(localStorage.getItem(STORAGE_KEYS.OFFLINE_QUEUE), []);
    this.callLogs = safeJsonParse(localStorage.getItem(STORAGE_KEYS.CALL_LOGS), []);
    this.deviceState = safeJsonParse(localStorage.getItem(STORAGE_KEYS.DEVICE_STATE), null);
  }

  isOnline() {
    return navigator.onLine && !this.simulateOffline;
  }

  setSimulateOffline(flag) {
    this.simulateOffline = Boolean(flag);
    this.emit('network');
    if (!this.simulateOffline && navigator.onLine) {
      this.flushOfflineQueue();
      this.syncFromFirebase();
    }
  }

  saveSettings(partial) {
    const cleaned = { ...partial };
    if (typeof cleaned.firebaseUrl === 'string') {
      cleaned.firebaseUrl = this.cleanFirebaseInput(cleaned.firebaseUrl);
    }
    this.settings = { ...this.settings, ...cleaned };
    localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(this.settings));
    this.broadcast();
    this.emit('settings');
    if (this.hasFirebase() && this.isOnline()) {
      this.syncFromFirebase();
    } else {
      this.cloudSyncStatus = { connected: false, lastSyncAt: null, lastError: '' };
      this.emit('cloud-status');
    }
    return this.settings;
  }

  cleanFirebaseInput(raw) {
    const trimmed = String(raw || '').trim();
    if (!trimmed) return '';
    try {
      const parsed = new URL(trimmed);
      if (
        parsed.hostname.endsWith('.firebasedatabase.app') ||
        parsed.hostname.endsWith('.firebaseio.com')
      ) {
        return parsed.origin;
      }
      return trimmed.replace(/\/+$/, '');
    } catch {
      return trimmed.replace(/\/+$/, '');
    }
  }

  resetSettings() {
    this.settings = { ...DEFAULT_SETTINGS };
    localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(this.settings));
    this.broadcast();
    this.emit('settings');
    return this.settings;
  }

  saveDeviceTelemetry(telemetry) {
    this.deviceState = telemetry;
    localStorage.setItem(STORAGE_KEYS.DEVICE_STATE, JSON.stringify(telemetry));

    if (this.hasFirebase() && this.isOnline()) {
      this.pushDeviceToFirebase(telemetry).catch(() => {});
    }
  }

  /**
   * Merekam kejadian jatuh baru dengan ID unik.
   * Jika sedang offline, kejadian masuk ke offlineQueue untuk dikirim ulang
   * tanpa duplikasi saat jaringan kembali (Proposal Tabel 3.2).
   */
  recordIncident({
    tiltDeg,
    speedKmh,
    rpm,
    gForce,
    gps,
    sourceMode,
    reason,
    engineCutOff,
    buzzerActive,
  }) {
    const now = Date.now();
    const incidentId = generateIncidentId(new Date(now));
    const hasGpsFix = Boolean(gps && Number.isFinite(gps.lat) && Number.isFinite(gps.lng));

    const incident = {
      incidentId,
      deviceId: this.settings.deviceId,
      riderName: this.settings.riderName,
      riderNim: this.settings.riderNim,
      vehiclePlate: this.settings.vehiclePlate,
      vehicleModel: this.settings.vehicleModel,
      emergencyPhone: this.settings.emergencyPhone,
      sourceMode,
      state: 'JATUH',
      status: 'BARU',
      tiltDeg: Number((tiltDeg || 0).toFixed(1)),
      speedKmh: Number((speedKmh || 0).toFixed(1)),
      rpm: Number((rpm || 0).toFixed(1)),
      gForce: Number((gForce || 1).toFixed(2)),
      reason,
      engineCutOff: Boolean(engineCutOff),
      buzzerActive: Boolean(buzzerActive),
      gps: {
        lat: hasGpsFix ? gps.lat : DEFAULT_COORDS.lat,
        lng: hasGpsFix ? gps.lng : DEFAULT_COORDS.lng,
        accuracy: hasGpsFix ? gps.accuracy : null,
        valid: Boolean(gps?.valid),
        note: gps?.valid
          ? 'GPS Fix Valid'
          : gps?.isLastKnown
            ? 'Lokasi terakhir sebelum sinyal hilang'
            : 'Lokasi GPS belum tersedia (fallback PENS)',
        updatedAt: gps?.updatedAt || now,
      },
      createdAt: now,
      updatedAt: now,
      syncedToCloud: false,
      twilioCallId: null,
    };

    if (!this.incidents.some((item) => item.incidentId === incidentId)) {
      this.incidents = [incident, ...this.incidents].slice(0, 50);
      localStorage.setItem(STORAGE_KEYS.INCIDENTS, JSON.stringify(this.incidents));
    }

    const callEntry = this.createTwilioCallSimulation(incident);

    if (this.isOnline()) {
      this.syncSingleIncident(incident).catch(() => {
        this.enqueueOfflineIncident(incident);
      });
    } else {
      this.enqueueOfflineIncident(incident);
    }

    this.broadcast();
    this.emit('incident');
    return { incident, callEntry };
  }

  enqueueOfflineIncident(incident) {
    if (!this.offlineQueue.some((q) => q.incidentId === incident.incidentId)) {
      this.offlineQueue = [...this.offlineQueue, incident];
      localStorage.setItem(STORAGE_KEYS.OFFLINE_QUEUE, JSON.stringify(this.offlineQueue));
      this.emit('queue');
    }
  }

  async flushOfflineQueue() {
    if (this.isSyncingQueue || !this.isOnline() || this.offlineQueue.length === 0) {
      return { flushed: 0 };
    }
    this.isSyncingQueue = true;
    let flushed = 0;
    const remaining = [];

    for (const queued of this.offlineQueue) {
      try {
        await this.syncSingleIncident(queued);
        flushed += 1;
      } catch {
        remaining.push(queued);
      }
    }

    this.offlineQueue = remaining;
    localStorage.setItem(STORAGE_KEYS.OFFLINE_QUEUE, JSON.stringify(this.offlineQueue));
    this.isSyncingQueue = false;
    this.broadcast();
    this.emit('queue');
    return { flushed };
  }

  async syncSingleIncident(incident) {
    if (this.hasFirebase()) {
      const url = this.buildFirebaseUrl(`/incidents/${encodeURIComponent(incident.incidentId)}.json`);
      const res = await fetch(url, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...incident, syncedToCloud: true }),
      });
      if (!res.ok) {
        throw new Error(`Firebase HTTP ${res.status}`);
      }
    }

    this.incidents = this.incidents.map((item) =>
      item.incidentId === incident.incidentId ? { ...item, syncedToCloud: true } : item
    );
    localStorage.setItem(STORAGE_KEYS.INCIDENTS, JSON.stringify(this.incidents));
    this.emit('incident');
  }

  createTwilioCallSimulation(incident) {
    const callSid = `CA${Math.random().toString(16).slice(2, 18).toUpperCase()}`;
    const entry = {
      callSid,
      incidentId: incident.incidentId,
      toNumber: incident.emergencyPhone,
      callbackStatus: this.isOnline() ? 'QUEUED' : 'PENDING_OFFLINE',
      message: `Darurat MotoGuard! Kecelakaan terdeteksi pada ${incident.vehiclePlate} (${incident.riderName}). ID Kejadian ${incident.incidentId}.`,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    this.callLogs = [entry, ...this.callLogs].slice(0, 30);
    localStorage.setItem(STORAGE_KEYS.CALL_LOGS, JSON.stringify(this.callLogs));

    if (this.hasFirebase() && this.isOnline()) {
      this.pushCallLogToFirebase(entry).catch(() => {});
    }

    if (this.isOnline()) {
      window.setTimeout(() => this.updateCallStatus(callSid, 'RINGING'), 1200);
      window.setTimeout(() => this.updateCallStatus(callSid, 'ANSWERED (SIMULASI)'), 3200);
    }
    return entry;
  }

  updateCallStatus(callSid, status) {
    const now = Date.now();
    this.callLogs = this.callLogs.map((log) =>
      log.callSid === callSid ? { ...log, callbackStatus: status, updatedAt: now } : log
    );
    localStorage.setItem(STORAGE_KEYS.CALL_LOGS, JSON.stringify(this.callLogs));

    if (this.hasFirebase() && this.isOnline()) {
      const url = this.buildFirebaseUrl(`/callLogs/${encodeURIComponent(callSid)}.json`);
      fetch(url, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ callbackStatus: status, updatedAt: now }),
      }).catch(() => {});
    }

    this.broadcast();
    this.emit('call');
  }

  updateIncidentStatus(incidentId, nextStatus, handlerNote = '') {
    if (!INCIDENT_STATUSES.includes(nextStatus)) return;
    const now = Date.now();
    let updatedItem = null;

    this.incidents = this.incidents.map((item) => {
      if (item.incidentId !== incidentId) return item;
      updatedItem = {
        ...item,
        status: nextStatus,
        handlerNote: handlerNote || item.handlerNote || '',
        updatedAt: now,
      };
      return updatedItem;
    });

    localStorage.setItem(STORAGE_KEYS.INCIDENTS, JSON.stringify(this.incidents));

    if (updatedItem && this.hasFirebase() && this.isOnline()) {
      const url = this.buildFirebaseUrl(`/incidents/${encodeURIComponent(incidentId)}.json`);
      fetch(url, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: nextStatus,
          handlerNote: updatedItem.handlerNote,
          updatedAt: now,
        }),
      }).catch(() => {});
    }

    this.broadcast();
    this.emit('incident');
  }

  clearIncidents({ clearCloud = false } = {}) {
    this.incidents = [];
    this.offlineQueue = [];
    this.callLogs = [];
    localStorage.removeItem(STORAGE_KEYS.INCIDENTS);
    localStorage.removeItem(STORAGE_KEYS.OFFLINE_QUEUE);
    localStorage.removeItem(STORAGE_KEYS.CALL_LOGS);

    if (clearCloud && this.hasFirebase() && this.isOnline()) {
      fetch(this.buildFirebaseUrl('/incidents.json'), { method: 'DELETE' }).catch(() => {});
      fetch(this.buildFirebaseUrl('/callLogs.json'), { method: 'DELETE' }).catch(() => {});
    }

    this.broadcast();
    this.emit('incident');
  }

  hasFirebase() {
    return Boolean(this.settings.firebaseUrl && this.settings.firebaseUrl.trim().startsWith('http'));
  }

  buildFirebaseUrl(path) {
    const raw = this.settings.firebaseUrl.trim().replace(/\/+$/, '');
    let base = raw;
    try {
      const parsed = new URL(raw);
      if (parsed.hostname === 'console.firebase.google.com') {
        throw new Error(
          'URL salah: jangan salin URL console.firebase.google.com, salin URL database (*.firebasedatabase.app) dari tab Data.'
        );
      }
      if (
        parsed.hostname.endsWith('.firebasedatabase.app') ||
        parsed.hostname.endsWith('.firebaseio.com')
      ) {
        base = parsed.origin;
      }
    } catch (err) {
      if (err.message.startsWith('URL salah:')) throw err;
    }
    const token = this.settings.firebaseAuthToken?.trim();
    return token ? `${base}${path}?auth=${encodeURIComponent(token)}` : `${base}${path}`;
  }

  async pushDeviceToFirebase(telemetry) {
    const id = encodeURIComponent(this.settings.deviceId || 'MOTOR-PENS-01');
    const url = this.buildFirebaseUrl(`/devices/${id}.json`);
    await fetch(url, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(telemetry),
    });
  }

  async pushCallLogToFirebase(entry) {
    const url = this.buildFirebaseUrl(`/callLogs/${encodeURIComponent(entry.callSid)}.json`);
    await fetch(url, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(entry),
    });
  }

  async fetchEsp32DeviceFromFirebase() {
    if (!this.hasFirebase()) {
      throw new Error('URL Firebase RTDB belum diisi di Pengaturan.');
    }
    const id = encodeURIComponent(this.settings.deviceId || 'MOTOR-PENS-01');
    const url = this.buildFirebaseUrl(`/devices/${id}.json`);
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const data = await res.json();
    if (!data) {
      throw new Error(`Node /devices/${this.settings.deviceId} masih kosong di Firebase.`);
    }
    return data;
  }

  /**
   * Sinkronisasi 2 arah dari Firebase RTDB:
   * Menarik daftar /incidents, /callLogs, dan /devices agar Aplikasi Motor
   * dan Aplikasi Ambulans di perangkat berbeda langsung saling terhubung.
   */
  async syncFromFirebase({ includeDevices = false } = {}) {
    if (!this.hasFirebase() || !this.isOnline()) {
      this.cloudSyncStatus = {
        ...this.cloudSyncStatus,
        connected: false,
      };
      return false;
    }

    try {
      const requests = [
        fetch(this.buildFirebaseUrl('/incidents.json'), { cache: 'no-store' }),
        fetch(this.buildFirebaseUrl('/callLogs.json'), { cache: 'no-store' }),
      ];
      if (includeDevices) {
        requests.push(fetch(this.buildFirebaseUrl('/devices.json'), { cache: 'no-store' }));
      }

      const [incRes, callRes, devRes] = await Promise.all(requests);
      if (!incRes.ok) {
        if (incRes.status === 401 || incRes.status === 403) {
          throw new Error(
            `HTTP ${incRes.status} (Izin ditolak: cek Tab Rules Firebase RTDB, set ".read": true & ".write": true untuk uji coba)`
          );
        }
        if (incRes.status === 404) {
          throw new Error('HTTP 404 (URL database tidak ditemukan — periksa URL Firebase RTDB Anda)');
        }
        throw new Error(`Firebase /incidents HTTP ${incRes.status}`);
      }

      const incRaw = await incRes.json();
      const remoteList = incRaw && typeof incRaw === 'object' ? Object.values(incRaw) : [];

      // Gabungkan insiden remote dengan antrean offline lokal yang belum terkirim
      const mergedMap = new Map();
      for (const item of remoteList) {
        if (item && item.incidentId) {
          mergedMap.set(item.incidentId, { ...item, syncedToCloud: true });
        }
      }
      for (const queued of this.offlineQueue) {
        if (queued && queued.incidentId && !mergedMap.has(queued.incidentId)) {
          mergedMap.set(queued.incidentId, queued);
        }
      }

      const nextIncidents = Array.from(mergedMap.values())
        .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
        .slice(0, 50);

      const prevIncJson = JSON.stringify(this.incidents);
      const nextIncJson = JSON.stringify(nextIncidents);
      if (prevIncJson !== nextIncJson) {
        this.incidents = nextIncidents;
        localStorage.setItem(STORAGE_KEYS.INCIDENTS, nextIncJson);
        this.emit('incident');
      }

      if (callRes && callRes.ok) {
        const callRaw = await callRes.json();
        const remoteCalls =
          callRaw && typeof callRaw === 'object'
            ? Object.values(callRaw)
                .filter((c) => c && c.callSid)
                .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
                .slice(0, 30)
            : [];
        if (JSON.stringify(this.callLogs) !== JSON.stringify(remoteCalls)) {
          this.callLogs = remoteCalls;
          localStorage.setItem(STORAGE_KEYS.CALL_LOGS, JSON.stringify(remoteCalls));
          this.emit('call');
        }
      }

      if (devRes && devRes.ok) {
        const devRaw = await devRes.json();
        this.remoteDevices = devRaw && typeof devRaw === 'object' ? devRaw : {};
        this.emit('devices');
      }

      this.cloudSyncStatus = {
        connected: true,
        lastSyncAt: Date.now(),
        lastError: '',
      };
      this.emit('cloud-status');
      return true;
    } catch (err) {
      this.cloudSyncStatus = {
        connected: false,
        lastSyncAt: this.cloudSyncStatus.lastSyncAt,
        lastError: err.message,
      };
      this.emit('cloud-status');
      return false;
    }
  }

  startCloudSync({ intervalMs = 2500, includeDevices = false } = {}) {
    this.stopCloudSync();
    if (this.hasFirebase() && this.isOnline()) {
      this.syncFromFirebase({ includeDevices });
    }
    this.cloudSyncTimer = window.setInterval(() => {
      if (this.hasFirebase() && this.isOnline()) {
        this.syncFromFirebase({ includeDevices });
      }
    }, intervalMs);
  }

  stopCloudSync() {
    if (this.cloudSyncTimer !== null) {
      window.clearInterval(this.cloudSyncTimer);
      this.cloudSyncTimer = null;
    }
  }
}
