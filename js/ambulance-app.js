import { BuzzerAudio } from './audio.js';
import { DEFAULT_COORDS, INCIDENT_STATUSES } from './config.js';
import { MapWidget } from './map.js';
import { DataStore } from './store.js';
import {
  buildSharedPageUrl,
  copyTextWithFeedback,
  escapeHtml,
  formatTime,
  setupClosedByAnyFallback,
  statusChipClass,
} from './ui-utils.js';

class AmbulanceApp {
  constructor() {
    this.store = new DataStore();
    this.audio = new BuzzerAudio();
    this.audioAlertsEnabled = true;

    this.map = new MapWidget('ambulance-map', 'ambulance-map-fallback');
    this.selectedIncidentId = this.store.incidents[0]?.incidentId || null;
    this.statusFilter = 'ALL';
    this.knownIncidentIds = new Set(this.store.incidents.map((i) => i.incidentId));

    this.bindElements();
    this.bindEvents();
    setupClosedByAnyFallback();

    this.store.subscribe((reason) => {
      if (reason === 'incident') {
        this.detectNewIncomingIncident();
      }
      this.renderConnectionStatus();
      this.renderLiveDevices();
      this.renderIncidents();
      this.renderCallLogs();
    });

    this.init();
  }

  bindElements() {
    this.el = {
      networkBadge: document.getElementById('amb-network-badge'),
      cloudBadge: document.getElementById('amb-cloud-badge'),
      dbBanner: document.getElementById('amb-db-banner'),
      newAlertBanner: document.getElementById('amb-new-alert-banner'),
      alertText: document.getElementById('amb-alert-text'),
      btnDismissAlert: document.getElementById('btn-dismiss-alert'),
      linkToRider: document.getElementById('link-to-rider'),
      btnAudio: document.getElementById('btn-amb-audio'),
      btnSettings: document.getElementById('btn-amb-settings'),

      lastSync: document.getElementById('amb-last-sync'),
      liveDevicesGrid: document.getElementById('live-devices-grid'),
      filterButtons: document.querySelectorAll('.filter-btn'),
      btnClear: document.getElementById('btn-amb-clear'),
      incidentList: document.getElementById('ambulance-incident-list'),
      selectedIdPill: document.getElementById('amb-selected-id'),
      detailBox: document.getElementById('ambulance-detail'),
      twilioLogBody: document.getElementById('twilio-log-body'),

      dialog: document.getElementById('amb-settings-dialog'),
      form: document.getElementById('amb-settings-form'),
      btnCancel: document.getElementById('btn-amb-cancel'),
      btnCopyRiderLink: document.getElementById('btn-copy-rider-link'),
    };
  }

