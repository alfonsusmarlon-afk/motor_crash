/**
 * Web Audio API Buzzer Synthesizer
 * Menggantikan modul buzzer aktif pada ESP32 selama tahap pengujian web/HP.
 */
export class BuzzerAudio {
  constructor() {
    this.ctx = null;
    this.intervalId = null;
    this.mode = 'off'; // 'off' | 'warning' | 'alarm'
    this.enabled = true;
  }

  setEnabled(enabled) {
    this.enabled = Boolean(enabled);
    if (!this.enabled) {
      this.stop();
    }
  }

  unlock() {
    if (!this.ctx && (window.AudioContext || window.webkitAudioContext)) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AudioCtx();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  playTone(freq = 2200, durationMs = 180, volume = 0.22, type = 'square') {
    if (!this.enabled) return;
    this.unlock();
    if (!this.ctx || this.ctx.state !== 'running') return;

    try {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      const now = this.ctx.currentTime;

      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(volume, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, now + durationMs / 1000);

      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + durationMs / 1000 + 0.02);
    } catch {
      // Abaikan jika browser memblokir autoplay sebelum interaksi user
    }
  }

  startAlarm() {
    if (!this.enabled || this.mode === 'alarm') return;
    this.stop();
    this.mode = 'alarm';
    this.unlock();

    let high = true;
    const pulse = () => {
      if (!this.enabled || this.mode !== 'alarm') return;
      this.playTone(high ? 2450 : 1850, 220, 0.25, 'square');
      high = !high;
    };
    pulse();
    this.intervalId = window.setInterval(pulse, 420);
  }

  playWarningBeep() {
    if (!this.enabled || this.mode === 'alarm') return;
    this.playTone(1320, 90, 0.08, 'triangle');
  }

  stop() {
    this.mode = 'off';
    if (this.intervalId !== null) {
      window.clearInterval(this.intervalId);
      this.intervalId = null;
    }
  }
}
