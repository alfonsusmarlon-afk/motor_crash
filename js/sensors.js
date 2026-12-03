import { DEFAULT_COORDS, SCENARIO_PRESETS } from './config.js';
import { speedToEstimatedRpm } from './detector.js';

export const SOURCE_MODES = {
  PHONE: 'PHONE_SENSOR',
  SIMULATION: 'SIMULATION',
  ESP32: 'ESP32_FIREBASE',
};

export class SensorManager {
  constructor({ store, onTelemetry, onStatusChange }) {
    this.store = store;
    this.onTelemetry = onTelemetry;
    this.onStatusChange = onStatusChange;

    this.mode = SOURCE_MODES.SIMULATION;
    this.active = false;
    this.wakeLock = null;
    this.tickTimer = null;
    this.espPollTimer = null;
    this.scenarioTimer = null;

    // Raw & normalized phone state
    this.rawTiltDeg = 0;
    this.pitchDeg = 0;
    this.gForce = 1.0;
    this.orientationActive = false;
    this.motionActive = false;

    this.gps = {
      lat: DEFAULT_COORDS.lat,
      lng: DEFAULT_COORDS.lng,
      accuracy: null,
      speedKmh: 0,
      valid: false,
      isLastKnown: false,
      updatedAt: null,
      statusText: 'GPS menunggu aktivasi',
    };

    // Simulation state
    this.simValues = {
      tiltDeg: 2,
      speedKmh: 38,
      gForce: 1.0,
    };

    // ESP32 latest state
    this.espState = {
      connected: false,
      lastPacketAt: null,
      lastError: '',
      rawPayload: null,
    };

    this.geoWatchId = null;
    this._onOrientation = this._handleOrientation.bind(this);
    this._onMotion = this._handleMotion.bind(this);
  }

  getMode() {
    return this.mode;
  }

  isSecureForSensors() {
    return window.isSecureContext || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
  }

  async setMode(nextMode) {
    if (this.mode === nextMode) return;
    await this.stop();
    this.mode = nextMode;
    this.emitStatus();
    if (this.mode === SOURCE_MODES.SIMULATION) {
      this.startSimulationLoop();
    }
  }

  async startPhoneSensors() {
    if (!this.isSecureForSensors()) {
      const msg = 'Sensor HP (Gyro & GPS) memerlukan koneksi HTTPS (misalnya via GitHub Pages).';
      this.emitStatus({ error: msg });
      return { ok: false, error: msg };
    }

    try {
      if (
        typeof DeviceOrientationEvent !== 'undefined' &&
        typeof DeviceOrientationEvent.requestPermission === 'function'
      ) {
        const res = await DeviceOrientationEvent.requestPermission();
        if (res !== 'granted') {
          throw new Error('Izin akses Gyroscope/Orientasi ditolak oleh pengguna.');
        }
      }

      if (
        typeof DeviceMotionEvent !== 'undefined' &&
        typeof DeviceMotionEvent.requestPermission === 'function'
      ) {
        const res = await DeviceMotionEvent.requestPermission();
        if (res !== 'granted') {
          throw new Error('Izin akses Akselerometer ditolak oleh pengguna.');
        }
      }
    } catch (err) {
      const msg = err?.message || 'Gagal meminta izin sensor perangkat.';
      this.emitStatus({ error: msg });
      return { ok: false, error: msg };
    }

    this.mode = SOURCE_MODES.PHONE;
    this.active = true;
    this.orientationActive = false;
    this.motionActive = false;

    window.addEventListener('deviceorientation', this._onOrientation, true);
    window.addEventListener('devicemotion', this._onMotion, true);

    this.startGpsWatch();
    await this.acquireWakeLock();

    this.startEmitLoop(120);
    this.emitStatus({ info: 'Sensor HP aktif. Pastikan posisi HP terpasang stabil di motor.' });
    return { ok: true };
  }

  startGpsWatch() {
    if (!('geolocation' in navigator)) {
      this.gps.statusText = 'Browser tidak mendukung Geolocation API';
      return;
    }

    if (this.geoWatchId !== null) {
      navigator.geolocation.clearWatch(this.geoWatchId);
    }

    this.gps.statusText = 'Mencari sinyal GPS...';
    this.geoWatchId = navigator.geolocation.watchPosition(
      (pos) => {
        const speedMs = pos.coords.speed;
        const speedKmh =
          speedMs !== null && Number.isFinite(speedMs) && speedMs >= 0
            ? Number((speedMs * 3.6).toFixed(1))
            : this.gps.speedKmh;

        this.gps = {
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
          accuracy: Math.round(pos.coords.accuracy || 0),
          speedKmh,
          valid: true,
          isLastKnown: false,
          updatedAt: pos.timestamp || Date.now(),
          statusText: `GPS Fix ±${Math.round(pos.coords.accuracy || 0)} m`,
        };
      },
      (err) => {
        const hadFix = this.gps.valid || this.gps.isLastKnown;
        this.gps = {
          ...this.gps,
          valid: false,
          isLastKnown: hadFix,
          statusText:
            err.code === 1
              ? 'Izin GPS ditolak — memakai koordinat terakhir/default'
              : `Sinyal GPS terganggu (${err.message})`,
        };
      },
      {
        enableHighAccuracy: true,
        maximumAge: 3000,
        timeout: 10000,
      }
    );
  }

