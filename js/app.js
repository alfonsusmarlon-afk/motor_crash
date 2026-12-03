import { BuzzerAudio } from './audio.js';
import { TiltChart, updateHorizonGauge } from './charts.js';
import { DEFAULT_COORDS, INCIDENT_STATUSES } from './config.js';
import { FallDetector, STATES } from './detector.js';
import { MapWidget } from './map.js';
import { SensorManager, SOURCE_MODES } from './sensors.js';
import { DataStore } from './store.js';

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function formatTime(ts) {
  if (!ts) return '-';
  return new Date(ts).toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function statusChipClass(status) {
  return `chip-${String(status || 'BARU').replace(/\s+/g, '-')}`;
}

function setupClosedByAnyFallback() {
  if ('closedBy' in HTMLDialogElement.prototype) return;
  const outside = (e, dialog) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
    let pressedOutside = false;
    dialog.addEventListener('pointerdown', (e) => {
      pressedOutside = outside(e, dialog);
    });
    dialog.addEventListener('pointerup', (e) => {
      if (pressedOutside && outside(e, dialog)) {
        dialog.close();
      }
    });
  }
}

class MotoGuardApp {
  constructor() {
    this.store = new DataStore();
    this.detector = new FallDetector(this.store.settings);
    this.audio = new BuzzerAudio();
    this.audio.setEnabled(this.store.settings.buzzerEnabled);

    this.chart = new TiltChart(document.getElementById('tilt-chart'));
    this.riderMap = new MapWidget('rider-map', 'rider-map-fallback');
    this.ambulanceMap = new MapWidget('ambulance-map', 'ambulance-map-fallback');

    this.currentView = 'rider';
    this.selectedIncidentId = this.store.incidents[0]?.incidentId || null;
    this.lastTelemetry = null;
    this.lastCloudSyncAt = 0;

    this.sensorManager = new SensorManager({
      store: this.store,
      onTelemetry: (frame) => this.handleTelemetry(frame),
      onStatusChange: (status) => this.handleSensorStatus(status),
    });

    this.bindElements();
    this.bindEvents();
    setupClosedByAnyFallback();

    this.store.subscribe(() => {
      this.detector.updateSettings(this.store.settings);
      this.audio.setEnabled(this.store.settings.buzzerEnabled);
      this.renderNetworkAndQueue();
      this.renderIncidents();
      this.renderCallLogs();
      this.renderEsp32Snippets();
    });

    this.init();
  }

