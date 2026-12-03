/**
 * MotoGuard IoT Fall Detection State Machine
 * Mengikuti rancangan Proposal PKM-KI Bab 3.4:
 * - Tiga kondisi utama: NORMAL, MIRING, JATUH
 * - Perhitungan Hall Effect: RPM = (60 * n) / (P * dt), v = 3.6 * (RPM * C / 60)
 * - Riwayat putaran roda / pergerakan agar roda yang berhenti mendadak saat jatuh tetap terdeteksi,
 *   sedangkan kondisi parkir miring tidak memicu alarm palsu.
 * - Latching engine cut-off & buzzer: tidak kembali aktif otomatis setelah JATUH.
 */

export const STATES = {
  NORMAL: 'NORMAL',
  MIRING: 'MIRING',
  JATUH: 'JATUH',
};

export function calculateWheelSpeed(pulses, dtSeconds, pulsesPerRev, wheelCircumferenceM) {
  if (!dtSeconds || dtSeconds <= 0 || !pulsesPerRev || pulsesPerRev <= 0) {
    return { rpm: 0, speedKmh: 0 };
  }
  const rpm = (60 * Math.max(0, pulses)) / (pulsesPerRev * dtSeconds);
  const speedKmh = 3.6 * ((rpm * wheelCircumferenceM) / 60);
  return {
    rpm: Number(rpm.toFixed(1)),
    speedKmh: Number(speedKmh.toFixed(1)),
  };
}

export function speedToEstimatedRpm(speedKmh, wheelCircumferenceM) {
  if (!wheelCircumferenceM || wheelCircumferenceM <= 0 || !speedKmh || speedKmh <= 0) {
    return 0;
  }
  const rpm = (speedKmh / 3.6) * (60 / wheelCircumferenceM);
  return Number(rpm.toFixed(1));
}

export class FallDetector {
  constructor(settings) {
    this.settings = { ...settings };
    this.state = STATES.NORMAL;
    this.engineCutOff = false;
    this.buzzerActive = false;

    this.lastMovedAt = null;
    this.tiltStartedAt = null;
    this.validationProgress = 0; // 0..1
    this.lastCrashReason = '';
    this.lastEventId = null;
    this.lastConfirmedAt = null;
  }

  updateSettings(newSettings) {
    this.settings = { ...this.settings, ...newSettings };
  }

  /**
   * Memproses satu frame telemetri sensor.
   * @param {Object} sample
   * @param {number} sample.tiltDeg - Sudut kemiringan absolut atau bertanda (derajat)
   * @param {number} sample.speedKmh - Kecepatan dari GPS / Hall Effect (km/jam)
   * @param {number} [sample.rpm] - RPM roda depan
   * @param {number} [sample.gForce=1] - Akselerasi total (G)
   * @param {number} [sample.now=Date.now()]
   * @returns {Object} status deteksi terkini
   */
  processSample(sample) {
    const now = sample.now ?? Date.now();
    const absTilt = Math.abs(sample.tiltDeg || 0);
    const speedKmh = Math.max(0, Number(sample.speedKmh) || 0);
    const rpm =
      sample.rpm != null
        ? Math.max(0, Number(sample.rpm))
        : speedToEstimatedRpm(speedKmh, this.settings.kelilingRoda);

    // Catat riwayat pergerakan apabila kecepatan/RPM melewati batas minimal
    if (speedKmh >= this.settings.kecepatanMinimalGerak || rpm >= 25) {
      this.lastMovedAt = now;
    }

    const motionAgeSec =
      this.lastMovedAt === null ? Infinity : Math.max(0, (now - this.lastMovedAt) / 1000);
    const hasRecentMotion = motionAgeSec <= this.settings.jendelaRiwayatGerak;
    const motionContextValid = !this.settings.wajibRiwayatGerak || hasRecentMotion;

    // Jika sudah JATUH (latched), pertahankan engineCutOff & buzzer sampai reset manual
    if (this.state === STATES.JATUH) {
      return {
        state: this.state,
        justConfirmedCrash: false,
        engineCutOff: this.engineCutOff,
        buzzerActive: this.buzzerActive,
        validationProgress: 1,
        validationRemainingSec: 0,
        hasRecentMotion,
        motionContextValid,
        motionAgeSec,
        rpm,
        reason: this.lastCrashReason || 'Kondisi JATUH terkunci. Menunggu reset manual.',
      };
    }

    const { ambangMiring, ambangJatuh, durasiValidasi } = this.settings;
    let reason = 'Berkendara normal dan stabil.';
    let justConfirmedCrash = false;

    if (absTilt >= ambangJatuh) {
      if (!motionContextValid) {
        // Parkir miring: kemiringan tinggi tetapi tidak ada riwayat gerak
        this.state = STATES.MIRING;
        this.tiltStartedAt = null;
        this.validationProgress = 0;
        reason = `Miring ${absTilt.toFixed(1)}° tanpa riwayat gerak (terdeteksi sebagai parkir/diam).`;
      } else {
        if (this.tiltStartedAt === null) {
          this.tiltStartedAt = now;
        }
        const elapsedSec = (now - this.tiltStartedAt) / 1000;
        this.validationProgress = Math.min(1, durasiValidasi > 0 ? elapsedSec / durasiValidasi : 1);

        if (elapsedSec >= durasiValidasi) {
          this.state = STATES.JATUH;
          this.engineCutOff = true;
          this.buzzerActive = true;
          this.validationProgress = 1;
          this.lastConfirmedAt = now;
          this.lastCrashReason = `Kemiringan ${absTilt.toFixed(1)}° melewati ambang ${ambangJatuh}° selama ${elapsedSec.toFixed(1)} dtk dengan riwayat gerak.`;
          reason = this.lastCrashReason;
          justConfirmedCrash = true;
        } else {
          this.state = STATES.MIRING;
          const remaining = Math.max(0, durasiValidasi - elapsedSec);
          reason = `Validasi jatuh (${absTilt.toFixed(1)}°): konfirmasi dalam ${remaining.toFixed(1)} dtk...`;
        }
      }
    } else if (absTilt >= ambangMiring) {
      this.state = STATES.MIRING;
      this.tiltStartedAt = null;
      this.validationProgress = 0;
      reason = `Kemiringan sedang (${absTilt.toFixed(1)}°), waspada manuver/tikungan.`;
    } else {
      this.state = STATES.NORMAL;
      this.tiltStartedAt = null;
      this.validationProgress = 0;
    }

    return {
      state: this.state,
      justConfirmedCrash,
      engineCutOff: this.engineCutOff,
      buzzerActive: this.buzzerActive,
      validationProgress: this.validationProgress,
      validationRemainingSec:
        this.tiltStartedAt !== null
          ? Math.max(0, durasiValidasi - (now - this.tiltStartedAt) / 1000)
          : 0,
      hasRecentMotion,
      motionContextValid,
      motionAgeSec,
      rpm,
      reason,
    };
  }

  /**
   * Simulasikan riwayat gerak sesaat sebelum tes jatuh jika diperlukan.
   */
  markRecentMotion(now = Date.now()) {
    this.lastMovedAt = now;
  }

  /**
   * Reset manual setelah kondisi darurat (Proposal 3.4: mesin tidak aktif kembali otomatis).
   */
  resetManual() {
    this.state = STATES.NORMAL;
    this.engineCutOff = false;
    this.buzzerActive = false;
    this.tiltStartedAt = null;
    this.validationProgress = 0;
    this.lastCrashReason = '';
  }

  silenceBuzzer() {
    this.buzzerActive = false;
  }
}