  async acquireWakeLock() {
    if (!('wakeLock' in navigator)) return;
    try {
      this.wakeLock = await navigator.wakeLock.request('screen');
    } catch {
      this.wakeLock = null;
    }
  }

  _handleOrientation(event) {
    const gamma = event.gamma; // -90..90 (roll portrait)
    const beta = event.beta; // -180..180 (pitch portrait)
    if (gamma === null && beta === null) return;

    this.orientationActive = true;
    const mount = this.store.settings.mountOrientation || 'portrait';

    if (mount === 'landscape') {
      this.rawTiltDeg = Number(beta || 0);
      this.pitchDeg = Number(gamma || 0);
    } else {
      this.rawTiltDeg = Number(gamma || 0);
      this.pitchDeg = Number(beta || 0);
    }
  }

  _handleMotion(event) {
    const acc = event.accelerationIncludingGravity || event.acceleration;
    if (!acc) return;
    this.motionActive = true;
    const x = acc.x || 0;
    const y = acc.y || 0;
    const z = acc.z || 0;
    const totalMs2 = Math.sqrt(x * x + y * y + z * z);
    this.gForce = Number((totalMs2 / 9.80665).toFixed(2));
  }

  calibrateZero() {
    const offset = Number((this.rawTiltDeg || 0).toFixed(1));
    this.store.saveSettings({ zeroOffsetDeg: offset });
    this.emitStatus({ info: `Kalibrasi titik 0° disimpan (offset ${offset}°).` });
    return offset;
  }

  startSimulationLoop() {
    this.mode = SOURCE_MODES.SIMULATION;
    this.active = true;
    this.startEmitLoop(150);
    this.emitStatus({ info: 'Mode Simulasi Manual aktif untuk pengujian rig/browser.' });
  }

  setSimulationValues(partial) {
    this.simValues = { ...this.simValues, ...partial };
  }

  runScenarioPreset(presetKey, onStep) {
    if (this.scenarioTimer) {
      window.clearTimeout(this.scenarioTimer);
      this.scenarioTimer = null;
    }
    const preset = SCENARIO_PRESETS[presetKey];
    if (!preset) return;

    if (presetKey === 'jatuh') {
      // Tahap 1: Motor bergerak dulu supaya riwayat putaran roda tercatat
      this.simValues = { tiltDeg: 4, speedKmh: preset.speedKmh, gForce: 1.05 };
      if (onStep) onStep('Melaju 40 km/jam sebelum kejadian...');
      this.scenarioTimer = window.setTimeout(() => {
        // Tahap 2: Motor rebah & roda mendadak berhenti
        this.simValues = {
          tiltDeg: preset.tiltDeg,
          speedKmh: 0,
          gForce: preset.gForce,
        };
        if (onStep) onStep('Motor jatuh 72°, roda berhenti mendadak. Memvalidasi durasi...');
      }, preset.dropAfterMs || 900);
    } else {
      this.simValues = {
        tiltDeg: preset.tiltDeg,
        speedKmh: preset.speedKmh,
        gForce: preset.gForce,
      };
      if (onStep) onStep(preset.description);
    }
  }

  startEsp32Polling() {
    this.stop();
    this.mode = SOURCE_MODES.ESP32;
    this.active = true;
    this.espState.lastError = '';

    const poll = async () => {
      try {
        const data = await this.store.fetchEsp32DeviceFromFirebase();
        this.espState = {
          connected: true,
          lastPacketAt: Date.now(),
          lastError: '',
          rawPayload: data,
        };
        this.emitEspFrame(data);
      } catch (err) {
        this.espState = {
          ...this.espState,
          connected: false,
          lastError: err.message,
        };
      }
      this.emitStatus();
    };

    poll();
    const interval = Math.max(500, Number(this.store.settings.esp32PollIntervalMs) || 1500);
    this.espPollTimer = window.setInterval(poll, interval);
    this.emitStatus({ info: 'Mode ESP32 Firebase Polling aktif.' });
  }

  injectEsp32SamplePacket(payload) {
    this.espState = {
      connected: true,
      lastPacketAt: Date.now(),
      lastError: '',
      rawPayload: payload,
    };
    this.emitEspFrame(payload);
    this.emitStatus({ info: 'Paket JSON contoh ESP32 berhasil disimulasikan ke dashboard.' });
  }