  bindEvents() {
    document.addEventListener('pointerdown', () => this.audio.unlock(), { once: true });

    this.el.btnAudio.addEventListener('click', () => {
      this.audio.unlock();
      this.audioAlertsEnabled = !this.audioAlertsEnabled;
      this.el.btnAudio.textContent = `Suara Alert: ${this.audioAlertsEnabled ? 'Aktif' : 'Mati'}`;
      if (!this.audioAlertsEnabled) {
        this.audio.stop();
      }
    });

    this.el.btnDismissAlert.addEventListener('click', () => {
      this.el.newAlertBanner.hidden = true;
      this.audio.stop();
    });

    this.el.filterButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        this.statusFilter = btn.dataset.filter;
        this.el.filterButtons.forEach((b) =>
          b.classList.toggle('active', b.dataset.filter === this.statusFilter)
        );
        this.renderIncidents();
      });
    });

    this.el.btnClear.addEventListener('click', () => {
      this.store.clearIncidents({ clearCloud: this.store.hasFirebase() });
      this.selectedIncidentId = null;
      this.knownIncidentIds.clear();
      this.el.newAlertBanner.hidden = true;
      this.audio.stop();
      this.renderIncidents();
      this.renderCallLogs();
    });

    this.el.btnSettings.addEventListener('click', () => {
      this.el.form.elements.firebaseUrl.value = this.store.settings.firebaseUrl || '';
      this.el.form.elements.firebaseAuthToken.value = this.store.settings.firebaseAuthToken || '';
      this.el.dialog.showModal();
    });

    this.el.btnCancel.addEventListener('click', () => {
      this.el.dialog.close();
    });

    this.el.form.addEventListener('submit', (e) => {
      e.preventDefault();
      const fd = new FormData(this.el.form);
      this.store.saveSettings({
        firebaseUrl: String(fd.get('firebaseUrl') || '').trim(),
        firebaseAuthToken: String(fd.get('firebaseAuthToken') || '').trim(),
      });
      this.store.startCloudSync({ intervalMs: 2500, includeDevices: true });
      this.el.dialog.close();
    });

    this.el.btnCopyRiderLink.addEventListener('click', () => {
      const fbUrl = this.el.form.elements.firebaseUrl.value || this.store.settings.firebaseUrl;
      const token =
        this.el.form.elements.firebaseAuthToken.value || this.store.settings.firebaseAuthToken;
      const link = buildSharedPageUrl('index.html', fbUrl, token);
      copyTextWithFeedback(link, this.el.btnCopyRiderLink, 'Salin Link App Motor (Auto-Konek DB)');
    });

    window.addEventListener('online', () => this.renderConnectionStatus());
    window.addEventListener('offline', () => this.renderConnectionStatus());
  }

  init() {
    this.map.ensureInit(DEFAULT_COORDS.lat, DEFAULT_COORDS.lng, 14);
    this.renderConnectionStatus();
    this.renderLiveDevices();
    this.renderIncidents();
    this.renderCallLogs();
    this.store.startCloudSync({ intervalMs: 2500, includeDevices: true });
  }

  detectNewIncomingIncident() {
    let newestNew = null;
    for (const inc of this.store.incidents) {
      if (!this.knownIncidentIds.has(inc.incidentId)) {
        this.knownIncidentIds.add(inc.incidentId);
        if (inc.status === 'BARU') {
          newestNew = inc;
        }
      }
    }

    if (newestNew) {
      this.selectedIncidentId = newestNew.incidentId;
      this.el.alertText.textContent = `${newestNew.riderName} (${newestNew.vehiclePlate}) — ID ${newestNew.incidentId} di ${newestNew.gps.lat.toFixed(5)}, ${newestNew.gps.lng.toFixed(5)}`;
      this.el.newAlertBanner.hidden = false;
      if (this.audioAlertsEnabled) {
        this.audio.playTone(1960, 260, 0.22, 'triangle');
        window.setTimeout(() => this.audio.playTone(2460, 320, 0.22, 'triangle'), 300);
      }
    }
  }

  renderConnectionStatus() {
    const online = this.store.isOnline();
    this.el.networkBadge.textContent = online ? 'Online' : 'Offline';
    this.el.networkBadge.className = `pill ${online ? 'pill-online' : 'pill-offline'}`;

    const hasFb = this.store.hasFirebase();
    this.el.dbBanner.hidden = hasFb;

    if (!hasFb) {
      this.el.cloudBadge.textContent = 'Database: Mode Lokal';
      this.el.cloudBadge.className = 'pill pill-neutral';
      this.el.lastSync.textContent = 'Sinkron lokal (BroadcastChannel)';
    } else if (this.store.cloudSyncStatus.connected) {
      this.el.cloudBadge.textContent = 'Firebase: Terhubung';
      this.el.cloudBadge.className = 'pill pill-online';
      this.el.lastSync.textContent = `Sync: ${formatTime(this.store.cloudSyncStatus.lastSyncAt)}`;
    } else if (this.store.cloudSyncStatus.lastError) {
      this.el.cloudBadge.textContent = 'Firebase: Gangguan';
      this.el.cloudBadge.className = 'pill pill-offline';
      this.el.lastSync.textContent = this.store.cloudSyncStatus.lastError;
    } else {
      this.el.cloudBadge.textContent = 'Firebase: Menghubungkan...';
      this.el.cloudBadge.className = 'pill pill-neutral';
    }

    this.el.linkToRider.href = buildSharedPageUrl(
      'index.html',
      this.store.settings.firebaseUrl,
      this.store.settings.firebaseAuthToken
    );
  }

  renderLiveDevices() {
    const remoteMap = this.store.remoteDevices || {};
    const devices = Object.values(remoteMap).filter((d) => d && d.deviceId);

    if (devices.length === 0 && this.store.deviceState && this.store.deviceState.deviceId) {
      devices.push(this.store.deviceState);
    }

    if (devices.length === 0) {
      this.el.liveDevicesGrid.innerHTML =
        '<p class="empty-state">Belum ada telemetri unit motor aktif. Buka App Motor pada tab/perangkat lain dengan URL Firebase yang sama.</p>';
      return;
    }

    this.el.liveDevicesGrid.innerHTML = devices
      .map((dev) => {
        const st = dev.state || 'NORMAL';
        const stateCls =
          st === 'JATUH' ? 'state-jatuh' : st === 'MIRING' ? 'state-miring' : 'state-normal';
        const roll = Number(dev.mpu6050?.rollDeg ?? 0).toFixed(1);
        const speed = Number(dev.hallEffect?.speedKmh ?? 0).toFixed(1);
        const lat = Number(dev.gps?.lat ?? DEFAULT_COORDS.lat).toFixed(5);
        const lng = Number(dev.gps?.lng ?? DEFAULT_COORDS.lng).toFixed(5);
        return `
        <div class="device-tile">
          <div class="incident-top">
            <strong class="mono">${escapeHtml(dev.deviceId)}</strong>
            <span class="state-badge ${stateCls}">${escapeHtml(st)}</span>
          </div>
          <div class="incident-meta">
            Miring: <strong class="mono">${roll}°</strong> • Kecepatan: <strong class="mono">${speed} km/j</strong>
          </div>
          <div class="incident-meta mono">${lat}, ${lng}</div>
          <div class="incident-meta">Update: ${formatTime(dev.updatedAt)} • ${escapeHtml(dev.sourceMode || '-')}</div>
        </div>`;
      })
      .join('');
  }

  getFilteredIncidents() {
    const all = this.store.incidents;
    if (this.statusFilter === 'ACTIVE') {
      return all.filter((i) => i.status !== 'SELESAI');
    }
    if (this.statusFilter === 'SELESAI') {
      return all.filter((i) => i.status === 'SELESAI');
    }
    return all;
  }

  renderIncidents() {
    const list = this.getFilteredIncidents();

    if (list.length === 0) {
      this.el.incidentList.innerHTML =
        '<p class="empty-state">Tidak ada kejadian pada filter ini.</p>';
      this.el.selectedIdPill.textContent = 'Belum ada kejadian';
      this.el.detailBox.innerHTML =
        '<p class="empty-state">Menunggu laporan kejadian jatuh dari Aplikasi Motor atau ESP32.</p>';
      this.map.renderIncidents([], null);
      return;
    }

    if (!this.selectedIncidentId || !list.some((i) => i.incidentId === this.selectedIncidentId)) {
      this.selectedIncidentId = list[0].incidentId;
    }

    this.el.incidentList.innerHTML = list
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

    this.el.incidentList.querySelectorAll('[data-incident-id]').forEach((el) => {
      el.addEventListener('click', () => {
        this.selectedIncidentId = el.dataset.incidentId;
        this.renderIncidents();
      });
    });

    const selectedInc = list.find((i) => i.incidentId === this.selectedIncidentId) || list[0];
    this.el.selectedIdPill.textContent = selectedInc.incidentId;
    this.renderDetail(selectedInc);
    this.map.renderIncidents(list, selectedInc.incidentId, (id) => {
      this.selectedIncidentId = id;
      this.renderIncidents();
    });
  }

  renderDetail(inc) {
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

    this.el.detailBox.innerHTML = `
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

      <div class="preset-label">Perbarui Status Penanganan (tersinkron balik ke App Motor):</div>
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

    this.el.detailBox.querySelectorAll('[data-next-status]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.store.updateIncidentStatus(inc.incidentId, btn.dataset.nextStatus);
        if (btn.dataset.nextStatus !== 'BARU') {
          this.el.newAlertBanner.hidden = true;
          this.audio.stop();
        }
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
}

window.addEventListener('DOMContentLoaded', () => {
  new AmbulanceApp();
});
