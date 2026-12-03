import { DEFAULT_COORDS } from './config.js';

/**
 * Wrapper aman untuk peta OpenStreetMap via Leaflet.
 * Tetap berjalan tanpa crash jika Leaflet gagal termuat saat mode offline.
 */
export class MapWidget {
  constructor(containerId, fallbackId) {
    this.containerEl = document.getElementById(containerId);
    this.fallbackEl = document.getElementById(fallbackId);
    this.map = null;
    this.marker = null;
    this.accuracyCircle = null;
    this.incidentMarkers = [];
  }

  ensureInit(lat = DEFAULT_COORDS.lat, lng = DEFAULT_COORDS.lng, zoom = 15) {
    if (!this.containerEl) return false;
    if (typeof window.L === 'undefined') {
      if (this.fallbackEl) {
        this.fallbackEl.hidden = false;
      }
      return false;
    }

    if (this.fallbackEl) {
      this.fallbackEl.hidden = true;
    }

    if (!this.map) {
      this.map = window.L.map(this.containerEl, {
        zoomControl: true,
        attributionControl: true,
      }).setView([lat, lng], zoom);

      window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; OpenStreetMap',
      }).addTo(this.map);
    }

    return true;
  }

  updateLivePosition(lat, lng, accuracy = 15, state = 'NORMAL', label = 'Posisi Motor') {
    const validLat = Number.isFinite(lat) ? lat : DEFAULT_COORDS.lat;
    const validLng = Number.isFinite(lng) ? lng : DEFAULT_COORDS.lng;

    if (!this.ensureInit(validLat, validLng, 16)) {
      if (this.fallbackEl) {
        this.fallbackEl.textContent = `Peta offline — Koordinat: ${validLat.toFixed(6)}, ${validLng.toFixed(6)} (±${accuracy || '-'} m)`;
      }
      return;
    }

    const color =
      state === 'JATUH' ? '#ef4444' : state === 'MIRING' ? '#f59e0b' : '#10b981';

    if (!this.marker) {
      this.marker = window.L.circleMarker([validLat, validLng], {
        radius: 10,
        color: '#ffffff',
        weight: 2,
        fillColor: color,
        fillOpacity: 0.95,
      }).addTo(this.map);
    } else {
      this.marker.setLatLng([validLat, validLng]);
      this.marker.setStyle({ fillColor: color });
    }

    this.marker.bindPopup(`<strong>${label}</strong><br>${validLat.toFixed(6)}, ${validLng.toFixed(6)}`);

    if (accuracy && accuracy > 0) {
      if (!this.accuracyCircle) {
        this.accuracyCircle = window.L.circle([validLat, validLng], {
          radius: Math.min(accuracy, 300),
          color,
          weight: 1,
          fillOpacity: 0.12,
        }).addTo(this.map);
      } else {
        this.accuracyCircle.setLatLng([validLat, validLng]);
        this.accuracyCircle.setRadius(Math.min(accuracy, 300));
        this.accuracyCircle.setStyle({ color });
      }
    }

    this.map.panTo([validLat, validLng], { animate: false });
  }

  renderIncidents(incidents, selectedId, onSelect) {
    const activeIncident =
      incidents.find((i) => i.incidentId === selectedId) || incidents[0] || null;
    const centerLat = activeIncident?.gps?.lat ?? DEFAULT_COORDS.lat;
    const centerLng = activeIncident?.gps?.lng ?? DEFAULT_COORDS.lng;

    if (!this.ensureInit(centerLat, centerLng, 14)) {
      if (this.fallbackEl) {
        this.fallbackEl.textContent = activeIncident
          ? `Peta offline — Kejadian ${activeIncident.incidentId}: ${centerLat.toFixed(6)}, ${centerLng.toFixed(6)}`
          : 'Peta offline — Belum ada kejadian darurat.';
      }
      return;
    }

    for (const m of this.incidentMarkers) {
      this.map.removeLayer(m);
    }
    this.incidentMarkers = [];

    for (const inc of incidents) {
      const lat = inc.gps?.lat ?? DEFAULT_COORDS.lat;
      const lng = inc.gps?.lng ?? DEFAULT_COORDS.lng;
      const isDone = inc.status === 'SELESAI';
      const isSelected = activeIncident && activeIncident.incidentId === inc.incidentId;

      const marker = window.L.circleMarker([lat, lng], {
        radius: isSelected ? 12 : 8,
        color: isSelected ? '#ffffff' : '#0f172a',
        weight: isSelected ? 3 : 2,
        fillColor: isDone ? '#10b981' : '#ef4444',
        fillOpacity: 0.95,
      }).addTo(this.map);

      marker.bindPopup(
        `<strong>${inc.incidentId}</strong><br>${inc.riderName} (${inc.vehiclePlate})<br>Status: ${inc.status}`
      );
      marker.on('click', () => {
        if (onSelect) onSelect(inc.incidentId);
      });
      this.incidentMarkers.push(marker);
    }

    if (activeIncident) {
      this.map.setView([centerLat, centerLng], 15, { animate: true });
    }
  }

  invalidate() {
    if (this.map) {
      window.setTimeout(() => this.map.invalidateSize(), 80);
    }
  }
}