  emitEspFrame(data) {
    const tiltDeg = Number(data?.mpu6050?.rollDeg ?? data?.tiltDeg ?? 0);
    const pitchDeg = Number(data?.mpu6050?.pitchDeg ?? 0);
    const gForce = Number(data?.mpu6050?.gForce ?? 1.0);
    const speedKmh = Number(data?.hallEffect?.speedKmh ?? data?.speedKmh ?? 0);
    const rpm = Number(
      data?.hallEffect?.rpm ?? speedToEstimatedRpm(speedKmh, this.store.settings.kelilingRoda)
    );
    const gps = {
      lat: Number(data?.gps?.lat ?? DEFAULT_COORDS.lat),
      lng: Number(data?.gps?.lng ?? DEFAULT_COORDS.lng),
      accuracy: data?.gps?.accuracy ?? 8,
      valid: Boolean(data?.gps?.valid ?? true),
      isLastKnown: !data?.gps?.valid,
      updatedAt: data?.updatedAt || Date.now(),
      statusText: data?.gps?.valid ? 'GPS NEO-6M Fix' : 'GPS NEO-6M belum fix',
    };

    this.onTelemetry({
      tiltDeg,
      pitchDeg,
      gForce,
      speedKmh,
      rpm,
      gps,
      sourceMode: SOURCE_MODES.ESP32,
      timestamp: Date.now(),
      hallPulses: data?.hallEffect?.pulses ?? null,
    });
  }

  startEmitLoop(intervalMs) {
    if (this.tickTimer !== null) {
      window.clearInterval(this.tickTimer);
    }

    const emitNow = () => {
      if (!this.active) return;

      if (this.mode === SOURCE_MODES.PHONE) {
        const offset = Number(this.store.settings.zeroOffsetDeg) || 0;
        const calibratedTilt = Number((this.rawTiltDeg - offset).toFixed(1));
        const speedKmh = Number(this.gps.speedKmh || 0);
        const rpm = speedToEstimatedRpm(speedKmh, this.store.settings.kelilingRoda);

        this.onTelemetry({
          tiltDeg: calibratedTilt,
          pitchDeg: Number(this.pitchDeg.toFixed(1)),
          gForce: this.gForce,
          speedKmh,
          rpm,
          gps: { ...this.gps },
          sourceMode: SOURCE_MODES.PHONE,
          timestamp: Date.now(),
          orientationActive: this.orientationActive,
          motionActive: this.motionActive,
        });
      } else if (this.mode === SOURCE_MODES.SIMULATION) {
        const speedKmh = Number(this.simValues.speedKmh || 0);
        const rpm = speedToEstimatedRpm(speedKmh, this.store.settings.kelilingRoda);
        this.onTelemetry({
          tiltDeg: Number(this.simValues.tiltDeg || 0),
          pitchDeg: 0,
          gForce: Number(this.simValues.gForce || 1),
          speedKmh,
          rpm,
          gps: {
            lat: this.gps.valid ? this.gps.lat : DEFAULT_COORDS.lat,
            lng: this.gps.valid ? this.gps.lng : DEFAULT_COORDS.lng,
            accuracy: this.gps.valid ? this.gps.accuracy : 10,
            valid: true,
            isLastKnown: false,
            updatedAt: Date.now(),
            statusText: this.gps.valid ? this.gps.statusText : 'Koordinat Simulasi PENS',
          },
          sourceMode: SOURCE_MODES.SIMULATION,
          timestamp: Date.now(),
        });
      }
    };

    emitNow();
    this.tickTimer = window.setInterval(emitNow, intervalMs);
  }

  async stop() {
    this.active = false;
    if (this.tickTimer !== null) {
      window.clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    if (this.espPollTimer !== null) {
      window.clearInterval(this.espPollTimer);
      this.espPollTimer = null;
    }
    if (this.scenarioTimer !== null) {
      window.clearTimeout(this.scenarioTimer);
      this.scenarioTimer = null;
    }
    window.removeEventListener('deviceorientation', this._onOrientation, true);
    window.removeEventListener('devicemotion', this._onMotion, true);

    if (this.geoWatchId !== null && 'geolocation' in navigator) {
      navigator.geolocation.clearWatch(this.geoWatchId);
      this.geoWatchId = null;
    }

    if (this.wakeLock) {
      try {
        await this.wakeLock.release();
      } catch {
        // Abaikan
      }
      this.wakeLock = null;
    }
  }

  emitStatus(extra = {}) {
    if (this.onStatusChange) {
      this.onStatusChange({
        mode: this.mode,
        active: this.active,
        orientationActive: this.orientationActive,
        motionActive: this.motionActive,
        gps: this.gps,
        espState: this.espState,
        isSecure: this.isSecureForSensors(),
        ...extra,
      });
    }
  }
}
