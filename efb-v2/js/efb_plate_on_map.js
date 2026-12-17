/* ==========================================================================
   efb-v2/js/efb_plate_on_map.js — "Plate on Map" Géoréférencé (QuasiForeFlight)
   Affiche la VRAIE fiche PDF SIA ou MIAC 2 directement en surcouche sur la
   carte Leaflet SOUS l'icône GNSS du Fennec (avec opacité réglable 25%–100%).
   - Rendu PDF 100 % hors-ligne via PDF.js local (efb-v2/lib/pdf.min.js)
   - Assistant de calage rapide en 2 points (5 secondes) avec ratio sphérique
     exact cos(lat) + recadrage automatique de la Vue en Plan SIA
   - Sauvegarde locale (localStorage) + partageable via Base Commune Escadrille
   ========================================================================== */

(function (global) {
  'use strict';

  const GEOREF_LS_KEY = 'qff_plate_georefs_v1';

  let georefs = loadGeorefs(); // { [plateId]: { bounds, crop, page, p1, p2, updatedAt } }
  let activeOverlay = null;    // { plateId, title, icao, opacity, imgUrl, bounds, page, crop, sourceRef }
  let leafletOverlay = null;
  let leafletLayerGroup = null;
  let leafletMap = null;

  function loadGeorefs() {
    try {
      const raw = localStorage.getItem(GEOREF_LS_KEY);
      if (raw) return JSON.parse(raw) || {};
    } catch (e) { /* ignore */ }
    return {};
  }

  function saveGeorefs() {
    try { localStorage.setItem(GEOREF_LS_KEY, JSON.stringify(georefs)); } catch (e) { /* ignore */ }
  }

  function esc(s) {
    if (s == null) return '';
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function configurePdfJs() {
    if (global.pdfjsLib && !global.pdfjsLib._qffWorkerSet) {
      if (location.protocol !== 'file:') {
        global.pdfjsLib.GlobalWorkerOptions.workerSrc = './lib/pdf.worker.min.js';
      }
      global.pdfjsLib._qffWorkerSet = true;
    }
    return global.pdfjsLib || null;
  }

  let fileWorkerReady = null;
  function ensureFileProtocolWorker() {
    if (location.protocol !== 'file:' || global.pdfjsWorker) return Promise.resolve();
    if (fileWorkerReady) return fileWorkerReady;
    fileWorkerReady = new Promise(resolve => {
      const s = document.createElement('script');
      s.src = './lib/pdf.worker.min.js';
      s.onload = () => resolve();
      s.onerror = () => resolve();
      document.head.appendChild(s);
    });
    return fileWorkerReady;
  }

  /**
   * Render a PDF (ArrayBuffer / Uint8Array) page onto an HTMLCanvasElement at crisp Retina scale.
   */
  async function renderPdfToCanvas(pdfBuffer, pageNum, canvas, scale = 1.8) {
    const lib = configurePdfJs();
    if (!lib) throw new Error('PDF.js non chargé');
    await ensureFileProtocolWorker();
    // Clone Uint8Array so PDF.js worker transfer doesn't detach caller's cached buffer!
    const bytes = new Uint8Array(pdfBuffer instanceof ArrayBuffer ? pdfBuffer.slice(0) : pdfBuffer);
    const doc = await lib.getDocument({ data: bytes }).promise;
    const pNum = Math.max(1, Math.min(doc.numPages, pageNum || 1));
    const page = await doc.getPage(pNum);
    const vp = page.getViewport({ scale });
    canvas.width = Math.round(vp.width);
    canvas.height = Math.round(vp.height);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    return { numPages: doc.numPages, width: canvas.width, height: canvas.height, aspect: vp.width / vp.height };
  }

  /**
   * Crop a rendered PDF page canvas (e.g. SIA Plan View upper box) and return a PNG Blob URL.
   */
  async function buildCroppedPlateImage(pdfBuffer, pageNum, crop) {
    const fullCanvas = document.createElement('canvas');
    await renderPdfToCanvas(pdfBuffer, pageNum || 1, fullCanvas, 2.0);
    const c = crop || { left: 0.04, right: 0.96, top: 0.10, bottom: 0.68 };
    const sx = Math.round(fullCanvas.width * c.left);
    const sy = Math.round(fullCanvas.height * c.top);
    const sw = Math.max(20, Math.round(fullCanvas.width * (c.right - c.left)));
    const sh = Math.max(20, Math.round(fullCanvas.height * (c.bottom - c.top)));

    const out = document.createElement('canvas');
    out.width = sw;
    out.height = sh;
    out.getContext('2d').drawImage(fullCanvas, sx, sy, sw, sh, 0, 0, sw, sh);
    return out.toDataURL('image/png');
  }

  /**
   * Compute exact geographic bounds [[south, west], [north, east]] from 2 calibrated reference points
   * on a North-up aeronautical chart using true spherical aspect ratio cos(midLat)!
   */
  function computeBoundsFromTwoPoints(p1, p2, aspectRatio, crop) {
    // p1, p2: { nx, ny, lat, lon } where nx, ny are normalized [0..1] on the FULL PDF page
    const dLat = p2.lat - p1.lat;
    const dLon = p2.lon - p1.lon;
    const midLatRad = ((p1.lat + p2.lat) / 2) * Math.PI / 180;
    const cosLat = Math.max(0.2, Math.cos(midLatRad));

    // Convert normalized PDF coords to isotropic units (1 unit = page height)
    const dxIso = (p2.nx - p1.nx) * aspectRatio;
    const dyIso = -(p2.ny - p1.ny); // PDF y goes down, Latitude goes up!
    const distPdfIso = Math.hypot(dxIso, dyIso);
    if (distPdfIso < 0.03) throw new Error('Les 2 points sont trop proches sur la fiche. Choisissez 2 repères plus espacés.');

    const distGeoDeg = Math.hypot(dLat, dLon * cosLat);
    if (distGeoDeg < 0.002) throw new Error('Les 2 points choisis ont les mêmes coordonnées GPS.');

    // Isotropic scale (degrees of latitude per 1.0 full-page height)
    const degLatPerH = distGeoDeg / distPdfIso;
    const degLonPerW = (degLatPerH / cosLat) * aspectRatio;

    // Anchor at midpoint of p1 and p2 for minimal residual error
    const midLat = (p1.lat + p2.lat) / 2;
    const midLon = (p1.lon + p2.lon) / 2;
    const midNx = (p1.nx + p2.nx) / 2;
    const midNy = (p1.ny + p2.ny) / 2;

    const c = crop || { left: 0.04, right: 0.96, top: 0.10, bottom: 0.68 };
    const north = midLat + (midNy - c.top) * degLatPerH;
    const south = midLat - (c.bottom - midNy) * degLatPerH;
    const west = midLon - (midNx - c.left) * degLonPerW;
    const east = midLon + (c.right - midNx) * degLonPerW;

    return [[south, west], [north, east]];
  }

  function attachToMap(map) {
    if (!map || !global.L) return;
    leafletMap = map;
    if (!leafletLayerGroup) {
      leafletLayerGroup = global.L.layerGroup().addTo(map);
    } else if (!map.hasLayer(leafletLayerGroup)) {
      leafletLayerGroup.addTo(map);
    }
    redrawOnMap(false);
  }

  function redrawOnMap(fitToPlate = false) {
    if (!leafletLayerGroup || !global.L) return;
    leafletLayerGroup.clearLayers();
    leafletOverlay = null;
    if (!activeOverlay || !activeOverlay.imgUrl || !activeOverlay.bounds) {
      syncMapHudPill();
      return;
    }
    leafletOverlay = global.L.imageOverlay(activeOverlay.imgUrl, activeOverlay.bounds, {
      opacity: activeOverlay.opacity != null ? activeOverlay.opacity : 0.82,
      interactive: false,
      zIndex: 180
    }).addTo(leafletLayerGroup);

    if (fitToPlate && leafletMap) {
      try { leafletMap.fitBounds(activeOverlay.bounds, { padding: [30, 30] }); } catch (e) { /* ignore */ }
    }
    syncMapHudPill();
  }

  function setOpacity(val) {
    if (!activeOverlay) return;
    activeOverlay.opacity = Math.max(0.2, Math.min(1, Number(val) || 0.8));
    if (leafletOverlay && leafletOverlay.setOpacity) {
      leafletOverlay.setOpacity(activeOverlay.opacity);
    }
  }

  function clearOverlay() {
    activeOverlay = null;
    if (leafletLayerGroup) leafletLayerGroup.clearLayers();
    leafletOverlay = null;
    syncMapHudPill();
  }

  function syncMapHudPill() {
    const mapOv = document.getElementById('map-fullscreen-overlay');
    if (!mapOv) return;
    let pill = document.getElementById('qff-pom-pill');
    if (!activeOverlay) {
      if (pill) pill.remove();
      return;
    }
    if (!pill) {
      pill = document.createElement('div');
      pill.id = 'qff-pom-pill';
      pill.className = 'qff-pom-pill';
      mapOv.appendChild(pill);
    }
    const pct = Math.round((activeOverlay.opacity != null ? activeOverlay.opacity : 0.82) * 100);
    pill.innerHTML = `
      <span class="qff-pom-title">📌 ${esc(activeOverlay.icao ? activeOverlay.icao + ' ' : '')}${esc(activeOverlay.title)}</span>
      <input type="range" min="25" max="100" step="5" value="${pct}" id="qff-pom-slider" title="Opacité de la fiche sur la carte">
      <button type="button" class="qff-an-btn" id="qff-pom-fit" title="Centrer sur la fiche">🎯</button>
      <button type="button" class="qff-an-btn" id="qff-pom-recal" title="Recaler (2 points)">✏</button>
      <button type="button" class="qff-an-btn" id="qff-pom-close" style="color:#ff453a;" title="Retirer de la carte">✕</button>
    `;
    const sl = document.getElementById('qff-pom-slider');
    if (sl) sl.oninput = () => setOpacity(Number(sl.value) / 100);
    const bFit = document.getElementById('qff-pom-fit');
    if (bFit) bFit.onclick = () => { if (leafletMap && activeOverlay) leafletMap.fitBounds(activeOverlay.bounds, { padding: [30, 30] }); };
    const bRec = document.getElementById('qff-pom-recal');
    if (bRec) bRec.onclick = () => {
      if (activeOverlay && activeOverlay.recalCb) activeOverlay.recalCb();
    };
    const bCl = document.getElementById('qff-pom-close');
    if (bCl) bCl.onclick = () => clearOverlay();
  }

  function getEffectiveGeo(plateOrId) {
    const pid = typeof plateOrId === 'string' ? plateOrId : (plateOrId && plateOrId.id);
    if (pid && georefs && georefs[pid] && georefs[pid].bounds) {
      return Object.assign({ source: 'manual' }, georefs[pid]);
    }
    const autoG = (plateOrId && typeof plateOrId === 'object') ? (plateOrId.geo || plateOrId.g) : null;
    if (autoG && Array.isArray(autoG.b) && autoG.b.length === 2 && Array.isArray(autoG.c) && autoG.c.length === 4) {
      return {
        bounds: autoG.b,
        crop: { left: autoG.c[0], top: autoG.c[1], right: autoG.c[2], bottom: autoG.c[3] },
        page: 1,
        source: 'auto'
      };
    }
    return null;
  }

  /**
   * Apply a calibrated (manual OR automatic SIA AIRAC!) plate onto the moving map immediately!
   */
  async function showCalibratedPlate(plateMeta, pdfBuffer, recalCb) {
    const geo = getEffectiveGeo(plateMeta);
    if (!geo || !geo.bounds) return false;
    const imgUrl = await buildCroppedPlateImage(pdfBuffer, geo.page || 1, geo.crop);
    activeOverlay = {
      plateId: plateMeta.id,
      icao: plateMeta.icao || '',
      title: plateMeta.name || 'Fiche',
      opacity: 0.82,
      imgUrl,
      bounds: geo.bounds,
      page: geo.page || 1,
      crop: geo.crop,
      source: geo.source || 'auto',
      recalCb
    };
    redrawOnMap(true);
    return true;
  }

  /**
   * 5-Second ForeFlight-Style 2-Point Calibration Modal for ANY SIA or MIAC 2 PDF!
   */
  async function openCalibrationModal(plateMeta, pdfBuffer, ptsIndex, suggestedCodes, onApplied) {
    let overlay = document.getElementById('qff-georef-modal');
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'qff-georef-modal';
      overlay.className = 'plate-overlay';
      overlay.style.zIndex = '1120';
      document.body.appendChild(overlay);
    }

    const existing = georefs[plateMeta.id] || null;
    const st = {
      step: 1, // 1 = tap P1, 2 = tap P2
      page: (existing && existing.page) || 1,
      cropPlan: existing ? !!(existing.crop && existing.crop.bottom < 0.85) : true,
      p1: existing && existing.p1 ? Object.assign({}, existing.p1) : { code: plateMeta.icao || '', nx: null, ny: null },
      p2: existing && existing.p2 ? Object.assign({}, existing.p2) : { code: (suggestedCodes && suggestedCodes[1]) || '', nx: null, ny: null },
      aspect: 0.707
    };

    const sugList = Array.from(new Set([plateMeta.icao, ...(suggestedCodes || [])].filter(Boolean)));

    overlay.innerHTML = `
      <div class="plate-box" style="max-width:860px;height:92vh;background:#131c2b;color:#f1f5f9;">
        <div class="plate-hdr" style="background:#0b111b;border-color:rgba(255,255,255,.12);">
          <div>
            <div class="plate-title-row">
              <span class="plate-badge" style="background:#0a84ff;">📌 PLATE ON MAP</span>
              <strong>Calage 2 points — ${esc(plateMeta.icao ? plateMeta.icao + ' ' : '')}${esc(plateMeta.name)}</strong>
            </div>
            <div class="plate-sub" style="color:#94a3b8;">
              Touchez 2 repères connus sur la fiche (ex. terrain + balise/IAF) pour la superposer à l'échelle sur la carte sous le Fennec !
            </div>
          </div>
          <button type="button" class="btn btn-sm btn-danger" id="qff-geo-close">✕ Fermer</button>
        </div>

        <div style="padding:8px 12px;background:#1a2639;border-bottom:1px solid rgba(255,255,255,.1);display:flex;gap:8px;flex-wrap:wrap;align-items:center;justify-content:space-between;">
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
            <button type="button" class="qff-mb-btn active" id="qff-geo-step1">① Point 1</button>
            <input type="text" id="qff-geo-c1" class="cell-input mono upper" style="width:92px;min-height:32px;background:#0b111b;color:#fff;" placeholder="ex: ${esc(plateMeta.icao || 'LFLY')}" value="${esc(st.p1.code)}" list="qff-geo-datalist">
            <button type="button" class="qff-mb-btn" id="qff-geo-step2">② Point 2</button>
            <input type="text" id="qff-geo-c2" class="cell-input mono upper" style="width:92px;min-height:32px;background:#0b111b;color:#fff;" placeholder="ex: ARBON" value="${esc(st.p2.code)}" list="qff-geo-datalist">
            <datalist id="qff-geo-datalist">
              ${sugList.map(c => `<option value="${esc(c)}">`).join('')}
            </datalist>
          </div>
          <div style="display:flex;gap:8px;align-items:center;">
            <label style="font-size:11.5px;display:flex;align-items:center;gap:4px;cursor:pointer;">
              <input type="checkbox" id="qff-geo-crop" ${st.cropPlan ? 'checked' : ''}> ✂ Vue en plan SIA
            </label>
            <button type="button" class="btn btn-sm btn-success" id="qff-geo-apply" style="min-height:34px;">📌 Poser sur la carte</button>
          </div>
        </div>

        <div id="qff-geo-hint" style="padding:5px 12px;background:#0a84ff;color:#fff;font-size:12px;font-weight:700;">
          Étape 1/2 : Touchez l'emplacement exact du Point 1 sur la fiche ci-dessous
        </div>

        <div style="flex:1;overflow:auto;padding:10px;display:flex;justify-content:center;align-items:flex-start;background:#0b111b;">
          <div id="qff-geo-canvas-wrap" style="position:relative;display:inline-block;cursor:crosshair;max-width:100%;">
            <canvas id="qff-geo-canvas" style="display:block;max-width:100%;height:auto;border-radius:6px;box-shadow:0 6px 24px rgba(0,0,0,.5);"></canvas>
            <div id="qff-geo-pin1" class="qff-geo-pin p1 hidden">+1</div>
            <div id="qff-geo-pin2" class="qff-geo-pin p2 hidden">+2</div>
          </div>
        </div>
      </div>
    `;
    overlay.classList.remove('hidden');

    const canvas = document.getElementById('qff-geo-canvas');
    const info = await renderPdfToCanvas(pdfBuffer, st.page, canvas, 1.5);
    st.aspect = info.aspect;

    const pin1 = document.getElementById('qff-geo-pin1');
    const pin2 = document.getElementById('qff-geo-pin2');
    const hint = document.getElementById('qff-geo-hint');
    const b1 = document.getElementById('qff-geo-step1');
    const b2 = document.getElementById('qff-geo-step2');

    function syncPins() {
      b1.classList.toggle('active', st.step === 1);
      b2.classList.toggle('active', st.step === 2);
      if (st.p1.nx != null) {
        pin1.classList.remove('hidden');
        pin1.style.left = (st.p1.nx * 100).toFixed(2) + '%';
        pin1.style.top = (st.p1.ny * 100).toFixed(2) + '%';
      }
      if (st.p2.nx != null) {
        pin2.classList.remove('hidden');
        pin2.style.left = (st.p2.nx * 100).toFixed(2) + '%';
        pin2.style.top = (st.p2.ny * 100).toFixed(2) + '%';
      }
      if (st.p1.nx == null) hint.textContent = 'Étape 1/2 : Touchez le Point 1 sur la fiche et vérifiez son code OACI/point';
      else if (st.p2.nx == null) hint.textContent = 'Étape 2/2 : Maintenant touchez le Point 2 (le plus éloigné possible) et saisissez son code';
      else hint.textContent = '✓ 2 points placés ! Vérifiez les codes et touchez « 📌 Poser sur la carte ».';
    }
    syncPins();

    b1.onclick = () => { st.step = 1; syncPins(); };
    b2.onclick = () => { st.step = 2; syncPins(); };
    document.getElementById('qff-geo-close').onclick = () => { overlay.classList.add('hidden'); overlay.innerHTML = ''; };

    canvas.onclick = e => {
      const rect = canvas.getBoundingClientRect();
      const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
      if (st.step === 1) {
        st.p1.nx = nx; st.p1.ny = ny;
        st.step = 2;
      } else {
        st.p2.nx = nx; st.p2.ny = ny;
      }
      syncPins();
    };

    document.getElementById('qff-geo-apply').onclick = async () => {
      const c1 = document.getElementById('qff-geo-c1').value.trim().toUpperCase();
      const c2 = document.getElementById('qff-geo-c2').value.trim().toUpperCase();
      st.cropPlan = document.getElementById('qff-geo-crop').checked;
      if (st.p1.nx == null || st.p2.nx == null) {
        alert('Touchez d’abord 2 points distincts sur la fiche PDF.');
        return;
      }
      const ll1 = global.ProcEngine ? global.ProcEngine.resolveWp(c1, plateMeta.icao, ptsIndex) : null;
      const ll2 = global.ProcEngine ? global.ProcEngine.resolveWp(c2, plateMeta.icao, ptsIndex) : null;
      if (!ll1) { alert(`Point 1 "${c1}" introuvable dans la base AIRAC/Locale.`); return; }
      if (!ll2) { alert(`Point 2 "${c2}" introuvable dans la base AIRAC/Locale.`); return; }

      try {
        const crop = st.cropPlan
          ? { left: 0.03, right: 0.97, top: 0.09, bottom: 0.68 }
          : { left: 0.0, right: 1.0, top: 0.0, bottom: 1.0 };
        const bounds = computeBoundsFromTwoPoints(
          { nx: st.p1.nx, ny: st.p1.ny, lat: ll1[0], lon: ll1[1] },
          { nx: st.p2.nx, ny: st.p2.ny, lat: ll2[0], lon: ll2[1] },
          st.aspect,
          crop
        );
        georefs[plateMeta.id] = {
          bounds,
          crop,
          page: st.page,
          p1: { code: c1, nx: st.p1.nx, ny: st.p1.ny },
          p2: { code: c2, nx: st.p2.nx, ny: st.p2.ny },
          updatedAt: new Date().toISOString().slice(0, 10)
        };
        saveGeorefs();

        await showCalibratedPlate(plateMeta, pdfBuffer, () =>
          openCalibrationModal(plateMeta, pdfBuffer, ptsIndex, suggestedCodes, onApplied)
        );
        overlay.classList.add('hidden');
        overlay.innerHTML = '';
        if (typeof onApplied === 'function') onApplied();
      } catch (err) {
        alert(err.message || err);
      }
    };
  }

  function hasGeoRef(plateOrId) { return !!getEffectiveGeo(plateOrId); }
  function getGeoRefs() { return georefs; }
  function getActiveOverlay() { return activeOverlay; }

  global.EfbPlateOnMap = {
    configurePdfJs,
    renderPdfToCanvas,
    attachToMap,
    redrawOnMap,
    setOpacity,
    clearOverlay,
    showCalibratedPlate,
    openCalibrationModal,
    hasGeoRef,
    getEffectiveGeo,
    getGeoRefs,
    getActiveOverlay
  };
})(window);
