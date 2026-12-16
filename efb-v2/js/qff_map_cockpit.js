/* ==========================================================================
   efb-v2/js/qff_map_cockpit.js — Interface ForeFlight Mobile Maps ("QuasiForeFlight")
   Remplace la barre multi-boutons par une interface ForeFlight pure :
     • 1 seule barre translucide sombre 46 px : [🗂 Calques] [FPL] [⛰ Profil] | [🧭] [📡 GNSS] [🔍 D→]
     • Popover flottant "Calques" (Fonds de carte + Surcouches + MTO + Anneaux + Pré-charger)
     • Popover flottant "GNSS" (GPS iPad, Simu vol, Trace, Centrer, GPX)
     • Tiroir FPL flottant semi-transparent (bulles points colorées + SID/STAR/Percée)
     • Tiroir Profil Vertical Relief SRTM + ligne ALTI STAB. N-1
     • Bandeau Instruments sombre ForeFlight (GS, TRK, ALT, NEXT/ETE, TR0 ARR, STAB N-1)
     • Auto-montage Apple Pencil sur Fiches SIA & PDF MIAC 2
   ========================================================================== */

(function (global) {
  'use strict';

  let fullMapRef = null;
  let weatherLayer = null;
  let ringsLayer = null;

  if (global.L && typeof global.L.map === 'function' && !global.L._qffPatched) {
    const origMap = global.L.map;
    global.L.map = function (id, opts) {
      const m = origMap.apply(this, arguments);
      const mapId = typeof id === 'string' ? id : (id && id.id);
      if (mapId === 'map-fs-canvas') {
        fullMapRef = m;
        weatherLayer = global.L.layerGroup().addTo(m);
        ringsLayer = global.L.layerGroup().addTo(m);
        if (global.EfbPlateOnMap) global.EfbPlateOnMap.attachToMap(m);
      }
      return m;
    };
    global.L._qffPatched = true;
  }

  const qffUi = {
    openPopover: null,  // null | 'layers' | 'gnss'
    showFplBar: true,
    trackUp: false,
    showRings: true,
    showWeather: false,
    showProfile: false,
    cachedProfile: null,
    profileSig: ''
  };

  let lastCtx = null; // { navAll, stageNum, state, ptsIndex, liveBundle, unit, onJumpCarton, onSetStage }

  function esc(s) {
    if (s == null) return '';
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function clickLegacyMapCmd(cmd) {
    const ov = document.getElementById('map-fullscreen-overlay');
    if (!ov) return;
    const btn = ov.querySelector(`.map-fs-bar [data-map-cmd="${cmd}"]`);
    if (btn) btn.click();
  }

  function clickLegacyMapToggle(toggleKey) {
    const ov = document.getElementById('map-fullscreen-overlay');
    if (!ov) return;
    const btn = ov.querySelector(`.map-fs-bar [data-map-toggle="${toggleKey}"]`);
    if (btn) btn.click();
  }

  function applyTrackUpRotation(trackDeg) {
    const canvas = document.getElementById('map-fs-canvas');
    if (!canvas) return;
    if (!qffUi.trackUp || trackDeg == null || !Number.isFinite(trackDeg)) {
      canvas.style.transform = '';
      canvas.classList.remove('qff-trackup-active');
      return;
    }
    canvas.classList.add('qff-trackup-active');
    canvas.style.transform = `rotate(${(-trackDeg).toFixed(1)}deg)`;
  }

  function updateRangeRings(gnssSnap) {
    if (!ringsLayer || !global.L) return;
    ringsLayer.clearLayers();
    if (!qffUi.showRings || !gnssSnap || !gnssSnap.active || !gnssSnap.telemetry || !gnssSnap.telemetry.fix) return;

    const fix = gnssSnap.telemetry.fix;
    const spdKt = fix.speedKt >= 35 ? fix.speedKt : 110;
    const rings = fix.speedKt >= 35
      ? [
          { nm: (spdKt * 2) / 60, lbl: `2' (${((spdKt * 2) / 60).toFixed(1)} Nm)` },
          { nm: (spdKt * 5) / 60, lbl: `5' (${((spdKt * 5) / 60).toFixed(1)} Nm)` },
          { nm: (spdKt * 10) / 60, lbl: `10' (${((spdKt * 10) / 60).toFixed(1)} Nm)` }
        ]
      : [
          { nm: 5, lbl: '5 Nm' },
          { nm: 10, lbl: '10 Nm' },
          { nm: 20, lbl: '20 Nm' }
        ];

    rings.forEach((rg, idx) => {
      global.L.circle([fix.lat, fix.lon], {
        radius: rg.nm * 1852,
        color: idx === 0 ? '#38bdf8' : 'rgba(56,189,248,0.6)',
        weight: idx === 0 ? 1.6 : 1.1,
        dashArray: idx === 0 ? '4 4' : '6 6',
        fill: false,
        interactive: false
      }).addTo(ringsLayer);

      global.L.marker([fix.lat + rg.nm / 60, fix.lon], {
        interactive: false,
        icon: global.L.divIcon({
          className: 'qff-ring-lbl',
          html: `<span>${rg.lbl}</span>`,
          iconSize: [74, 14],
          iconAnchor: [37, 7]
        })
      }).addTo(ringsLayer);
    });
  }

  function updateWeatherDots() {
    if (!weatherLayer || !global.EfbWeather || !lastCtx) return;
    if (!qffUi.showWeather) {
      weatherLayer.clearLayers();
      return;
    }
    global.EfbWeather.drawWeatherLayer(weatherLayer, lastCtx.ptsIndex);
  }

  async function refreshProfileDrawer(forceOnline = false) {
    const slot = document.getElementById('qff-profile-drawer');
    if (!slot || !lastCtx || !global.EfbProfile) return;
    if (!qffUi.showProfile) {
      slot.classList.add('hidden');
      return;
    }
    slot.classList.remove('hidden');

    const stKey = lastCtx.stageNum === 1 ? 'etape1' : 'etape2';
    const navStage = lastCtx.navAll[stKey];
    const stState = lastCtx.state[stKey];
    const sampled = global.EfbProfile.sampleStageRoute(navStage, stState);

    if (!sampled) {
      slot.innerHTML = `<div style="padding:10px;text-align:center;color:#94a3b8;font-size:12px;">Aucune route chargée pour le profil vertical.</div>`;
      return;
    }

    if (forceOnline || !qffUi.cachedProfile || qffUi.profileSig !== sampled.sig) {
      slot.innerHTML = `<div style="padding:12px;text-align:center;color:#7dd3fc;font-size:12px;">⏳ Chargement du relief SRTM le long de la route…</div>`;
      const prof = await global.EfbProfile.getTerrainProfile(navStage, stState, forceOnline);
      qffUi.cachedProfile = prof;
      qffUi.profileSig = prof ? prof.sig : '';
    }

    const gnssSnap = global.GnssEngine ? global.GnssEngine.getSnapshot() : null;
    const fix = gnssSnap && gnssSnap.active && gnssSnap.telemetry ? gnssSnap.telemetry.fix : null;
    const liveStab = lastCtx.liveBundle && lastCtx.liveBundle.enrouteCol ? lastCtx.liveBundle.enrouteCol.altiStab : null;

    slot.innerHTML = `
      <div style="position:relative;">
        <button type="button" class="qff-prof-close" id="qff-prof-close-btn" title="Fermer le profil">✕</button>
        ${global.EfbProfile.renderProfileSvg(qffUi.cachedProfile, liveStab, fix)}
      </div>`;

    const cBtn = document.getElementById('qff-prof-close-btn');
    if (cBtn) {
      cBtn.onclick = () => {
        qffUi.showProfile = false;
        syncOverlayChrome();
      };
    }
  }

  function renderInstrumentStrip() {
    const strip = document.getElementById('qff-inst-strip');
    if (!strip || !lastCtx) return;

    const snap = global.GnssEngine ? global.GnssEngine.getSnapshot() : null;
    const tel = snap && snap.active ? snap.telemetry : null;
    const fix = tel ? tel.fix : null;

    const gsTxt = fix ? `${fix.speedKt} kt` : '—';
    const trkTxt = (fix && fix.trackMag != null) ? `${String(fix.trackMag).padStart(3, '0')}°` : '—';
    const altTxt = (fix && fix.altFt != null) ? `${fix.altFt}'` : '—';
    const nextTxt = tel && tel.target
      ? `${tel.target.code} · ${tel.distNm.toFixed(1)}Nm · ${tel.ete}`
      : (snap && snap.active ? 'Acquisition…' : 'GNSS OFF');

    const bnd = lastCtx.liveBundle;
    const unit = lastCtx.unit || '%';
    const arrFuelTxt = bnd
      ? (unit === 'L' ? `${bnd.arrFuelL} L` : `${global.EfbLive.lToPct(bnd.arrFuelL)}%`)
      : '—';
    const arrFuelOk = bnd ? (bnd.arrFuelL >= bnd.minArrL) : true;
    const stabVal = bnd && bnd.enrouteCol ? bnd.enrouteCol.altiStab : null;
    const stabTxt = typeof stabVal === 'number' ? `${stabVal}'` : (stabVal || '—');

    strip.innerHTML = `
      <div class="qff-inst-cell"><span>GS</span><strong>${esc(gsTxt)}</strong></div>
      <div class="qff-inst-cell"><span>TRK</span><strong>${esc(trkTxt)}</strong></div>
      <div class="qff-inst-cell"><span>ALT GPS</span><strong>${esc(altTxt)}</strong></div>
      <div class="qff-inst-cell"><span>${snap && snap.directTo ? 'D→ DIRECT' : 'PROCHAIN WPT'}</span><strong style="color:${snap && snap.directTo ? '#f472b6' : '#38bdf8'};">${esc(nextTxt)}</strong></div>
      <button type="button" class="qff-inst-cell qff-inst-btn" data-qff-jump="live" title="Ouvrir IFR Live">
        <span>TR0 ARR</span>
        <strong style="color:${arrFuelOk ? '#30d158' : '#ff453a'};">${esc(arrFuelTxt)}</strong>
      </button>
      <button type="button" class="qff-inst-cell qff-inst-btn" data-qff-jump="live" title="Ouvrir ALTI STAB. N-1 Live">
        <span>STAB N-1</span>
        <strong style="color:#ff9f0a;">${esc(stabTxt)}</strong>
      </button>
    `;

    strip.querySelectorAll('[data-qff-jump]').forEach(b => {
      b.onclick = () => {
        if (lastCtx && typeof lastCtx.onJumpCarton === 'function') lastCtx.onJumpCarton();
      };
    });
  }

  function renderFplBubbleDrawer() {
    const bar = document.getElementById('qff-fpl-drawer');
    if (!bar || !lastCtx) return;
    if (!qffUi.showFplBar || qffUi.openPopover) {
      bar.classList.add('hidden');
      return;
    }
    bar.classList.remove('hidden');

    const stKey = lastCtx.stageNum === 1 ? 'etape1' : 'etape2';
    const nav = lastCtx.navAll[stKey];
    const pts = (nav.main && nav.main.points || []).filter(p => p && p.code);
    const procs = nav.procedures || {};

    const bubbles = pts.map((p, idx) => {
      const isAd = idx === 0 || idx === pts.length - 1;
      const m = global.EfbWeather ? global.EfbWeather.getMetar(p.code) : null;
      const dot = m && global.EfbWeather.CAT_COLORS[m.category]
        ? `<i class="qff-bubble-dot" style="background:${global.EfbWeather.CAT_COLORS[m.category].bg};"></i>`
        : '';
      const pLat = p.info ? p.info.lat : p.lat;
      const pLon = p.info ? p.info.lon : p.lon;
      return `<button type="button" class="qff-wp-bubble ${isAd ? 'is-ad' : ''}"
        data-qff-wp="${esc(p.code)}" data-lat="${p.found && typeof pLat === 'number' ? pLat : ''}" data-lon="${p.found && typeof pLon === 'number' ? pLon : ''}"
        title="Toucher : D→ GO TO &amp; centrer sur ${esc(p.code)}">
        ${dot}${esc(p.code)}
      </button>`;
    }).join('<span class="qff-wp-sep">›</span>');

    const procChips = [
      procs.dep ? `<button type="button" class="qff-proc-chip sid" data-action="open-proc-plate" data-key="${stKey}_dep">🛫 ${esc(procs.dep.proc.n)}</button>` : '',
      procs.star ? `<button type="button" class="qff-proc-chip star" data-action="open-proc-plate" data-key="${stKey}_star">🛬 ${esc(procs.star.proc.n)}</button>` : '',
      procs.iap ? `<button type="button" class="qff-proc-chip iap" data-action="open-proc-plate" data-key="${stKey}_iap">🎯 ${esc(procs.iap.proc.n)}</button>` : ''
    ].filter(Boolean).join('');

    bar.innerHTML = `
      <div class="qff-fpl-scroll">
        <div class="qff-seg" style="margin-right:4px;">
          <button type="button" class="qff-seg-btn ${lastCtx.stageNum === 1 ? 'active' : ''}" data-qff-st="1">Ét.1</button>
          <button type="button" class="qff-seg-btn ${lastCtx.stageNum === 2 ? 'active' : ''}" data-qff-st="2">Ét.2</button>
        </div>
        ${bubbles || '<span style="color:#94a3b8;font-size:11px;">Aucun point</span>'}
        ${procChips ? `<span class="qff-wp-sep">|</span>${procChips}` : ''}
      </div>
      <div class="qff-fpl-meta">
        ${Math.round(nav.main.totals.dist || 0)} Nm · ${Math.round(nav.main.totals.tc || 0)}'
      </div>`;

    bar.querySelectorAll('[data-qff-st]').forEach(b => {
      b.onclick = () => {
        if (lastCtx && typeof lastCtx.onSetStage === 'function') lastCtx.onSetStage(Number(b.dataset.qffSt));
      };
    });
    bar.querySelectorAll('[data-qff-wp]').forEach(btn => {
      btn.onclick = () => {
        const code = btn.dataset.qffWp;
        const lat = Number(btn.dataset.lat), lon = Number(btn.dataset.lon);
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
        if (fullMapRef) fullMapRef.setView([lat, lon], Math.max(fullMapRef.getZoom(), 9));
        if (global.GnssEngine) global.GnssEngine.setDirectTo(code, lat, lon);
      };
    });
  }

  function renderPopovers() {
    const layersPop = document.getElementById('qff-pop-layers');
    const gnssPop = document.getElementById('qff-pop-gnss');
    if (!layersPop || !gnssPop) return;

    layersPop.classList.toggle('hidden', qffUi.openPopover !== 'layers');
    gnssPop.classList.toggle('hidden', qffUi.openPopover !== 'gnss');

    if (qffUi.openPopover === 'layers' && global.FlightMap) {
      const mui = global.FlightMap.mapUi;
      const basemaps = global.FlightMap.BASEMAPS || [];
      const mtoCnt = global.EfbWeather ? global.EfbWeather.getMeta().count : 0;

      layersPop.innerHTML = `
        <div class="qff-pop-hdr">
          <span>🗂 Fonds de Carte &amp; Surcouches</span>
          <button type="button" class="qff-an-btn" data-qff-pop-close="1">✕</button>
        </div>
        <div class="qff-pop-grid">
          <div>
            <div class="qff-pop-col-title">Cartes Aéronautiques</div>
            <div class="qff-pop-list">
              ${basemaps.map(bm => `
                <button type="button" class="qff-pop-item ${mui.basemap === bm.id ? 'active' : ''}" data-qff-bm="${esc(bm.id)}">
                  <span>${esc(bm.label.replace(/\s*\([^)]*\)/, ''))}</span>
                  <span>${mui.basemap === bm.id ? '✓' : ''}</span>
                </button>
              `).join('')}
            </div>
          </div>
          <div>
            <div class="qff-pop-col-title">Surcouches &amp; Météo</div>
            <div class="qff-pop-list">
              <button type="button" class="qff-pop-item ${qffUi.showWeather ? 'active' : ''}" data-qff-lyr="weather"><span>🌤 METAR VFR/IFR ${mtoCnt ? '(' + mtoCnt + ')' : ''}</span><span>${qffUi.showWeather ? 'ON' : ''}</span></button>
              <button type="button" class="qff-pop-item ${mui.showIfrRoutes ? 'active' : ''}" data-qff-lyr="ifr"><span>✈ Airways IFR</span><span>${mui.showIfrRoutes ? 'ON' : ''}</span></button>
              <button type="button" class="qff-pop-item ${mui.showVfrZones ? 'active' : ''}" data-qff-lyr="vfr"><span>🌐 Zones VFR</span><span>${mui.showVfrZones ? 'ON' : ''}</span></button>
              <button type="button" class="qff-pop-item ${mui.showProcs ? 'active' : ''}" data-qff-lyr="procs"><span>🎯 SID/STAR/Percées</span><span>${mui.showProcs ? 'ON' : ''}</span></button>
              <button type="button" class="qff-pop-item ${mui.showNearby ? 'active' : ''}" data-qff-lyr="nearby"><span>📍 AD &amp; Balises</span><span>${mui.showNearby ? 'ON' : ''}</span></button>
              <button type="button" class="qff-pop-item ${qffUi.showRings ? 'active' : ''}" data-qff-lyr="rings"><span>◎ Anneaux 2'/5'/10'</span><span>${qffUi.showRings ? 'ON' : ''}</span></button>
              <button type="button" class="qff-pop-item ${mui.showE1 ? 'active' : ''}" data-qff-lyr="e1"><span>— Route Étape 1</span><span>${mui.showE1 ? 'ON' : ''}</span></button>
              <button type="button" class="qff-pop-item ${mui.showE2 ? 'active' : ''}" data-qff-lyr="e2"><span>— Route Étape 2</span><span>${mui.showE2 ? 'ON' : ''}</span></button>
            </div>
          </div>
        </div>
        <div style="display:flex;gap:6px;margin-top:9px;padding-top:8px;border-top:1px solid rgba(255,255,255,0.1);">
          <button type="button" class="qff-pop-item" style="justify-content:center;flex:1;" data-qff-lyr="fit">🎯 Centrer Route</button>
          <button type="button" class="qff-pop-item" style="justify-content:center;flex:1;border-color:rgba(48,209,88,.45);color:#86efac;" data-qff-lyr="preload">📥 Pré-charger Hors-ligne</button>
        </div>`;

      layersPop.querySelectorAll('[data-qff-bm]').forEach(b => {
        b.onclick = () => {
          const sel = document.getElementById('map-basemap-select');
          if (sel) {
            sel.value = b.dataset.qffBm;
            sel.dispatchEvent(new Event('change'));
          }
          renderPopovers();
        };
      });
      const toggleMap = {
        ifr: 'showIfrRoutes',
        vfr: 'showVfrZones',
        procs: 'showProcs',
        nearby: 'showNearby',
        e1: 'showE1',
        e2: 'showE2'
      };
      layersPop.querySelectorAll('[data-qff-lyr]').forEach(b => {
        b.onclick = async () => {
          const k = b.dataset.qffLyr;
          if (k === 'weather') {
            qffUi.showWeather = !qffUi.showWeather;
            updateWeatherDots();
            renderPopovers();
            if (qffUi.showWeather && navigator.onLine && global.EfbWeather && lastCtx) {
              const stKey = lastCtx.stageNum === 1 ? 'etape1' : 'etape2';
              const nav = lastCtx.navAll[stKey];
              try {
                await global.EfbWeather.refreshMetars([nav.dep, nav.arr, nav.dgmtCode], lastCtx.ptsIndex);
                updateWeatherDots();
                renderFplBubbleDrawer();
                renderPopovers();
              } catch (e) { /* keep cache */ }
            }
          } else if (k === 'rings') {
            qffUi.showRings = !qffUi.showRings;
            updateRangeRings(global.GnssEngine ? global.GnssEngine.getSnapshot() : null);
            renderPopovers();
          } else if (k === 'preload') {
            qffUi.openPopover = null;
            clickLegacyMapCmd('preload');
            syncOverlayChrome();
          } else if (k === 'fit') {
            qffUi.openPopover = null;
            clickLegacyMapCmd('fit');
            syncOverlayChrome();
          } else if (toggleMap[k]) {
            clickLegacyMapToggle(toggleMap[k]);
            renderPopovers();
          }
        };
      });
      const cB = layersPop.querySelector('[data-qff-pop-close]');
      if (cB) cB.onclick = () => { qffUi.openPopover = null; syncOverlayChrome(); };
    }

    if (qffUi.openPopover === 'gnss' && global.GnssEngine) {
      const snap = global.GnssEngine.getSnapshot();
      gnssPop.innerHTML = `
        <div class="qff-pop-hdr">
          <span>📡 Suivi GNSS &amp; Trace Vol</span>
          <button type="button" class="qff-an-btn" data-qff-pop-close="1">✕</button>
        </div>
        <div class="qff-pop-list">
          <button type="button" class="qff-pop-item ${snap.active && !snap.simActive ? 'active' : ''}" data-qff-g="gps">
            <span>📡 ${snap.active && !snap.simActive ? 'Arrêter GNSS iPad' : 'Démarrer GNSS iPad (1 Hz)'}</span>
            <span>${snap.active && !snap.simActive ? 'ON' : ''}</span>
          </button>
          <button type="button" class="qff-pop-item ${snap.simActive ? 'active' : ''}" data-qff-g="sim">
            <span>🧪 ${snap.simActive ? 'Arrêter Simulation Vol' : 'Mode Simulation Vol (115 kt)'}</span>
            <span>${snap.simActive ? 'ON' : ''}</span>
          </button>
          <button type="button" class="qff-pop-item ${snap.follow ? 'active' : ''}" data-qff-g="follow">
            <span>🎯 Centrage auto sur l'hélico</span>
            <span>${snap.follow ? 'ON' : 'OFF'}</span>
          </button>
          <button type="button" class="qff-pop-item ${snap.showTrace ? 'active' : ''}" data-qff-g="trace">
            <span>〰 Afficher Trace (${snap.traceDistNm || 0} Nm)</span>
            <span>${snap.showTrace ? 'ON' : 'OFF'}</span>
          </button>
          ${snap.directTo ? `
            <button type="button" class="qff-pop-item" style="border-color:#ec4899;color:#f9a8d4;" data-qff-g="clear-dto">
              <span>✕ Annuler D→ ${esc(snap.directTo.code)}</span><span></span>
            </button>` : ''}
          ${snap.traceCount > 1 ? `
            <button type="button" class="qff-pop-item" data-qff-g="gpx"><span>⬇ Exporter Trace GPX</span><span></span></button>
            <button type="button" class="qff-pop-item" style="color:#fca5a5;" data-qff-g="clear-trace"><span>🗑 Effacer la Trace</span><span></span></button>
          ` : ''}
        </div>`;

      gnssPop.querySelectorAll('[data-qff-g]').forEach(b => {
        b.onclick = () => {
          const g = b.dataset.qffG;
          if (g === 'gps') {
            if (snap.active && !snap.simActive) global.GnssEngine.stopGnss();
            else global.GnssEngine.startGnss();
          } else if (g === 'sim') {
            if (snap.simActive) global.GnssEngine.stopGnss();
            else global.GnssEngine.startSimulation();
          } else if (g === 'follow') global.GnssEngine.toggleFollow();
          else if (g === 'trace') global.GnssEngine.toggleTrace();
          else if (g === 'clear-dto') global.GnssEngine.clearDirectTo();
          else if (g === 'gpx') global.GnssEngine.exportTraceGPX();
          else if (g === 'clear-trace') global.GnssEngine.clearTrace();
          qffUi.openPopover = null;
          syncOverlayChrome();
        };
      });
      const cB = gnssPop.querySelector('[data-qff-pop-close]');
      if (cB) cB.onclick = () => { qffUi.openPopover = null; syncOverlayChrome(); };
    }
  }

  function syncOverlayChrome() {
    const overlay = document.getElementById('map-fullscreen-overlay');
    if (!overlay || overlay.classList.contains('hidden')) return;

    // Mount single 46px ForeFlight Map Header + Popovers + FPL Drawer + Profile + Instrument Strip ONCE
    if (!document.getElementById('qff-map-bar')) {
      const mBar = document.createElement('div');
      mBar.id = 'qff-map-bar';
      mBar.className = 'qff-map-bar';
      overlay.insertAdjacentElement('afterbegin', mBar);

      const fpl = document.createElement('div');
      fpl.id = 'qff-fpl-drawer';
      fpl.className = 'qff-fpl-drawer';
      overlay.appendChild(fpl);

      const pLyr = document.createElement('div');
      pLyr.id = 'qff-pop-layers';
      pLyr.className = 'qff-popover hidden';
      overlay.appendChild(pLyr);

      const pGnss = document.createElement('div');
      pGnss.id = 'qff-pop-gnss';
      pGnss.className = 'qff-popover right hidden';
      overlay.appendChild(pGnss);

      const prof = document.createElement('div');
      prof.id = 'qff-profile-drawer';
      prof.className = 'qff-profile-drawer hidden';
      overlay.appendChild(prof);

      const inst = document.createElement('div');
      inst.id = 'qff-inst-strip';
      inst.className = 'qff-inst-strip';
      overlay.appendChild(inst);
    }

    const snap = global.GnssEngine ? global.GnssEngine.getSnapshot() : null;
    const isGnssOn = !!(snap && snap.active);
    const hasDto = !!(snap && snap.directTo);
    const mBar = document.getElementById('qff-map-bar');
    if (mBar) {
      mBar.innerHTML = `
        <div class="qff-mb-group">
          <button type="button" class="qff-mb-btn ${qffUi.openPopover === 'layers' ? 'active' : ''}" data-qff-bar="layers" title="Fonds de carte, MTO, Airways, Zones">🗂 Calques</button>
          <button type="button" class="qff-mb-btn ${qffUi.showFplBar ? 'active' : ''}" data-qff-bar="fpl" title="Afficher / masquer le bandeau FPL">FPL</button>
          <button type="button" class="qff-mb-btn ${qffUi.showProfile ? 'active' : ''}" data-qff-bar="profile" title="Profil vertical relief SRTM + ALTI STAB. N-1">⛰ Profil</button>
        </div>
        <div class="qff-mb-group">
          <button type="button" class="qff-mb-btn ${qffUi.trackUp ? 'active' : ''}" data-qff-bar="trackup" title="Nord en haut / Cap en haut">${qffUi.trackUp ? '🧭 TRK' : '🧭 N-UP'}</button>
          <button type="button" class="qff-mb-btn ${isGnssOn ? 'is-gnss-on' : ''} ${qffUi.openPopover === 'gnss' ? 'active' : ''}" data-qff-bar="gnss" title="GNSS iPad / Simu / Trace">📡 ${snap && snap.simActive ? 'SIMU' : (isGnssOn ? 'GNSS' : 'GPS')}</button>
          <button type="button" class="qff-mb-btn ${hasDto ? 'is-direct' : ''}" data-qff-bar="goto" title="Direct-To (GO TO) vers n'importe quel point">🔍 ${hasDto ? 'D→ ' + esc(snap.directTo.code) : 'D→'}</button>
        </div>`;

      mBar.querySelectorAll('[data-qff-bar]').forEach(btn => {
        btn.onclick = async () => {
          const cmd = btn.dataset.qffBar;
          if (cmd === 'layers') {
            qffUi.openPopover = qffUi.openPopover === 'layers' ? null : 'layers';
            syncOverlayChrome();
          } else if (cmd === 'gnss') {
            qffUi.openPopover = qffUi.openPopover === 'gnss' ? null : 'gnss';
            syncOverlayChrome();
          } else if (cmd === 'fpl') {
            qffUi.openPopover = null;
            qffUi.showFplBar = !qffUi.showFplBar;
            syncOverlayChrome();
          } else if (cmd === 'profile') {
            qffUi.openPopover = null;
            qffUi.showProfile = !qffUi.showProfile;
            syncOverlayChrome();
            await refreshProfileDrawer(false);
          } else if (cmd === 'trackup') {
            qffUi.trackUp = !qffUi.trackUp;
            const s = global.GnssEngine ? global.GnssEngine.getSnapshot() : null;
            const trk = s && s.active && s.telemetry && s.telemetry.fix ? s.telemetry.fix.trackTrue : null;
            applyTrackUpRotation(trk);
            syncOverlayChrome();
          } else if (cmd === 'goto') {
            qffUi.openPopover = null;
            syncOverlayChrome();
            clickLegacyMapCmd('goto');
          }
        };
      });
    }

    renderPopovers();
    renderFplBubbleDrawer();
    renderInstrumentStrip();
    updateWeatherDots();
    updateRangeRings(snap);
    if (qffUi.showProfile) refreshProfileDrawer(false);
    if (fullMapRef && fullMapRef._loaded) setTimeout(() => { try { fullMapRef.invalidateSize(false); } catch (e) {} }, 220);
  }

  function syncContext(ctx) {
    lastCtx = ctx;
    requestAnimationFrame(() => syncOverlayChrome());
  }

  window.addEventListener('gnss-update', e => {
    const snap = e.detail;
    if (!snap) return;
    const trk = snap.active && snap.telemetry && snap.telemetry.fix ? snap.telemetry.fix.trackTrue : null;
    applyTrackUpRotation(trk);
    updateRangeRings(snap);
    renderInstrumentStrip();
    if (qffUi.showProfile && qffUi.cachedProfile && lastCtx) {
      refreshProfileDrawer(false);
    }
  });

  // Auto-attach Apple Pencil annotations on modal plates & MIAC 2 PDFs
  function tryAttachAnnotations(overlayEl, prefix) {
    if (!overlayEl || overlayEl.classList.contains('hidden') || !global.EfbAnnotate) return;
    if (overlayEl.querySelector('.qff-annot-slot')) return;
    const hdr = overlayEl.querySelector('.plate-hdr');
    const body = overlayEl.querySelector('.plate-body');
    if (!hdr || !body) return;
    const titleEl = hdr.querySelector('strong');
    const rawKey = (titleEl ? titleEl.textContent : 'chart').trim().replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 48);
    const slot = document.createElement('div');
    slot.className = 'qff-annot-slot';
    hdr.insertAdjacentElement('afterend', slot);
    global.EfbAnnotate.attach(body, slot, `${prefix}_${rawKey}`);
  }

  function startPlateAnnotationObserver() {
    const obs = new MutationObserver(() => {
      const pOv = document.getElementById('proc-plate-overlay');
      if (pOv && !pOv.classList.contains('hidden')) tryAttachAnnotations(pOv, 'plate');
      const mOv = document.getElementById('miac2-pdf-overlay');
      if (mOv && !mOv.classList.contains('hidden')) tryAttachAnnotations(mOv, 'miac2pdf');
    });
    obs.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  }

  document.addEventListener('DOMContentLoaded', startPlateAnnotationObserver);

  global.QffCockpit = {
    qffUi,
    syncContext,
    syncOverlayChrome,
    refreshProfileDrawer
  };
})(window);
