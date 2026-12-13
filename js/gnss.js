/* ==========================================================================
   gnss.js — Suivi de Navigation GNSS Complet (EFB iPad mini / Hors-ligne)
   - Acquisition puce GNSS iPad (navigator.geolocation.watchPosition, 1 Hz)
   - Mode Simulation sol (suivi le long de la route active pour test/briefing)
   - Symbole hélicoptère orienté + halo précision + vecteur vitesse 2'/5'
   - Bandeau télémétrie cockpit : Vs (kt), Rm (° WMM2025), Alt GPS (ft),
     Prochain WPT, BRG, Dist, ETE, XTK (écart de route G/D), Direct-To
   - Trace parcourue (fil d'Ariane) + distance cumulée + export GPX
   - Wake Lock écran (empêche la mise en veille en vol)
   ========================================================================== */

(function (global) {
  'use strict';

  const EARTH_NM = 3440.065;
  const RAD = Math.PI / 180;
  const DEG = 180 / Math.PI;

  function toRad(d) { return d * RAD; }
  function toDeg(r) { return r * DEG; }
  function norm360(d) { return ((d % 360) + 360) % 360; }

  function haversineNm(lat1, lon1, lat2, lon2) {
    const p1 = toRad(lat1), p2 = toRad(lat2);
    const dp = toRad(lat2 - lat1), dl = toRad(lon2 - lon1);
    const a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
    return 2 * EARTH_NM * Math.asin(Math.min(1, Math.sqrt(a)));
  }

  function initialBearingTrue(lat1, lon1, lat2, lon2) {
    const p1 = toRad(lat1), p2 = toRad(lat2), dl = toRad(lon2 - lon1);
    const y = Math.sin(dl) * Math.cos(p2);
    const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
    return norm360(toDeg(Math.atan2(y, x)));
  }

  function destPoint(lat, lon, bearingTrueDeg, distNm) {
    const dR = distNm / EARTH_NM;
    const brg = toRad(bearingTrueDeg);
    const p1 = toRad(lat), l1 = toRad(lon);
    const p2 = Math.asin(Math.sin(p1) * Math.cos(dR) + Math.cos(p1) * Math.sin(dR) * Math.cos(brg));
    const l2 = l1 + Math.atan2(
      Math.sin(brg) * Math.sin(dR) * Math.cos(p1),
      Math.cos(dR) - Math.sin(p1) * Math.sin(p2)
    );
    return [toDeg(p2), toDeg(l2)];
  }

  /**
   * Spherical cross-track error in Nm (positive = right of leg, negative = left of leg).
   */
  function crossTrackNm(lat, lon, lat1, lon1, lat2, lon2) {
    const d13 = haversineNm(lat1, lon1, lat, lon) / EARTH_NM;
    const t13 = toRad(initialBearingTrue(lat1, lon1, lat, lon));
    const t12 = toRad(initialBearingTrue(lat1, lon1, lat2, lon2));
    return Math.asin(Math.max(-1, Math.min(1, Math.sin(d13) * Math.sin(t13 - t12)))) * EARTH_NM;
  }

  function declinationAt(lat, lon) {
    if (global.WMM2025 && typeof global.WMM2025.declination === 'function') {
      return global.WMM2025.declination(lat, lon);
    }
    return 1.5;
  }

  function fmtEte(distNm, speedKt) {
    if (!Number.isFinite(distNm) || !Number.isFinite(speedKt) || speedKt < 10) return '—';
    const totalSec = Math.round((distNm / speedKt) * 3600);
    if (totalSec > 36000) return '>10h';
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    if (h > 0) return `${h}h${String(m).padStart(2, '0')}`;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  // ---- Persistent GNSS State (survives map close/reopen!) ----
  const state = {
    active: false,
    simActive: false,
    status: 'off', // 'off' | 'acquiring' | 'locked' | 'sim' | 'error'
    errorMsg: '',
    follow: true,
    showTrace: true,
    watchId: null,
    simTimer: null,
    simProgress: 0,
    wakeLock: null,
    fix: null, // { lat, lon, altFt, speedKt, trackTrue, trackMag, accuracyM, ts }
    trace: [], // [{ lat, lon, altFt, speedKt, ts }]
    traceDistNm: 0,
    waypoints: [], // [{ code, lat, lon, stage, isDgmt }]
    activeWpIdx: 1,
    directTo: null // { code, lat, lon, fromLat, fromLon } | null
  };

  let mapRef = null;
  let gnssLayer = null;
  let heliMarker = null;
  let accCircle = null;
  let vector2Line = null;
  let vector5Line = null;
  let activeLegLine = null;
  let traceLine = null;
  let directTargetMarker = null;
  let directBadgeMarker = null;
  let onUpdateCb = null;

  function buildHeliIcon(headingDeg, isSim) {
    const rot = Number.isFinite(headingDeg) ? Math.round(headingDeg) : 0;
    const fill = isSim ? '#f59e0b' : '#22c55e';
    const stroke = '#0f172a';
    return L.divIcon({
      className: 'gnss-heli-icon',
      iconSize: [40, 40],
      iconAnchor: [20, 20],
      html: `
        <svg viewBox="0 0 40 40" width="40" height="40" style="transform:rotate(${rot}deg);filter:drop-shadow(0 2px 3px rgba(0,0,0,0.55));">
          <!-- Rotor blades subtle disc -->
          <circle cx="20" cy="17" r="13" fill="rgba(255,255,255,0.18)" stroke="${fill}" stroke-width="1.2" stroke-dasharray="3 3"/>
          <!-- Tail boom + stabilizer -->
          <rect x="18.6" y="21" width="2.8" height="14" rx="1.2" fill="${fill}" stroke="${stroke}" stroke-width="1"/>
          <rect x="14.5" y="31.5" width="11" height="2.4" rx="1" fill="${fill}" stroke="${stroke}" stroke-width="0.9"/>
          <!-- Fuselage nose pointing UP (North = 0 deg) -->
          <path d="M20 5 C24 5 25.5 11 25 18 C24.6 22 22.5 24 20 24 C17.5 24 15.4 22 15 18 C14.5 11 16 5 20 5 Z" fill="${fill}" stroke="${stroke}" stroke-width="1.4"/>
          <!-- Cockpit windshield -->
          <path d="M17.2 10.5 Q20 7.2 22.8 10.5 L22 14 Q20 12.6 18 14 Z" fill="#0f172a"/>
          <!-- Rotor hub -->
          <circle cx="20" cy="17" r="2.2" fill="#ffffff" stroke="${stroke}" stroke-width="1"/>
        </svg>
      `
    });
  }

  async function acquireWakeLock() {
    try {
      if ('wakeLock' in navigator && !state.wakeLock) {
        state.wakeLock = await navigator.wakeLock.request('screen');
        state.wakeLock.addEventListener('release', () => { state.wakeLock = null; });
      }
    } catch (e) { /* optional on older iOS */ }
  }

  function releaseWakeLock() {
    if (state.wakeLock) {
      try { state.wakeLock.release(); } catch (e) { /* ignore */ }
      state.wakeLock = null;
    }
  }

  function extractWaypoints(navComputed, focusStage) {
    const out = [];
    const addStage = (st, stNum) => {
      if (!st) return;
      if (st.main && st.main.points) {
        st.main.points.forEach(p => {
          if (p.found && p.info && Number.isFinite(p.info.lat) && Number.isFinite(p.info.lon)) {
            out.push({ code: p.code, lat: p.info.lat, lon: p.info.lon, stage: stNum, isDgmt: false });
          }
        });
      }
      if (st.dgmt && st.dgmt.points) {
        st.dgmt.points.forEach((p, idx) => {
          if (idx === 0) return; // skip duplicate arr
          if (p.found && p.info && Number.isFinite(p.info.lat) && Number.isFinite(p.info.lon)) {
            out.push({ code: p.code, lat: p.info.lat, lon: p.info.lon, stage: stNum, isDgmt: true });
          }
        });
      }
    };
    if (focusStage === 2) {
      addStage(navComputed && navComputed.etape2, 2);
      addStage(navComputed && navComputed.etape1, 1);
    } else {
      addStage(navComputed && navComputed.etape1, 1);
      addStage(navComputed && navComputed.etape2, 2);
    }
    return out;
  }

  function setRouteContext(navComputed, focusStage = 1) {
    const prevCode = state.waypoints[state.activeWpIdx] && state.waypoints[state.activeWpIdx].code;
    state.waypoints = extractWaypoints(navComputed, focusStage);
    if (prevCode) {
      const idx = state.waypoints.findIndex(w => w.code === prevCode);
      if (idx >= 0) state.activeWpIdx = idx;
    }
    if (state.activeWpIdx >= state.waypoints.length) {
      state.activeWpIdx = Math.min(1, Math.max(0, state.waypoints.length - 1));
    }
  }

  function attachMap(map, cb) {
    mapRef = map;
    onUpdateCb = cb || null;
    if (gnssLayer) {
      try { map.removeLayer(gnssLayer); } catch (e) { /* ignore */ }
    }
    gnssLayer = L.layerGroup().addTo(map);
    heliMarker = null;
    accCircle = null;
    vector2Line = null;
    vector5Line = null;
    activeLegLine = null;
    traceLine = null;
    directTargetMarker = null;
    directBadgeMarker = null;

    // Release auto-follow when user drags the map manually
    map.on('dragstart', () => {
      if (state.follow) {
        state.follow = false;
        notifyUi();
      }
    });

    redrawOverlay();
    notifyUi();
  }

  function detachMap() {
    mapRef = null;
    gnssLayer = null;
    heliMarker = null;
    accCircle = null;
    vector2Line = null;
    vector5Line = null;
    activeLegLine = null;
    traceLine = null;
    directTargetMarker = null;
    directBadgeMarker = null;
    onUpdateCb = null;
  }

  function computeNavTelemetry() {
    if (!state.fix) return null;
    const f = state.fix;
    const dec = declinationAt(f.lat, f.lon);
    const target = state.directTo
      ? { code: state.directTo.code, lat: state.directTo.lat, lon: state.directTo.lon, isDirect: true }
      : (state.waypoints[state.activeWpIdx] || null);

    if (!target) {
      return { fix: f, target: null, brgMag: null, distNm: null, ete: '—', xtkNm: null, xtkSide: '' };
    }

    const distNm = haversineNm(f.lat, f.lon, target.lat, target.lon);
    const brgTrue = initialBearingTrue(f.lat, f.lon, target.lat, target.lon);
    const brgMag = Math.round(norm360(brgTrue - dec)) || 360;
    const ete = fmtEte(distNm, f.speedKt);

    // Reference leg start for XTK
    let fromLat = null, fromLon = null;
    if (state.directTo) {
      fromLat = state.directTo.fromLat;
      fromLon = state.directTo.fromLon;
    } else if (state.activeWpIdx > 0 && state.waypoints[state.activeWpIdx - 1]) {
      fromLat = state.waypoints[state.activeWpIdx - 1].lat;
      fromLon = state.waypoints[state.activeWpIdx - 1].lon;
    }

    let xtkNm = null;
    let xtkSide = '';
    if (fromLat != null && fromLon != null && haversineNm(fromLat, fromLon, target.lat, target.lon) > 0.2) {
      xtkNm = crossTrackNm(f.lat, f.lon, fromLat, fromLon, target.lat, target.lon);
      if (Math.abs(xtkNm) < 0.05) xtkSide = 'AXE';
      else xtkSide = xtkNm > 0 ? 'D' : 'G';
    }

    return { fix: f, target, brgMag, distNm, ete, xtkNm, xtkSide };
  }

  function processPosition(lat, lon, altM, speedMps, headingTrue, accuracyM, isSim) {
    const prevFix = state.fix;
    const dec = declinationAt(lat, lon);
    let trackTrue = (headingTrue != null && Number.isFinite(headingTrue) && headingTrue >= 0)
      ? headingTrue
      : null;

    if (trackTrue == null && prevFix) {
      const movedNm = haversineNm(prevFix.lat, prevFix.lon, lat, lon);
      if (movedNm > 0.008) {
        trackTrue = initialBearingTrue(prevFix.lat, prevFix.lon, lat, lon);
      } else {
        trackTrue = prevFix.trackTrue;
      }
    }

    const speedKt = (speedMps != null && Number.isFinite(speedMps) && speedMps >= 0)
      ? Math.round(speedMps * 1.94384)
      : (prevFix && prevFix.ts ? Math.round((haversineNm(prevFix.lat, prevFix.lon, lat, lon) / Math.max(0.0002, (Date.now() - prevFix.ts) / 3600000))) : 0);

    const altFt = (altM != null && Number.isFinite(altM)) ? Math.round(altM * 3.28084) : null;
    const trackMag = trackTrue != null ? (Math.round(norm360(trackTrue - dec)) || 360) : null;

    state.fix = {
      lat, lon, altFt, speedKt: Math.min(350, Math.max(0, speedKt || 0)),
      trackTrue, trackMag,
      accuracyM: (accuracyM != null && Number.isFinite(accuracyM)) ? Math.round(accuracyM) : null,
      ts: Date.now()
    };
    state.status = isSim ? 'sim' : 'locked';
    state.errorMsg = '';

    // Append to flight breadcrumb trace if moved >= 25m (0.014 Nm) or first point
    const lastTr = state.trace[state.trace.length - 1];
    if (!lastTr) {
      state.trace.push({ lat, lon, altFt, speedKt: state.fix.speedKt, ts: state.fix.ts });
    } else {
      const stepNm = haversineNm(lastTr.lat, lastTr.lon, lat, lon);
      if (stepNm >= 0.014 && stepNm < 50) {
        state.trace.push({ lat, lon, altFt, speedKt: state.fix.speedKt, ts: state.fix.ts });
        state.traceDistNm += stepNm;
        if (state.trace.length > 6000) state.trace.shift();
      }
    }

    // Auto-sequence to next route waypoint when within 0.45 Nm (non-Direct-To)
    if (!state.directTo && state.waypoints.length > 1) {
      const curWp = state.waypoints[state.activeWpIdx];
      if (curWp && state.activeWpIdx < state.waypoints.length - 1) {
        const dWp = haversineNm(lat, lon, curWp.lat, curWp.lon);
        if (dWp < 0.45) {
          state.activeWpIdx++;
        }
      }
    }

    redrawOverlay();
    if (state.follow && mapRef && mapRef._loaded) {
      mapRef.panTo([lat, lon], { animate: true, duration: 0.45 });
    }
    notifyUi();
  }

  function redrawOverlay() {
    if (!gnssLayer || !mapRef) return;

    // 1. Flight Trace (breadcrumb)
    if (state.showTrace && state.trace.length >= 2) {
      const pts = state.trace.map(p => [p.lat, p.lon]);
      if (!traceLine) {
        traceLine = L.polyline(pts, {
          color: '#f97316', weight: 3.5, opacity: 0.92, interactive: false
        }).addTo(gnssLayer);
      } else {
        traceLine.setLatLngs(pts);
      }
    } else if (traceLine) {
      gnssLayer.removeLayer(traceLine);
      traceLine = null;
    }

    if (state.directTo) {
      const dto = state.directTo;
      const tIcon = L.divIcon({
        className: 'gnss-dto-target',
        iconSize: [22, 22],
        iconAnchor: [11, 11],
        html: `<svg viewBox="0 0 22 22" width="22" height="22">
          <circle cx="11" cy="11" r="8.5" fill="rgba(244,63,94,0.22)" stroke="#e11d48" stroke-width="2.2"/>
          <polygon points="11,4 16,11 11,18 6,11" fill="#e11d48" stroke="#ffffff" stroke-width="1.3"/>
        </svg>`
      });
      if (!directTargetMarker) {
        directTargetMarker = L.marker([dto.lat, dto.lon], { icon: tIcon, zIndexOffset: 920 }).addTo(gnssLayer);
        directTargetMarker.bindTooltip(`D→ ${dto.code}`, {
          permanent: true, direction: 'top', offset: [0, -10], className: 'gnss-dto-tip'
        });
      } else {
        directTargetMarker.setLatLng([dto.lat, dto.lon]).setIcon(tIcon);
        directTargetMarker.setTooltipContent(`D→ ${dto.code}`);
      }
    } else {
      if (directTargetMarker) { gnssLayer.removeLayer(directTargetMarker); directTargetMarker = null; }
      if (directBadgeMarker) { gnssLayer.removeLayer(directBadgeMarker); directBadgeMarker = null; }
    }

    if (!state.fix) return;
    const f = state.fix;

    // 2. Accuracy Halo
    if (f.accuracyM && f.accuracyM > 5) {
      if (!accCircle) {
        accCircle = L.circle([f.lat, f.lon], {
          radius: Math.min(2500, f.accuracyM),
          color: '#38bdf8', weight: 1, fillColor: '#38bdf8', fillOpacity: 0.14, interactive: false
        }).addTo(gnssLayer);
      } else {
        accCircle.setLatLng([f.lat, f.lon]).setRadius(Math.min(2500, f.accuracyM));
      }
    }

    // 3. Active Leg / Direct-To dashed vector to target WPT
    const tel = computeNavTelemetry();
    if (tel && tel.target) {
      const legCoords = [[f.lat, f.lon], [tel.target.lat, tel.target.lon]];
      const isDto = !!tel.target.isDirect;
      if (!activeLegLine) {
        activeLegLine = L.polyline(legCoords, {
          color: isDto ? '#e11d48' : '#10b981',
          weight: isDto ? 3.5 : 2.5,
          opacity: 0.94,
          dashArray: isDto ? '9 6' : '6 6',
          interactive: false
        }).addTo(gnssLayer);
      } else {
        activeLegLine.setLatLngs(legCoords);
        activeLegLine.setStyle({
          color: isDto ? '#e11d48' : '#10b981',
          weight: isDto ? 3.5 : 2.5,
          dashArray: isDto ? '9 6' : '6 6'
        });
      }

      if (isDto && tel.brgMag != null && tel.distNm != null) {
        const midLat = (f.lat + tel.target.lat) / 2;
        const midLon = (f.lon + tel.target.lon) / 2;
        const badgeTxt = `D→ ${tel.target.code} · ${String(tel.brgMag).padStart(3, '0')}° · ${tel.distNm.toFixed(1)} Nm${tel.ete !== '—' ? ' · ' + tel.ete : ''}`;
        const bIcon = L.divIcon({
          className: 'gnss-dto-badge',
          html: `<span>${badgeTxt}</span>`,
          iconSize: null
        });
        if (!directBadgeMarker) {
          directBadgeMarker = L.marker([midLat, midLon], { icon: bIcon, interactive: false, zIndexOffset: 910 }).addTo(gnssLayer);
        } else {
          directBadgeMarker.setLatLng([midLat, midLon]).setIcon(bIcon);
        }
      } else if (directBadgeMarker) {
        gnssLayer.removeLayer(directBadgeMarker);
        directBadgeMarker = null;
      }
    } else {
      if (activeLegLine) { gnssLayer.removeLayer(activeLegLine); activeLegLine = null; }
      if (directBadgeMarker) { gnssLayer.removeLayer(directBadgeMarker); directBadgeMarker = null; }
    }

    // 4. Speed Projection Leader Line (2 min solid + 5 min dashed ahead)
    if (f.trackTrue != null && f.speedKt >= 15) {
      const d2 = (f.speedKt * 2) / 60;
      const d5 = (f.speedKt * 5) / 60;
      const p2 = destPoint(f.lat, f.lon, f.trackTrue, d2);
      const p5 = destPoint(f.lat, f.lon, f.trackTrue, d5);
      if (!vector2Line) {
        vector2Line = L.polyline([[f.lat, f.lon], p2], {
          color: '#22c55e', weight: 2.8, opacity: 0.9, interactive: false
        }).addTo(gnssLayer);
      } else {
        vector2Line.setLatLngs([[f.lat, f.lon], p2]);
      }
      if (!vector5Line) {
        vector5Line = L.polyline([p2, p5], {
          color: '#22c55e', weight: 2, opacity: 0.65, dashArray: '4 5', interactive: false
        }).addTo(gnssLayer);
      } else {
        vector5Line.setLatLngs([p2, p5]);
      }
    } else {
      if (vector2Line) { gnssLayer.removeLayer(vector2Line); vector2Line = null; }
      if (vector5Line) { gnssLayer.removeLayer(vector5Line); vector5Line = null; }
    }

    // 5. Helicopter Marker
    const icon = buildHeliIcon(f.trackTrue, state.simActive);
    if (!heliMarker) {
      heliMarker = L.marker([f.lat, f.lon], { icon, zIndexOffset: 1000 }).addTo(gnssLayer);
    } else {
      heliMarker.setLatLng([f.lat, f.lon]).setIcon(icon);
    }
  }

  function startGnss() {
    stopSimulation();
    if (!('geolocation' in navigator)) {
      state.status = 'error';
      state.errorMsg = 'Géolocalisation non disponible sur ce navigateur.';
      notifyUi();
      return;
    }
    if (location.protocol !== 'https:' && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') {
      state.status = 'error';
      state.errorMsg = 'iPadOS requiert HTTPS (GitHub Pages) pour activer la puce GNSS.';
      notifyUi();
      return;
    }
    if (state.watchId != null) return;
    state.active = true;
    state.status = 'acquiring';
    state.errorMsg = '';
    state.follow = true;
    acquireWakeLock();
    notifyUi();

    state.watchId = navigator.geolocation.watchPosition(
      pos => {
        const c = pos.coords;
        processPosition(c.latitude, c.longitude, c.altitude, c.speed, c.heading, c.accuracy, false);
      },
      err => {
        state.status = 'error';
        if (err.code === 1) state.errorMsg = 'Accès GNSS refusé (Réglages iPad → Confidentialité → Safari).';
        else if (err.code === 2) state.errorMsg = 'Signal GNSS indisponible (placez l’iPad près d’une verrière).';
        else state.errorMsg = 'Délai d’acquisition GNSS dépassé, nouvelle tentative…';
        notifyUi();
      },
      { enableHighAccuracy: true, maximumAge: 1000, timeout: 15000 }
    );
  }

  function stopGnss() {
    if (state.watchId != null) {
      try { navigator.geolocation.clearWatch(state.watchId); } catch (e) { /* ignore */ }
      state.watchId = null;
    }
    stopSimulation();
    state.active = false;
    state.status = 'off';
    state.errorMsg = '';
    releaseWakeLock();
    if (gnssLayer) {
      gnssLayer.clearLayers();
      heliMarker = accCircle = vector2Line = vector5Line = activeLegLine = traceLine = directTargetMarker = directBadgeMarker = null;
    }
    notifyUi();
  }

  function startSimulation() {
    if (state.watchId != null) {
      navigator.geolocation.clearWatch(state.watchId);
      state.watchId = null;
    }
    if (state.waypoints.length < 2) {
      state.status = 'error';
      state.errorMsg = 'Chargez une route avec au moins 2 points pour la simulation.';
      notifyUi();
      return;
    }
    state.active = true;
    state.simActive = true;
    state.follow = true;
    state.activeWpIdx = 1;
    state.directTo = null;
    state.trace = [];
    state.traceDistNm = 0;

    // Build cumulative leg distances for smooth 115 kt flight simulation
    const legs = [];
    let cum = 0;
    for (let i = 0; i < state.waypoints.length - 1; i++) {
      const a = state.waypoints[i], b = state.waypoints[i + 1];
      if (b.isDgmt) break;
      const d = haversineNm(a.lat, a.lon, b.lat, b.lon);
      if (d > 0.1) {
        legs.push({ a, b, d, startNm: cum, brg: initialBearingTrue(a.lat, a.lon, b.lat, b.lon) });
        cum += d;
      }
    }
    if (!legs.length) return;
    state.simProgress = 0;
    const totalNm = cum;
    const simSpeedKt = 115;

    const tick = () => {
      if (!state.simActive) return;
      const curNm = state.simProgress % totalNm;
      const leg = legs.find(l => curNm >= l.startNm && curNm <= l.startNm + l.d) || legs[legs.length - 1];
      const frac = Math.max(0, Math.min(1, (curNm - leg.startNm) / leg.d));
      // Slight 0.15 Nm sinusoidal cross-track weave for realistic XTK demonstration
      const basePt = destPoint(leg.a.lat, leg.a.lon, leg.brg, frac * leg.d);
      const offsetNm = 0.18 * Math.sin(curNm * 0.5);
      const pt = destPoint(basePt[0], basePt[1], norm360(leg.brg + 90), offsetNm);
      const altM = (3500 / 3.28084);
      processPosition(pt[0], pt[1], altM, simSpeedKt / 1.94384, leg.brg, 8, true);
      // Advance ~0.35 Nm per second (~10x time compression so motion is clearly visible)
      state.simProgress += 0.35;
    };

    tick();
    state.simTimer = setInterval(tick, 1000);
    if (mapRef && state.fix) {
      mapRef.setView([state.fix.lat, state.fix.lon], Math.max(mapRef.getZoom(), 9));
    }
  }

  function stopSimulation() {
    if (state.simTimer) {
      clearInterval(state.simTimer);
      state.simTimer = null;
    }
    state.simActive = false;
  }

  function toggleFollow() {
    state.follow = !state.follow;
    if (state.follow && state.fix && mapRef && mapRef._loaded) {
      mapRef.setView([state.fix.lat, state.fix.lon], Math.max(mapRef.getZoom(), 9), { animate: true });
    }
    notifyUi();
  }

  function toggleTrace() {
    state.showTrace = !state.showTrace;
    redrawOverlay();
    notifyUi();
  }

  function clearTrace() {
    state.trace = [];
    state.traceDistNm = 0;
    redrawOverlay();
    notifyUi();
  }

  function stepWaypoint(delta) {
    if (!state.waypoints.length) return;
    state.directTo = null;
    state.activeWpIdx = Math.max(0, Math.min(state.waypoints.length - 1, state.activeWpIdx + delta));
    redrawOverlay();
    notifyUi();
  }

  function setDirectTo(code, lat, lon) {
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
    const fromLat = state.fix ? state.fix.lat : lat;
    const fromLon = state.fix ? state.fix.lon : lon;
    state.directTo = { code: String(code || 'WPT').toUpperCase(), lat, lon, fromLat, fromLon };
    if (!state.active) {
      startGnss();
    }
    redrawOverlay();
    if (mapRef && mapRef._loaded) {
      if (state.fix) {
        // Show both current position and target if target is currently off-screen
        if (!mapRef.getBounds().contains([lat, lon])) {
          state.follow = false;
          mapRef.fitBounds([[state.fix.lat, state.fix.lon], [lat, lon]], { padding: [55, 55], maxZoom: 10 });
        }
      } else {
        mapRef.setView([lat, lon], Math.max(mapRef.getZoom(), 9), { animate: true });
      }
    }
    notifyUi();
  }

  function bearingDistFrom(lat1, lon1, lat2, lon2) {
    const distNm = haversineNm(lat1, lon1, lat2, lon2);
    const brgTrue = initialBearingTrue(lat1, lon1, lat2, lon2);
    const dec = declinationAt(lat1, lon1);
    const brgMag = Math.round(norm360(brgTrue - dec)) || 360;
    return { brgMag, distNm };
  }

  function clearDirectTo() {
    state.directTo = null;
    redrawOverlay();
    notifyUi();
  }

  function exportTraceGPX() {
    if (state.trace.length < 2) return null;
    const lines = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<gpx version="1.1" creator="Log+Perfos FENNEC GNSS iPad" xmlns="http://www.topografix.com/GPX/1/1">',
      `  <trk><name>Trace FENNEC ${new Date().toISOString().slice(0, 16)}</name><trkseg>`
    ];
    state.trace.forEach(p => {
      const ele = p.altFt != null ? `<ele>${Math.round(p.altFt / 3.28084)}</ele>` : '';
      const time = `<time>${new Date(p.ts).toISOString()}</time>`;
      lines.push(`    <trkpt lat="${p.lat.toFixed(6)}" lon="${p.lon.toFixed(6)}">${ele}${time}</trkpt>`);
    });
    lines.push('  </trkseg></trk>', '</gpx>');
    return lines.join('\n');
  }

  function notifyUi() {
    if (typeof onUpdateCb === 'function') onUpdateCb(getSnapshot());
  }

  function getSnapshot() {
    return {
      active: state.active,
      simActive: state.simActive,
      status: state.status,
      errorMsg: state.errorMsg,
      follow: state.follow,
      showTrace: state.showTrace,
      traceCount: state.trace.length,
      traceDistNm: Math.round(state.traceDistNm * 10) / 10,
      waypoints: state.waypoints,
      activeWpIdx: state.activeWpIdx,
      directTo: state.directTo,
      telemetry: computeNavTelemetry()
    };
  }

  global.GnssEngine = {
    attachMap,
    detachMap,
    setRouteContext,
    startGnss,
    stopGnss,
    startSimulation,
    stopSimulation,
    toggleFollow,
    toggleTrace,
    clearTrace,
    stepWaypoint,
    setDirectTo,
    clearDirectTo,
    bearingDistFrom,
    exportTraceGPX,
    getSnapshot
  };
})(window);
