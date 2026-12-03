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
    this.incidents = safeJsonParse(localStorage.getItem(STORAGE_KEYS.INCIDENTS), []);
    this.offlineQueue = safeJsonParse(localStorage.getItem(STORAGE_KEYS.OFFLINE_QUEUE), []);
    this.callLogs = safeJsonParse(localStorage.getItem(STORAGE_KEYS.CALL_LOGS), []);
    this.deviceState = safeJsonParse(localStorage.getItem(STORAGE_KEYS.DEVICE_STATE), null);

    this.simulateOffline = false;
    this.isSyncingQueue = false;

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
    });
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
    }
  }

  saveSettings(partial) {
    this.settings = { ...this.settings, ...partial };
    localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(this.settings));
    this.broadcast();
    this.emit('settings');
    return this.settings;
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

    // Cegah duplikasi berdasarkan incidentId
    if (!this.incidents.some((item) => item.incidentId === incidentId)) {
      this.incidents = [incident, ...this.incidents].slice(0, 50);
      localStorage.setItem(STORAGE_KEYS.INCIDENTS, JSON.stringify(this.incidents));
    }

    // Simulasi panggilan suara Twilio terpisah sesuai Lampiran 5
    const callEntry = this.createTwilioCallSimulation(incident);

    // Antrekan untuk pengiriman cloud / Firebase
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

    if (this.isOnline()) {
      window.setTimeout(() => this.updateCallStatus(callSid, 'RINGING'), 1200);
      window.setTimeout(() => this.updateCallStatus(callSid, 'ANSWERED (SIMULASI)'), 3200);
    }
    return entry;
  }

  updateCallStatus(callSid, status) {
    this.callLogs = this.callLogs.map((log) =>
      log.callSid === callSid ? { ...log, callbackStatus: status, updatedAt: Date.now() } : log
    );
    localStorage.setItem(STORAGE_KEYS.CALL_LOGS, JSON.stringify(this.callLogs));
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

  clearIncidents() {
    this.incidents = [];
    this.offlineQueue = [];
    this.callLogs = [];
    localStorage.removeItem(STORAGE_KEYS.INCIDENTS);
    localStorage.removeItem(STORAGE_KEYS.OFFLINE_QUEUE);
    localStorage.removeItem(STORAGE_KEYS.CALL_LOGS);
    this.broadcast();
    this.emit('incident');
  }

  hasFirebase() {
    return Boolean(this.settings.firebaseUrl && this.settings.firebaseUrl.trim().startsWith('http'));
  }

  buildFirebaseUrl(path) {
    const base = this.settings.firebaseUrl.trim().replace(/\/+$/, '');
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
}
