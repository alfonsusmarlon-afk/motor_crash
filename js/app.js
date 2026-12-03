import { BuzzerAudio } from './audio.js';
import { TiltChart, updateHorizonGauge } from './charts.js';
import { DEFAULT_COORDS } from './config.js';
import { FallDetector, STATES } from './detector.js';
import { MapWidget } from './map.js';
import { SensorManager, SOURCE_MODES } from './sensors.js';
import { DataStore } from './store.js';
import {
  buildSharedPageUrl,
  copyTextWithFeedback,
  escapeHtml,
  formatTime,
  setupClosedByAnyFallback,
  statusChipClass,
} from './ui-utils.js';

class MotoGuardApp {
  constructor() {
    this.store = new DataStore();
    this.detector = new FallDetector(this.store.settings);
    this.audio = new BuzzerAudio();
    this.audio.setEnabled(this.store.settings.buzzerEnabled);

    this.chart = new TiltChart(document.getElementById('tilt-chart'));
    this.riderMap = new MapWidget('rider-map', 'rider-map-fallback');

    this.currentView = 'rider';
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
      this.renderEsp32Snippets();
    });

    this.init();
  }

  bindElements() {
    this.el = {
      networkBadge: document.getElementById('network-badge'),
      cloudBadge: document.getElementById('cloud-badge'),
      queueBadge: document.getElementById('queue-badge'),
      securityBanner: document.getElementById('security-banner'),
      firebaseErrorBanner: document.getElementById('firebase-error-banner'),
      firebaseErrorText: document.getElementById('firebase-error-text'),
      btnFixFirebase: document.getElementById('btn-fix-firebase'),
      navButtons: document.querySelectorAll('.nav-btn[data-view]'),
      linkToAmbulance: document.getElementById('link-to-ambulance'),
      navIncidentCount: document.getElementById('nav-incident-count'),
      views: {
        rider: document.getElementById('view-rider'),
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
      btnCopyAmbulanceLink: document.getElementById('btn-copy-ambulance-link'),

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
    document.addEventListener('pointerdown', () => this.audio.unlock(), { once: true });

    this.el.navButtons.forEach((btn) => {
      btn.addEventListener('click', () => this.switchView(btn.dataset.view));
    });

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
      this.store.clearIncidents({ clearCloud: this.store.hasFirebase() });
      this.renderIncidents();
    });

    // Settings dialog
    this.el.btnOpenSettings.addEventListener('click', () => {
      this.populateSettingsForm();
      this.el.settingsDialog.showModal();
    });

    this.el.btnFixFirebase.addEventListener('click', () => {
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

    this.el.btnCopyAmbulanceLink.addEventListener('click', () => {
      const fbUrl =
        this.el.settingsForm.elements.firebaseUrl.value || this.store.settings.firebaseUrl;
      const token =
        this.el.settingsForm.elements.firebaseAuthToken.value ||
        this.store.settings.firebaseAuthToken;
      const link = buildSharedPageUrl('ambulance.html', fbUrl, token);
      copyTextWithFeedback(
        link,
        this.el.btnCopyAmbulanceLink,
        'Salin Link App Ambulans (Auto-Konek DB)'
      );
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
      this.store.startCloudSync({ intervalMs: 2500, includeDevices: false });
      this.el.settingsDialog.close();
    });

    // Copy buttons in ESP32 tab
    this.el.btnCopyJson.addEventListener('click', () => {
      copyTextWithFeedback(
        this.el.esp32JsonPreview.textContent,
        this.el.btnCopyJson,
        'Salin JSON'
      );
    });
    this.el.btnCopyCpp.addEventListener('click', () => {
      copyTextWithFeedback(
        this.el.esp32CppPreview.textContent,
        this.el.btnCopyCpp,
        'Salin Kode ESP32'
      );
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
    this.renderEsp32Snippets();

    this.riderMap.ensureInit(DEFAULT_COORDS.lat, DEFAULT_COORDS.lng, 15);
    this.sensorManager.startSimulationLoop();
    this.store.startCloudSync({ intervalMs: 2500, includeDevices: false });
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

    if (result.state === STATES.JATUH && result.buzzerActive) {
      this.audio.startAlarm();
    } else if (result.state === STATES.MIRING && result.validationProgress > 0) {
      this.audio.playWarningBeep();
    } else if (result.state === STATES.NORMAL) {
      this.audio.stop();
    }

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

    const showProgress = result.state === STATES.MIRING && result.validationProgress > 0;
    this.el.validationWrap.hidden = !showProgress;
    if (showProgress) {
      this.el.validationProgress.value = Math.round(result.validationProgress * 100);
      this.el.validationCountdown.textContent = `${result.validationRemainingSec.toFixed(1)} dtk`;
    }

    this.el.relayBox.classList.toggle('is-tripped', result.engineCutOff);
    this.el.relayStatus.textContent = result.engineCutOff
      ? 'TERPUTUS / ENGINE CUT-OFF (LATCHED)'
      : 'MESIN AKTIF (NORMAL)';

    this.el.buzzerBox.classList.toggle('is-tripped', result.buzzerActive);
    this.el.buzzerStatus.textContent = result.buzzerActive ? 'ALARM BERBUNYI!' : 'SIAGA (DIAM)';

    this.el.btnManualReset.hidden = !result.engineCutOff;
    this.el.btnMuteBuzzer.hidden = !result.buzzerActive;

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
      this.openCrashModal(incident, callEntry);
    }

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

    const hasFb = this.store.hasFirebase();
    const fbError = this.store.cloudSyncStatus.lastError;
    if (!hasFb) {
      this.el.cloudBadge.textContent = 'Database: Mode Lokal';
      this.el.cloudBadge.className = 'pill pill-neutral';
      this.el.firebaseErrorBanner.hidden = true;
    } else if (this.store.cloudSyncStatus.connected) {
      this.el.cloudBadge.textContent = 'Firebase: Terhubung';
      this.el.cloudBadge.className = 'pill pill-online';
      this.el.firebaseErrorBanner.hidden = true;
    } else if (fbError) {
      this.el.cloudBadge.textContent = 'Firebase: Gangguan';
      this.el.cloudBadge.className = 'pill pill-offline';
      this.el.firebaseErrorText.textContent = fbError;
      this.el.firebaseErrorBanner.hidden = false;
    } else {
      this.el.cloudBadge.textContent = 'Firebase: Menghubungkan...';
      this.el.cloudBadge.className = 'pill pill-neutral';
      this.el.firebaseErrorBanner.hidden = true;
    }

    this.el.linkToAmbulance.href = buildSharedPageUrl(
      'ambulance.html',
      this.store.settings.firebaseUrl,
      this.store.settings.firebaseAuthToken
    );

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

    if (list.length === 0) {
      this.el.riderIncidentList.innerHTML =
        '<p class="empty-state">Belum ada kejadian jatuh tercatat. Gunakan tombol "Simulasi Jatuh" atau miringkan HP saat bergerak untuk menguji.</p>';
      return;
    }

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
            Cloud: ${inc.syncedToCloud ? 'Terkirim' : 'Antrean offline'} • Status Ambulans: <strong>${escapeHtml(inc.status)}</strong>
          </div>
        </div>`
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
}

window.addEventListener('DOMContentLoaded', () => {
  new MotoGuardApp();
});