  bindElements() {
    this.el = {
      networkBadge: document.getElementById('network-badge'),
      queueBadge: document.getElementById('queue-badge'),
      securityBanner: document.getElementById('security-banner'),
      navButtons: document.querySelectorAll('.nav-btn'),
      navIncidentCount: document.getElementById('nav-incident-count'),
      views: {
        rider: document.getElementById('view-rider'),
        ambulance: document.getElementById('view-ambulance'),
        esp32: document.getElementById('view-esp32'),
      },

      // Hero & status
      statusHero: document.getElementById('status-hero'),
      horizonSvg: document.getElementById('horizon-svg'),
      stateBadge: document.getElementById('state-badge'),
      sourceBadge: document.getElementById('source-badge'),
      stateHeadline: document.getElementById('state-headline'),
      stateReason: document.getElementById('state-reason'),
      validationWrap: document.getElementById('validation-meter-wrap'),
      validationCountdown: document.getElementById('validation-countdown'),
      validationProgress: document.getElementById('validation-progress'),
      relayBox: document.getElementById('relay-box'),
      relayStatus: document.getElementById('relay-status'),
      buzzerBox: document.getElementById('buzzer-box'),
      buzzerStatus: document.getElementById('buzzer-status'),
      btnManualReset: document.getElementById('btn-manual-reset'),
      btnMuteBuzzer: document.getElementById('btn-mute-buzzer'),

      // Source panels
      sensorConnPill: document.getElementById('sensor-conn-pill'),
      modeButtons: document.querySelectorAll('.mode-btn'),
      panelPhone: document.getElementById('panel-phone'),
      panelSimulation: document.getElementById('panel-simulation'),
      panelEsp32: document.getElementById('panel-esp32'),
      btnStartPhone: document.getElementById('btn-start-phone'),
      btnCalibrateZero: document.getElementById('btn-calibrate-zero'),
      selectMount: document.getElementById('select-mount'),
      phoneFeedback: document.getElementById('phone-sensor-feedback'),

      // Sim sliders
      simTilt: document.getElementById('sim-tilt'),
      simTiltVal: document.getElementById('sim-tilt-val'),
      simSpeed: document.getElementById('sim-speed'),
      simSpeedVal: document.getElementById('sim-speed-val'),
      simGforce: document.getElementById('sim-gforce'),
      simGforceVal: document.getElementById('sim-gforce-val'),
      presetButtons: document.querySelectorAll('.btn-preset'),
      simFeedback: document.getElementById('sim-feedback'),

      // ESP32 mode panel
      espDeviceLabel: document.getElementById('esp-device-id-label'),
      btnStartEsp32: document.getElementById('btn-start-esp32'),
      btnInjectEsp32: document.getElementById('btn-inject-esp32'),
      esp32Feedback: document.getElementById('esp32-feedback'),

      // KPI
      motionContextPill: document.getElementById('motion-context-pill'),
      kpiTilt: document.getElementById('kpi-tilt'),
      kpiTiltSub: document.getElementById('kpi-tilt-sub'),
      kpiSpeed: document.getElementById('kpi-speed'),
      kpiRpm: document.getElementById('kpi-rpm'),
      kpiGforce: document.getElementById('kpi-gforce'),
      kpiPitch: document.getElementById('kpi-pitch'),
      kpiGps: document.getElementById('kpi-gps'),
      kpiGpsStatus: document.getElementById('kpi-gps-status'),

      // Rider lists & network
      btnToggleOffline: document.getElementById('btn-toggle-offline'),
      btnClearIncidents: document.getElementById('btn-clear-incidents'),
      riderIncidentList: document.getElementById('rider-incident-list'),

      // Ambulance
      ambulanceIncidentList: document.getElementById('ambulance-incident-list'),
      ambSelectedId: document.getElementById('amb-selected-id'),
      ambulanceDetail: document.getElementById('ambulance-detail'),
      twilioLogBody: document.getElementById('twilio-log-body'),

      // ESP32 Integration tab
      esp32JsonPreview: document.getElementById('esp32-json-preview'),
      esp32CppPreview: document.getElementById('esp32-cpp-preview'),
      btnCopyJson: document.getElementById('btn-copy-json'),
      btnCopyCpp: document.getElementById('btn-copy-cpp'),

      // Dialogs
      settingsDialog: document.getElementById('settings-dialog'),
      settingsForm: document.getElementById('settings-form'),
      btnOpenSettings: document.getElementById('btn-open-settings'),
      btnResetDefaults: document.getElementById('btn-reset-defaults'),
      btnCancelSettings: document.getElementById('btn-cancel-settings'),

      crashDialog: document.getElementById('crash-dialog'),
      crashModalSummary: document.getElementById('crash-modal-summary'),
      crashModalId: document.getElementById('crash-modal-id'),
      crashModalGps: document.getElementById('crash-modal-gps'),
      crashModalCall: document.getElementById('crash-modal-call'),
      btnCrashSilence: document.getElementById('btn-crash-silence'),
      btnCrashReset: document.getElementById('btn-crash-reset'),
    };
  }

  bindEvents() {
    // Unlock audio on first interaction
    document.addEventListener('pointerdown', () => this.audio.unlock(), { once: true });

    // Navigation
    this.el.navButtons.forEach((btn) => {
      btn.addEventListener('click', () => this.switchView(btn.dataset.view));
    });

    // Source mode switcher
    this.el.modeButtons.forEach((btn) => {
      btn.addEventListener('click', () => this.switchSourceMode(btn.dataset.mode));
    });

    // Phone controls
    this.el.btnStartPhone.addEventListener('click', async () => {
      this.audio.unlock();
      const res = await this.sensorManager.startPhoneSensors();
      if (!res.ok) {
        this.el.phoneFeedback.textContent = res.error;
      }
    });

    this.el.btnCalibrateZero.addEventListener('click', () => {
      const offset = this.sensorManager.calibrateZero();
      this.el.phoneFeedback.textContent = `Titik 0° dikalibrasi pada offset ${offset}°.`;
    });

    this.el.selectMount.value = this.store.settings.mountOrientation || 'portrait';
    this.el.selectMount.addEventListener('change', (e) => {
      this.store.saveSettings({ mountOrientation: e.target.value });
    });

    // Simulation controls
    const syncSimSliders = () => {
      const tilt = Number(this.el.simTilt.value);
      const speed = Number(this.el.simSpeed.value);
      const gForce = Number(this.el.simGforce.value);
      this.el.simTiltVal.textContent = `${tilt}°`;
      this.el.simSpeedVal.textContent = `${speed} km/jam`;
      this.el.simGforceVal.textContent = `${gForce.toFixed(1)} G`;
      this.sensorManager.setSimulationValues({ tiltDeg: tilt, speedKmh: speed, gForce });
    };

    this.el.simTilt.addEventListener('input', syncSimSliders);
    this.el.simSpeed.addEventListener('input', syncSimSliders);
    this.el.simGforce.addEventListener('input', syncSimSliders);

    this.el.presetButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        this.audio.unlock();
        if (this.detector.state === STATES.JATUH) {
          this.detector.resetManual();
          this.audio.stop();
        }
        const preset = btn.dataset.preset;
        this.sensorManager.runScenarioPreset(preset, (msg) => {
          this.el.simFeedback.textContent = msg;
          const v = this.sensorManager.simValues;
          this.el.simTilt.value = v.tiltDeg;
          this.el.simSpeed.value = v.speedKmh;
          this.el.simGforce.value = v.gForce;
          this.el.simTiltVal.textContent = `${v.tiltDeg}°`;
          this.el.simSpeedVal.textContent = `${v.speedKmh} km/jam`;
          this.el.simGforceVal.textContent = `${Number(v.gForce).toFixed(1)} G`;
        });
      });
    });

    // ESP32 mode controls
    this.el.btnStartEsp32.addEventListener('click', () => {
      this.sensorManager.startEsp32Polling();
    });

    this.el.btnInjectEsp32.addEventListener('click', () => {
      this.audio.unlock();
      if (this.detector.state === STATES.JATUH) {
        this.detector.resetManual();
      }
      // Catat gerak sesaat lalu kirim paket contoh ESP32
      this.detector.markRecentMotion(Date.now() - 1500);
      this.sensorManager.injectEsp32SamplePacket({
        deviceId: this.store.settings.deviceId,
        mpu6050: { rollDeg: 18.4, pitchDeg: 2.1, gForce: 1.12 },
        hallEffect: { pulses: 14, rpm: 324.3, speedKmh: 36.0 },
        gps: { lat: -7.27582, lng: 112.79374, accuracy: 6, valid: true },
        relayCutOff: false,
        buzzerActive: false,
        updatedAt: Date.now(),
      });
    });

    // Manual Reset & Mute
    this.el.btnManualReset.addEventListener('click', () => this.performManualReset());
    this.el.btnMuteBuzzer.addEventListener('click', () => this.silenceBuzzer());
    this.el.btnCrashSilence.addEventListener('click', () => {
      this.silenceBuzzer();
      this.el.crashDialog.close();
    });
    this.el.btnCrashReset.addEventListener('click', () => {
      this.performManualReset();
      this.el.crashDialog.close();
    });

    // Offline simulation & clear logs
    this.el.btnToggleOffline.addEventListener('click', () => {
      const next = !this.store.simulateOffline;
      this.store.setSimulateOffline(next);
    });

    this.el.btnClearIncidents.addEventListener('click', () => {
      this.store.clearIncidents();
      this.selectedIncidentId = null;
      this.renderIncidents();
      this.renderCallLogs();
    });

    // Settings dialog
    this.el.btnOpenSettings.addEventListener('click', () => {
      this.populateSettingsForm();
      this.el.settingsDialog.showModal();
    });

    this.el.btnCancelSettings.addEventListener('click', () => {
      this.el.settingsDialog.close();
    });

    this.el.btnResetDefaults.addEventListener('click', () => {
      this.store.resetSettings();
      this.populateSettingsForm();
    });

    this.el.settingsForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const fd = new FormData(this.el.settingsForm);
      this.store.saveSettings({
        ambangMiring: Number(fd.get('ambangMiring')),
        ambangJatuh: Number(fd.get('ambangJatuh')),
        durasiValidasi: Number(fd.get('durasiValidasi')),
        jendelaRiwayatGerak: Number(fd.get('jendelaRiwayatGerak')),
        kelilingRoda: Number(fd.get('kelilingRoda')),
        pulsaPerPutaran: Number(fd.get('pulsaPerPutaran')),
        wajibRiwayatGerak: fd.get('wajibRiwayatGerak') === 'on',
        buzzerEnabled: fd.get('buzzerEnabled') === 'on',
        deviceId: String(fd.get('deviceId') || '').trim(),
        riderName: String(fd.get('riderName') || '').trim(),
        vehiclePlate: String(fd.get('vehiclePlate') || '').trim(),
        emergencyPhone: String(fd.get('emergencyPhone') || '').trim(),
        firebaseUrl: String(fd.get('firebaseUrl') || '').trim(),
        firebaseAuthToken: String(fd.get('firebaseAuthToken') || '').trim(),
      });
      this.el.settingsDialog.close();
    });

    // Copy buttons in ESP32 tab
    this.el.btnCopyJson.addEventListener('click', () => {
      this.copyText(this.el.esp32JsonPreview.textContent, this.el.btnCopyJson, 'Salin JSON');
    });
    this.el.btnCopyCpp.addEventListener('click', () => {
      this.copyText(this.el.esp32CppPreview.textContent, this.el.btnCopyCpp, 'Salin Kode ESP32');
    });

    window.addEventListener('online', () => this.renderNetworkAndQueue());
    window.addEventListener('offline', () => this.renderNetworkAndQueue());
  }

  init() {
    if (!this.sensorManager.isSecureForSensors()) {
      this.el.securityBanner.hidden = false;
    }

    this.renderNetworkAndQueue();
    this.renderIncidents();
    this.renderCallLogs();
    this.renderEsp32Snippets();

    this.riderMap.ensureInit(DEFAULT_COORDS.lat, DEFAULT_COORDS.lng, 15);
    this.sensorManager.startSimulationLoop();
  }

  switchView(viewName) {
    if (!this.el.views[viewName]) return;
    this.currentView = viewName;

    this.el.navButtons.forEach((btn) => {
      if (btn.dataset.view === viewName) {
        btn.setAttribute('aria-current', 'page');
      } else {
        btn.removeAttribute('aria-current');
      }
    });

    Object.entries(this.el.views).forEach(([key, section]) => {
      section.hidden = key !== viewName;
    });

    if (viewName === 'rider') {
      this.riderMap.invalidate();
      this.chart.draw(this.store.settings.ambangMiring, this.store.settings.ambangJatuh);
    } else if (viewName === 'ambulance') {
      this.ambulanceMap.ensureInit(DEFAULT_COORDS.lat, DEFAULT_COORDS.lng, 14);
      this.renderIncidents();
      this.ambulanceMap.invalidate();
    }
  }

  async switchSourceMode(nextMode) {
    this.el.modeButtons.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.mode === nextMode);
    });

    this.el.panelPhone.hidden = nextMode !== SOURCE_MODES.PHONE;
    this.el.panelSimulation.hidden = nextMode !== SOURCE_MODES.SIMULATION;
    this.el.panelEsp32.hidden = nextMode !== SOURCE_MODES.ESP32;

    if (nextMode === SOURCE_MODES.SIMULATION) {
      await this.sensorManager.setMode(SOURCE_MODES.SIMULATION);
    } else if (nextMode === SOURCE_MODES.PHONE) {
      await this.sensorManager.stop();
      this.sensorManager.mode = SOURCE_MODES.PHONE;
      this.el.sensorConnPill.textContent = 'Menunggu Izin HP';
      this.el.sourceBadge.textContent = 'Sumber: Sensor HP';
    } else if (nextMode === SOURCE_MODES.ESP32) {
      await this.sensorManager.stop();
      this.sensorManager.mode = SOURCE_MODES.ESP32;
      this.el.sensorConnPill.textContent = 'Siap Polling ESP32';
      this.el.sourceBadge.textContent = 'Sumber: ESP32 Firebase';
    }
  }

  handleSensorStatus(status) {
    if (status.mode === SOURCE_MODES.PHONE) {
      this.el.sourceBadge.textContent = 'Sumber: Sensor HP';
      this.el.sensorConnPill.textContent = status.active
        ? status.orientationActive
          ? 'Gyro Aktif'
          : 'Aktif (Gerakkan HP)'
        : 'Nonaktif';
      if (status.error) this.el.phoneFeedback.textContent = status.error;
      else if (status.info) this.el.phoneFeedback.textContent = status.info;
    } else if (status.mode === SOURCE_MODES.SIMULATION) {
      this.el.sourceBadge.textContent = 'Sumber: Simulasi Uji';
      this.el.sensorConnPill.textContent = 'Simulasi Aktif';
    } else if (status.mode === SOURCE_MODES.ESP32) {
      this.el.sourceBadge.textContent = 'Sumber: ESP32 Firebase';
      this.el.sensorConnPill.textContent = status.espState?.connected
        ? 'ESP32 Terhubung'
        : 'Menunggu Paket ESP32';
      if (status.espState?.lastError) {
        this.el.esp32Feedback.textContent = `Status: ${status.espState.lastError}`;
      } else if (status.info) {
        this.el.esp32Feedback.textContent = status.info;
      }
    }
  }

  handleTelemetry(frame) {
    this.lastTelemetry = frame;
    const result = this.detector.processSample(frame);

    // Update Audio Buzzer
    if (result.state === STATES.JATUH && result.buzzerActive) {
      this.audio.startAlarm();
    } else if (result.state === STATES.MIRING && result.validationProgress > 0) {
      this.audio.playWarningBeep();
    } else if (result.state === STATES.NORMAL) {
      this.audio.stop();
    }

    // Update UI Hero
    this.el.statusHero.dataset.state = result.state;
    this.el.stateBadge.textContent = result.state;
    this.el.stateBadge.className = `state-badge state-${result.state.toLowerCase()}`;

    if (result.state === STATES.NORMAL) {
      this.el.stateHeadline.textContent = 'Kondisi Motor Stabil';
    } else if (result.state === STATES.MIRING) {
      this.el.stateHeadline.textContent =
        result.validationProgress > 0
          ? 'Peringatan: Kemiringan Melebihi Ambang Jatuh!'
          : 'Peringatan: Motor Miring';
    } else {
      this.el.stateHeadline.textContent = 'DARURAT: Kecelakaan Jatuh Terkonfirmasi!';
    }
    this.el.stateReason.textContent = result.reason;

    // Validation bar
    const showProgress = result.state === STATES.MIRING && result.validationProgress > 0;
    this.el.validationWrap.hidden = !showProgress;
    if (showProgress) {
      this.el.validationProgress.value = Math.round(result.validationProgress * 100);
      this.el.validationCountdown.textContent = `${result.validationRemainingSec.toFixed(1)} dtk`;
    }

    // Actuators
    this.el.relayBox.classList.toggle('is-tripped', result.engineCutOff);
    this.el.relayStatus.textContent = result.engineCutOff
      ? 'TERPUTUS / ENGINE CUT-OFF (LATCHED)'
      : 'MESIN AKTIF (NORMAL)';

    this.el.buzzerBox.classList.toggle('is-tripped', result.buzzerActive);
    this.el.buzzerStatus.textContent = result.buzzerActive ? 'ALARM BERBUNYI!' : 'SIAGA (DIAM)';

    this.el.btnManualReset.hidden = !result.engineCutOff;
    this.el.btnMuteBuzzer.hidden = !result.buzzerActive;

    // KPI Cards
    this.el.kpiTilt.textContent = `${frame.tiltDeg.toFixed(1)}°`;
    this.el.kpiTiltSub.textContent = `Miring ≥ ${this.store.settings.ambangMiring}° | Jatuh ≥ ${this.store.settings.ambangJatuh}°`;
    this.el.kpiSpeed.textContent = `${frame.speedKmh.toFixed(1)} km/j`;
    this.el.kpiRpm.textContent = `${result.rpm.toFixed(1)} RPM (Roda)`;
    this.el.kpiGforce.textContent = `${frame.gForce.toFixed(2)} G`;
    this.el.kpiPitch.textContent = `Pitch: ${frame.pitchDeg.toFixed(1)}°`;

    const gps = frame.gps || DEFAULT_COORDS;
    this.el.kpiGps.textContent = `${gps.lat.toFixed(5)}, ${gps.lng.toFixed(5)}`;
    this.el.kpiGpsStatus.textContent = gps.statusText || 'GPS Siap';

    this.el.motionContextPill.textContent = result.hasRecentMotion
      ? `Riwayat Gerak: Aktif (${result.motionAgeSec.toFixed(1)} dtk lalu)`
      : 'Riwayat Gerak: Diam (Parkir)';

    // Chart & Horizon SVG
    updateHorizonGauge(this.el.horizonSvg, frame.tiltDeg, result.state);
    this.chart.push(frame.tiltDeg, result.state);
    if (this.currentView === 'rider') {
      this.chart.draw(this.store.settings.ambangMiring, this.store.settings.ambangJatuh);
      this.riderMap.updateLivePosition(
        gps.lat,
        gps.lng,
        gps.accuracy || 15,
        result.state,
        `${this.store.settings.vehiclePlate} (${result.state})`
      );
    }

    // Jika baru saja terkonfirmasi JATUH, buat kejadian unik & buka modal
    if (result.justConfirmedCrash) {
      const { incident, callEntry } = this.store.recordIncident({
        tiltDeg: frame.tiltDeg,
        speedKmh: frame.speedKmh,
        rpm: result.rpm,
        gForce: frame.gForce,
        gps,
        sourceMode: frame.sourceMode,
        reason: result.reason,
        engineCutOff: result.engineCutOff,
        buzzerActive: result.buzzerActive,
      });
      this.selectedIncidentId = incident.incidentId;
      this.openCrashModal(incident, callEntry);
    }

    // Throttle cloud device sync every 2s & update ESP32 JSON preview
    const now = Date.now();
    if (now - this.lastCloudSyncAt > 2000) {
      this.lastCloudSyncAt = now;
      this.store.saveDeviceTelemetry({
        deviceId: this.store.settings.deviceId,
        sourceMode: frame.sourceMode,
        state: result.state,
        mpu6050: {
          rollDeg: frame.tiltDeg,
          pitchDeg: frame.pitchDeg,
          gForce: frame.gForce,
        },
        hallEffect: {
          rpm: result.rpm,
          speedKmh: frame.speedKmh,
        },
        gps: {
          lat: gps.lat,
          lng: gps.lng,
          accuracy: gps.accuracy || 10,
          valid: Boolean(gps.valid),
        },
        relayCutOff: result.engineCutOff,
        buzzerActive: result.buzzerActive,
        updatedAt: now,
      });
      if (this.currentView === 'esp32') {
        this.renderEsp32Snippets();
      }
    }
  }

  openCrashModal(incident, callEntry) {
    this.el.crashModalSummary.textContent = incident.reason;
    this.el.crashModalId.textContent = incident.incidentId;
    this.el.crashModalGps.textContent = `${incident.gps.lat.toFixed(5)}, ${incident.gps.lng.toFixed(5)}`;
    this.el.crashModalCall.textContent = `${callEntry.toNumber} (${callEntry.callbackStatus})`;
    if (!this.el.crashDialog.open) {
      this.el.crashDialog.showModal();
    }
  }

  performManualReset() {
    this.detector.resetManual();
    this.audio.stop();
    if (this.sensorManager.mode === SOURCE_MODES.SIMULATION) {
      this.sensorManager.setSimulationValues({ tiltDeg: 0, speedKmh: 0, gForce: 1.0 });
      this.el.simTilt.value = 0;
      this.el.simSpeed.value = 0;
      this.el.simGforce.value = 1.0;
      this.el.simTiltVal.textContent = '0°';
      this.el.simSpeedVal.textContent = '0 km/jam';
      this.el.simGforceVal.textContent = '1.0 G';
      this.el.simFeedback.textContent = 'Sistem di-reset manual ke kondisi NORMAL.';
    }
  }

  silenceBuzzer() {
    this.detector.silenceBuzzer();
    this.audio.stop();
  }

  renderNetworkAndQueue() {
    const online = this.store.isOnline();
    this.el.networkBadge.textContent = online ? 'Online' : 'Offline';
    this.el.networkBadge.className = `pill ${online ? 'pill-online' : 'pill-offline'}`;

    const qLen = this.store.offlineQueue.length;
    this.el.queueBadge.hidden = qLen === 0;
    this.el.queueBadge.textContent = `Antrean Offline: ${qLen}`;

    this.el.btnToggleOffline.textContent = this.store.simulateOffline
      ? 'Sambungkan Ulang Jaringan'
      : 'Simulasi Putus Jaringan';
    this.el.btnToggleOffline.className = this.store.simulateOffline
      ? 'btn btn-success btn-sm'
      : 'btn btn-secondary btn-sm';
  }

  renderIncidents() {
    const list = this.store.incidents;
    const activeCount = list.filter((i) => i.status !== 'SELESAI').length;
    this.el.navIncidentCount.hidden = activeCount === 0;
    this.el.navIncidentCount.textContent = String(activeCount);

    // Rider incident list
    if (list.length === 0) {
      this.el.riderIncidentList.innerHTML =
        '<p class="empty-state">Belum ada kejadian jatuh tercatat. Gunakan tombol "Simulasi Jatuh" atau miringkan HP saat bergerak untuk menguji.</p>';
    } else {
      this.el.riderIncidentList.innerHTML = list
        .map(
          (inc) => `
          <div class="incident-item">
            <div class="incident-top">
              <strong class="mono">${escapeHtml(inc.incidentId)}</strong>
              <span class="status-chip ${statusChipClass(inc.status)}">${escapeHtml(inc.status)}</span>
            </div>
            <div class="incident-meta">
              ${formatTime(inc.createdAt)} • Kemiringan ${inc.tiltDeg}° • ${inc.gps.lat.toFixed(5)}, ${inc.gps.lng.toFixed(5)}
            </div>
            <div class="incident-meta">
              Sinkronisasi Cloud: ${inc.syncedToCloud ? 'Terkirim' : 'Menunggu antrean offline'} • Sumber: ${escapeHtml(inc.sourceMode)}
            </div>
          </div>`
        )
        .join('');
    }

    // Ambulance incident list
    if (list.length === 0) {
      this.el.ambulanceIncidentList.innerHTML =
        '<p class="empty-state">Belum ada laporan kecelakaan masuk.</p>';
      this.el.ambSelectedId.textContent = 'Belum ada kejadian';
      this.el.ambulanceDetail.innerHTML =
        '<p class="empty-state">Belum ada kejadian untuk ditangani.</p>';
      this.ambulanceMap.renderIncidents([], null);
      return;
    }

    if (!this.selectedIncidentId || !list.some((i) => i.incidentId === this.selectedIncidentId)) {
      this.selectedIncidentId = list[0].incidentId;
    }

    this.el.ambulanceIncidentList.innerHTML = list
      .map((inc) => {
        const selected = inc.incidentId === this.selectedIncidentId;
        return `
        <div class="incident-item is-clickable ${selected ? 'is-selected' : ''}" data-incident-id="${escapeHtml(inc.incidentId)}">
          <div class="incident-top">
            <strong class="mono">${escapeHtml(inc.incidentId)}</strong>
            <span class="status-chip ${statusChipClass(inc.status)}">${escapeHtml(inc.status)}</span>
          </div>
          <div class="incident-meta">
            <strong>${escapeHtml(inc.riderName)}</strong> (${escapeHtml(inc.vehiclePlate)}) • ${formatTime(inc.createdAt)}
          </div>
          <div class="incident-meta">${escapeHtml(inc.reason)}</div>
        </div>`;
      })
      .join('');

    this.el.ambulanceIncidentList.querySelectorAll('[data-incident-id]').forEach((el) => {
      el.addEventListener('click', () => {
        this.selectedIncidentId = el.dataset.incidentId;
        this.renderIncidents();
      });
    });

    const selectedInc = list.find((i) => i.incidentId === this.selectedIncidentId) || list[0];
    this.el.ambSelectedId.textContent = selectedInc.incidentId;
    this.renderAmbulanceDetail(selectedInc);

    if (this.currentView === 'ambulance') {
      this.ambulanceMap.renderIncidents(list, selectedInc.incidentId, (id) => {
        this.selectedIncidentId = id;
        this.renderIncidents();
      });
    }
  }

  renderAmbulanceDetail(inc) {
    const lat = inc.gps.lat;
    const lng = inc.gps.lng;
    const gmapsUrl = `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
    const phoneDigits = String(inc.emergencyPhone || '').replace(/[^\d+]/g, '');
    const waDigits = phoneDigits.replace(/^\+/, '');
    const waText = encodeURIComponent(
      `Halo tim/kontak darurat ${inc.riderName}, petugas menindaklanjuti kejadian ${inc.incidentId} di koordinat ${lat}, ${lng}.`
    );

    const statusButtons = INCIDENT_STATUSES.map(
      (st) => `
      <button type="button" class="btn btn-sm ${inc.status === st ? 'btn-primary' : 'btn-secondary'}" data-next-status="${st}">
        ${st}
      </button>`
    ).join('');

    this.el.ambulanceDetail.innerHTML = `
      <div class="incident-top">
        <strong>Informasi Korban &amp; Kendaraan</strong>
        <span class="status-chip ${statusChipClass(inc.status)}">${escapeHtml(inc.status)}</span>
      </div>
      <div class="detail-grid">
        <div><span>Nama Pengendara</span><strong>${escapeHtml(inc.riderName)}</strong></div>
        <div><span>Plat / Perangkat</span><strong>${escapeHtml(inc.vehiclePlate)} (${escapeHtml(inc.deviceId)})</strong></div>
        <div><span>Koordinat GPS</span><strong class="mono">${lat.toFixed(6)}, ${lng.toFixed(6)}</strong></div>
        <div><span>Status GPS</span><strong>${escapeHtml(inc.gps.note)}</strong></div>
        <div><span>Kemiringan / Benturan</span><strong class="mono">${inc.tiltDeg}° / ${inc.gForce} G</strong></div>
        <div><span>Kontak Darurat Uji</span><strong class="mono">${escapeHtml(inc.emergencyPhone)}</strong></div>
      </div>

      <div class="preset-label">Perbarui Status Penanganan (Lampiran 5):</div>
      <div class="btn-row">${statusButtons}</div>

      <div class="btn-row">
        <a class="btn btn-primary btn-sm" href="${gmapsUrl}" target="_blank" rel="noopener noreferrer">
          Buka Rute Google Maps
        </a>
        <a class="btn btn-secondary btn-sm" href="tel:${escapeHtml(phoneDigits)}">
          Telepon Kontak Uji
        </a>
        <a class="btn btn-secondary btn-sm" href="https://wa.me/${escapeHtml(waDigits)}?text=${waText}" target="_blank" rel="noopener noreferrer">
          Kirim WhatsApp
        </a>
      </div>
    `;

    this.el.ambulanceDetail.querySelectorAll('[data-next-status]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.store.updateIncidentStatus(inc.incidentId, btn.dataset.nextStatus);
      });
    });
  }

  renderCallLogs() {
    const logs = this.store.callLogs;
    if (logs.length === 0) {
      this.el.twilioLogBody.innerHTML =
        '<tr><td colspan="5" class="empty-cell">Belum ada pemicuan panggilan suara otomatis.</td></tr>';
      return;
    }

    this.el.twilioLogBody.innerHTML = logs
      .map(
        (log) => `
      <tr>
        <td class="mono">${escapeHtml(log.callSid)}</td>
        <td class="mono">${escapeHtml(log.incidentId)}</td>
        <td class="mono">${escapeHtml(log.toNumber)}</td>
        <td><span class="pill pill-neutral">${escapeHtml(log.callbackStatus)}</span></td>
        <td>${escapeHtml(log.message)}</td>
      </tr>`
      )
      .join('');
  }

  renderEsp32Snippets() {
    const s = this.store.settings;
    if (this.el.espDeviceLabel) {
      this.el.espDeviceLabel.textContent = s.deviceId;
    }

    const liveSample = {
      deviceId: s.deviceId,
      sourceMode: 'ESP32_FIREBASE',
      state: this.detector.state,
      mpu6050: {
        rollDeg: Number((this.lastTelemetry?.tiltDeg ?? 12.4).toFixed(1)),
        pitchDeg: Number((this.lastTelemetry?.pitchDeg ?? 1.8).toFixed(1)),
        gForce: Number((this.lastTelemetry?.gForce ?? 1.05).toFixed(2)),
      },
      hallEffect: {
        pulsesPerInterval: 10,
        rpm: Number((this.lastTelemetry?.rpm ?? 295.0).toFixed(1)),
        speedKmh: Number((this.lastTelemetry?.speedKmh ?? 32.7).toFixed(1)),
      },
      gps: {
        lat: Number((this.lastTelemetry?.gps?.lat ?? DEFAULT_COORDS.lat).toFixed(6)),
        lng: Number((this.lastTelemetry?.gps?.lng ?? DEFAULT_COORDS.lng).toFixed(6)),
        valid: Boolean(this.lastTelemetry?.gps?.valid ?? true),
      },
      relayCutOff: this.detector.engineCutOff,
      buzzerActive: this.detector.buzzerActive,
      updatedAt: Date.now(),
    };

    this.el.esp32JsonPreview.textContent = JSON.stringify(liveSample, null, 2);

    const fbBase = s.firebaseUrl?.trim() || 'https://PROYEK-ANDA-default-rtdb.asia-southeast1.firebasedatabase.app';
    this.el.esp32CppPreview.textContent = `// Snippet Integrasi ESP32 -> Firebase RTDB (HTTPS REST PUT)
#include <WiFi.h>
#include <HTTPClient.h>
#include <WiFiClientSecure.h>

const char* FIREBASE_HOST = "${fbBase}";
const char* DEVICE_ID = "${s.deviceId}";

void kirimTelemetriKeFirebase(float rollDeg, float rpm, float speedKmh, double lat, double lng, bool jatuh) {
  if (WiFi.status() != WL_CONNECTED) return;

  WiFiClientSecure client;
  client.setInsecure(); // Gunakan root CA Firebase untuk produksi
  HTTPClient http;

  String url = String(FIREBASE_HOST) + "/devices/" + DEVICE_ID + ".json";
  http.begin(client, url);
  http.addHeader("Content-Type", "application/json");

  String payload = "{";
  payload += "\\"deviceId\\":\\"" + String(DEVICE_ID) + "\\",";
  payload += "\\"state\\":\\"" + String(jatuh ? "JATUH" : "NORMAL") + "\\",";
  payload += "\\"mpu6050\\":{\\"rollDeg\\":" + String(rollDeg, 1) + ",\\"gForce\\":1.05},";
  payload += "\\"hallEffect\\":{\\"rpm\\":" + String(rpm, 1) + ",\\"speedKmh\\":" + String(speedKmh, 1) + "},";
  payload += "\\"gps\\":{\\"lat\\":" + String(lat, 6) + ",\\"lng\\":" + String(lng, 6) + ",\\"valid\\":true},";
  payload += "\\"relayCutOff\\":" + String(jatuh ? "true" : "false") + ",";
  payload += "\\"buzzerActive\\":" + String(jatuh ? "true" : "false");
  payload += "}";

  http.PUT(payload);
  http.end();
}`;
  }

  populateSettingsForm() {
    const s = this.store.settings;
    const form = this.el.settingsForm;
    form.elements.ambangMiring.value = s.ambangMiring;
    form.elements.ambangJatuh.value = s.ambangJatuh;
    form.elements.durasiValidasi.value = s.durasiValidasi;
    form.elements.jendelaRiwayatGerak.value = s.jendelaRiwayatGerak;
    form.elements.kelilingRoda.value = s.kelilingRoda;
    form.elements.pulsaPerPutaran.value = s.pulsaPerPutaran;
    form.elements.wajibRiwayatGerak.checked = Boolean(s.wajibRiwayatGerak);
    form.elements.buzzerEnabled.checked = Boolean(s.buzzerEnabled);
    form.elements.deviceId.value = s.deviceId;
    form.elements.riderName.value = s.riderName;
    form.elements.vehiclePlate.value = s.vehiclePlate;
    form.elements.emergencyPhone.value = s.emergencyPhone;
    form.elements.firebaseUrl.value = s.firebaseUrl || '';
    form.elements.firebaseAuthToken.value = s.firebaseAuthToken || '';
  }

  async copyText(text, btn, defaultLabel) {
    try {
      await navigator.clipboard.writeText(text);
      btn.textContent = 'Tersalin!';
      window.setTimeout(() => {
        btn.textContent = defaultLabel;
      }, 1500);
    } catch {
      btn.textContent = 'Gagal menyalin';
    }
  }
}

window.addEventListener('DOMContentLoaded', () => {
  new MotoGuardApp();
});
