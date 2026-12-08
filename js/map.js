/* ==========================================================================
   map.js — Carte Aéronautique France + Corse + Pays Frontaliers (Leaflet)
   - Miniature interactive intégrée aux Logs Étape 1 & 2 (clic -> plein écran)
   - Fonds sélectionnables :
       * OACI 1/500k (IGN SCAN-OACI)
       * IGN 1/1 000 000 (IGN SCAN-1000)
       * IGN 1/250k Régional (IGN SCAN-REGIONAL)
       * Routier IGN (PLANIGNV2)
       * OFM Europe VFR (France + pays frontaliers)
       * Relief (OpenTopoMap)
       * Satellite IGN (ORTHOPHOTOS HR)
       * Plan OSM
       * Hors-ligne (vectoriel France + Corse + graticule)
   - Surcouches aéronautiques sélectionnables (ON/OFF sur tout fond) :
       * Routes IFR (289 Airways officielles SIA ENR 3.2 — 100 % hors-ligne !)
       * Zones / Aero VFR (surcouche transparente OFM Aero sur 1/1M / Routier / Sat)
       * Étape 1, Étape 2, Procédures (SID / STAR / Percée), AD/Balises
   ========================================================================== */

(function (global) {
  'use strict';

  const OFFLINE_POLYGONS = [
    [[51.09,2.54],[50.95,1.85],[50.08,1.38],[49.50,0.10],[49.68,-1.94],[48.64,-2.02],[48.45,-4.77],[47.74,-4.35],[47.25,-2.52],[46.16,-1.15],[45.58,-1.10],[43.38,-1.78],[42.80,0.00],[42.43,3.17],[43.30,3.50],[43.30,5.37],[43.08,6.15],[43.78,7.50],[44.85,6.75],[45.88,6.86],[46.20,6.15],[46.40,6.80],[47.56,7.56],[48.97,8.23],[49.47,6.37],[50.00,4.85],[50.79,3.15],[51.09,2.54]],
    [[43.00,9.40],[42.65,9.45],[41.90,9.40],[41.38,9.20],[41.55,8.85],[41.92,8.74],[42.30,8.55],[42.57,8.75],[42.70,9.28],[43.00,9.40]]
  ];

  const BASEMAPS = [
    { id: 'oaci', label: 'OACI 1/500k (IGN)' },
    { id: 'ign1m', label: 'IGN 1/1 000 000' },
    { id: 'ign250', label: 'IGN 1/250k Régional' },
    { id: 'routier', label: 'Routier (Plan IGN)' },
    { id: 'ofm', label: 'OFM Europe VFR' },
    { id: 'topo', label: 'Relief (Topo)' },
    { id: 'sat', label: 'Satellite (IGN HR)' },
    { id: 'osm', label: 'Plan OSM' },
    { id: 'offline', label: 'Hors-ligne vectoriel' }
  ];

  let miniMap = null;
  let fullMap = null;
  let fullTileLayer = null;
  let fullVfrOverlay = null;
  let fullIfrGroup = null;
  let fullOfflineGroup = null;
  let fullRouteGroup = null;
  let fullNearbyGroup = null;

  const mapUi = {
    isOpen: false,
    basemap: localStorage.getItem('log_perfos_basemap') || 'oaci',
    showE1: true,
    showE2: true,
    showProcs: true,
    showIfrRoutes: localStorage.getItem('log_perfos_map_ifr') === '1',
    showVfrZones: localStorage.getItem('log_perfos_map_vfr') === '1',
    showNearby: false,
    focusStage: 1
  };

  function isValidLatLon(lat, lon) {
    return typeof lat === 'number' && typeof lon === 'number' &&
      Number.isFinite(lat) && Number.isFinite(lon) &&
      lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180;
  }

  function createTileLayer(kind) {
    if (!global.L) return null;
    if (kind === 'oaci') {
      return L.tileLayer(
        'https://data.geopf.fr/private/wmts?SERVICE=WMTS&VERSION=1.0.0&REQUEST=GetTile' +
        '&apikey=ign_scan_ws&LAYER=GEOGRAPHICALGRIDSYSTEMS.MAPS.SCAN-OACI&STYLE=normal' +
        '&FORMAT=image/jpeg&TILEMATRIXSET=PM&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}',
        {
          minZoom: 5,
          minNativeZoom: 6,
          maxZoom: 13,
          maxNativeZoom: 11,
          attribution: '© IGN Géoplateforme — OACI-VFR 1:500 000'
        }
      );
    }
    if (kind === 'ign1m') {
      return L.tileLayer(
        'https://data.geopf.fr/wmts?SERVICE=WMTS&VERSION=1.0.0&REQUEST=GetTile' +
        '&LAYER=IGNF_CARTES_SCAN-1000&STYLE=SCAN1000&FORMAT=image/jpeg' +
        '&TILEMATRIXSET=PM_0_10&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}',
        {
          minZoom: 5,
          minNativeZoom: 5,
          maxZoom: 13,
          maxNativeZoom: 10,
          attribution: '© IGN Géoplateforme — SCAN 1000 (1:1 000 000)'
        }
      );
    }
    if (kind === 'ign250') {
      return L.tileLayer(
        'https://data.geopf.fr/wmts?SERVICE=WMTS&VERSION=1.0.0&REQUEST=GetTile' +
        '&LAYER=IGNF_CARTES_SCAN-REGIONAL&STYLE=SCANREG&FORMAT=image/jpeg' +
        '&TILEMATRIXSET=PM_0_12&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}',
        {
          minZoom: 5,
          minNativeZoom: 5,
          maxZoom: 14,
          maxNativeZoom: 12,
          attribution: '© IGN Géoplateforme — SCAN Régional (1:250 000)'
        }
      );
    }
    if (kind === 'routier') {
      return L.tileLayer(
        'https://data.geopf.fr/wmts?SERVICE=WMTS&VERSION=1.0.0&REQUEST=GetTile' +
        '&LAYER=GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2&STYLE=normal&FORMAT=image/png' +
        '&TILEMATRIXSET=PM_0_19&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}',
        {
          minZoom: 5,
          minNativeZoom: 5,
          maxZoom: 17,
          maxNativeZoom: 16,
          attribution: '© IGN Géoplateforme — Plan IGN v2 (Routier)'
        }
      );
    }
    if (kind === 'sat') {
      return L.tileLayer(
        'https://data.geopf.fr/wmts?SERVICE=WMTS&VERSION=1.0.0&REQUEST=GetTile' +
        '&LAYER=HR.ORTHOIMAGERY.ORTHOPHOTOS&STYLE=normal&FORMAT=image/jpeg' +
        '&TILEMATRIXSET=PM_6_19&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}',
        {
          minZoom: 5,
          minNativeZoom: 6,
          maxZoom: 18,
          maxNativeZoom: 18,
          attribution: '© IGN Géoplateforme — BD ORTHO HR'
        }
      );
    }
    if (kind === 'ofm') {
      return L.layerGroup([
        L.tileLayer('https://nwy-tiles-api.prod.newaydata.com/tiles/{z}/{x}/{y}.jpg?path=latest/base/latest', {
          minZoom: 5, minNativeZoom: 7, maxZoom: 14, maxNativeZoom: 12,
          attribution: '© openflightmaps.org (OFMA)'
        }),
        L.tileLayer('https://nwy-tiles-api.prod.newaydata.com/tiles/{z}/{x}/{y}.png?path=latest/aero/latest', {
          minZoom: 5, minNativeZoom: 7, maxZoom: 14, maxNativeZoom: 12
        })
      ]);
    }
    if (kind === 'topo') {
      return L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', {
        minZoom: 4, maxZoom: 15,
        attribution: '© OpenTopoMap / OSM'
      });
    }
    if (kind === 'osm') {
      return L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        minZoom: 4, maxZoom: 17,
        attribution: '© OpenStreetMap'
      });
    }
    return null;
  }

  function createVfrAeroOverlay() {
    if (!global.L) return null;
    return L.tileLayer('https://nwy-tiles-api.prod.newaydata.com/tiles/{z}/{x}/{y}.png?path=latest/aero/latest', {
      minZoom: 5,
      minNativeZoom: 7,
      maxZoom: 14,
      maxNativeZoom: 12,
      opacity: 0.9,
      zIndex: 350,
      attribution: 'Espaces VFR © openflightmaps.org'
    });
  }

  function addOfflineVectorBase(map) {
    const grp = L.layerGroup();
    for (let lat = 40; lat <= 52; lat += 2) {
      L.polyline([[lat, -6], [lat, 13]], { color: '#94a3b8', weight: 0.7, opacity: 0.45, dashArray: '3 4', interactive: false }).addTo(grp);
    }
    for (let lon = -6; lon <= 12; lon += 2) {
      L.polyline([[39, lon], [53, lon]], { color: '#94a3b8', weight: 0.7, opacity: 0.45, dashArray: '3 4', interactive: false }).addTo(grp);
    }
    OFFLINE_POLYGONS.forEach(poly => {
      L.polygon(poly, { color: '#334155', weight: 1.8, fillColor: '#e2e8f0', fillOpacity: 0.45, interactive: false }).addTo(grp);
    });
    grp.addTo(map);
    return grp;
  }

  // -------------------------------------------------------------------------
  // 100 % OFFLINE IFR AIRWAYS OVERLAY (SIA ENR 3.2 — 289 airways, 995 segs!)
  // -------------------------------------------------------------------------
  function buildPtsLookup(dbPoints) {
    const map = Object.create(null);
    if (Array.isArray(dbPoints)) {
      for (let i = 0; i < dbPoints.length; i++) {
        const p = dbPoints[i];
        if (p && p[0] && isValidLatLon(p[3], p[4])) {
          map[String(p[0]).toUpperCase()] = [p[3], p[4]];
        }
      }
    }
    const awy = global.APP_AIRWAYS;
    if (awy && awy.pts) {
      Object.keys(awy.pts).forEach(k => {
        const ll = awy.pts[k];
        if (Array.isArray(ll) && isValidLatLon(ll[0], ll[1]) && !map[k]) {
          map[k] = ll;
        }
      });
    }
    return map;
  }

  function fmtFl(ft) {
    if (!ft) return 'SFC';
    if (ft >= 5000) return 'FL' + String(Math.round(ft / 100)).padStart(3, '0');
    return ft + ' ft';
  }

  function drawIfrAirwaysOverlay(targetMap, targetGroup, dbPoints, interactive) {
    if (!targetMap || !targetGroup) return;
    targetGroup.clearLayers();
    if (!mapUi.showIfrRoutes) return;
    const awy = global.APP_AIRWAYS;
    if (!awy || !Array.isArray(awy.edges)) return;

    const z = targetMap.getZoom();
    const b = targetMap.getBounds().pad(0.15);
    const s = b.getSouth(), n = b.getNorth(), w = b.getWest(), e = b.getEast();
    const ptMap = buildPtsLookup(dbPoints);

    const labeledAirways = new Set();
    let drawn = 0;

    for (let i = 0; i < awy.edges.length; i++) {
      const [name, u, v, dist, lowFt, highFt, dir] = awy.edges[i];
      const p1 = ptMap[u], p2 = ptMap[v];
      if (!p1 || !p2) continue;
      // Fast bbox reject
      if (Math.max(p1[0], p2[0]) < s || Math.min(p1[0], p2[0]) > n ||
          Math.max(p1[1], p2[1]) < w || Math.min(p1[1], p2[1]) > e) continue;

      const isUpperOnly = lowFt >= 19500;
      const col = isUpperOnly ? '#4f46e5' : '#0369a1';
      const pl = L.polyline([p1, p2], {
        color: col,
        weight: interactive ? (z >= 8 ? 2 : 1.4) : 1.1,
        opacity: isUpperOnly ? 0.55 : 0.78,
        dashArray: isUpperOnly ? '5 4' : null,
        interactive
      }).addTo(targetGroup);

      if (interactive) {
        const dirTxt = dir === 1 ? `${u} → ${v} (sens unique)` : (dir === -1 ? `${v} → ${u} (sens unique)` : `${u} ↔ ${v}`);
        pl.bindPopup(`
          <div style="font-size:12px;line-height:1.35;">
            <strong style="color:${col};font-size:13.5px;">✈ Airway ${name}</strong><br>
            Tronçon : <b>${dirTxt}</b><br>
            Distance : <b>${dist} Nm</b><br>
            Niveaux : <b>${fmtFl(lowFt)} → ${fmtFl(highFt)}</b>
          </div>
        `);

        // Label airway name cleanly once per airway in view at zoom >= 7
        if (z >= 7 && !labeledAirways.has(name) && drawn < 220) {
          const midLat = (p1[0] + p2[0]) / 2;
          const midLon = (p1[1] + p2[1]) / 2;
          if (midLat >= s && midLat <= n && midLon >= w && midLon <= e) {
            labeledAirways.add(name);
            L.marker([midLat, midLon], {
              interactive: false,
              icon: L.divIcon({
                className: 'map-awy-badge',
                html: `<span style="border-color:${col};color:${col};">${name}</span>`,
                iconSize: null
              })
            }).addTo(targetGroup);
          }
        }
      }
      drawn++;
    }
  }

  function collectCoords(navStage) {
    const mainPts = [];
    const dgmtPts = [];
    if (!navStage) return { mainPts, dgmtPts };
    navStage.main.points.forEach((p, idx) => {
      if (p.found && isValidLatLon(p.info.lat, p.info.lon)) {
        mainPts.push({
          idx, code: p.code, info: p.info,
          navaidFreq: p.navaidFreq, navaidMorse: p.navaidMorse,
          tr0Prev: navStage.mainTr0Prevu[idx], tr0Mini: navStage.mainTr0Mini[idx]
        });
      }
    });
    navStage.dgmt.points.forEach((p, idx) => {
      if (p.found && isValidLatLon(p.info.lat, p.info.lon)) {
        dgmtPts.push({
          idx, code: p.code, info: p.info,
          navaidFreq: p.navaidFreq, navaidMorse: p.navaidMorse,
          tr0Prev: navStage.dgmtTr0Prevu[idx], tr0Mini: navStage.dgmtTr0Mini[idx]
        });
      }
    });
    return { mainPts, dgmtPts };
  }

  function drawStageOnGroup(grp, navStage, unit, opts) {
    const { colorMain, colorDgmt, interactive, showLegLabels, stageLabel } = opts;
    const { mainPts, dgmtPts } = collectCoords(navStage);
    const bounds = [];

    if (mainPts.length >= 2) {
      const latlngs = mainPts.map(p => [p.info.lat, p.info.lon]);
      L.polyline(latlngs, { color: colorMain, weight: interactive ? 4 : 3, opacity: 0.92 }).addTo(grp);
      if (showLegLabels) {
        for (let i = 0; i < mainPts.length - 1; i++) {
          const seg = navStage.main.segments[mainPts[i].idx];
          if (!seg || !seg.valid) continue;
          const midLat = (mainPts[i].info.lat + mainPts[i + 1].info.lat) / 2;
          const midLon = (mainPts[i].info.lon + mainPts[i + 1].info.lon) / 2;
          const lbl = `${String(seg.rmDisp).padStart(3, '0')}° · ${Math.round(seg.distTotal)}Nm · ${Math.round(seg.tc)}'`;
          L.marker([midLat, midLon], {
            interactive: false,
            icon: L.divIcon({
              className: 'map-leg-badge',
              html: `<span style="border-color:${colorMain};">${lbl}</span>`,
              iconSize: null
            })
          }).addTo(grp);
        }
      }
    }

    if (dgmtPts.length >= 2) {
      const dLatLngs = dgmtPts.map(p => [p.info.lat, p.info.lon]);
      L.polyline(dLatLngs, { color: colorDgmt, weight: interactive ? 3 : 2.5, opacity: 0.9, dashArray: '8 6' }).addTo(grp);
    }

    // Active IFR Procedures — 3 distinct visual styles: SID (violet), STAR (cyan), Percée IAP (magenta solid)
    const procs = navStage && navStage.procedures;
    if (opts.showProcs !== false && procs) {
      if (procs.starToIapLink && procs.starToIapLink.length === 2) {
        L.polyline(procs.starToIapLink, {
          color: '#9333ea', weight: interactive ? 2.2 : 1.5, opacity: 0.78, dashArray: '4 6', interactive: false
        }).addTo(grp);
      }

      [
        { item: procs.dep, col: '#7c3aed', dash: '10 5', tag: 'SID' },
        { item: procs.star, col: '#0891b2', dash: '12 5', tag: 'STAR' },
        { item: procs.iap, col: '#db2777', dash: null, tag: 'PERCÉE' }
      ].forEach(({ item, col, dash, tag }) => {
        if (!item) return;
        if (item.mainLatLngs && item.mainLatLngs.length >= 2) {
          L.polyline(item.mainLatLngs, { color: '#ffffff', weight: interactive ? 6.5 : 4.2, opacity: 0.82, interactive: false }).addTo(grp);
          const polyOpts = { color: col, weight: interactive ? (dash ? 3.5 : 4) : 2.6, opacity: 0.96 };
          if (dash) polyOpts.dashArray = dash;
          const pl = L.polyline(item.mainLatLngs, polyOpts).addTo(grp);
          if (interactive) {
            pl.bindPopup(`
              <div style="font-size:12px;line-height:1.35;">
                <strong style="color:${col};">${tag} (${item.proc.t}) • ${item.proc.n}</strong><br>
                Terrain : <b>${item.icao}</b> ${item.proc.r ? '• ' + item.proc.r : ''}<br>
                Longueur : <b>${item.procNm} Nm</b>
              </div>
            `);
          }
          item.mainLatLngs.forEach(ll => bounds.push(ll));
        }
        if (item.missedLatLngs && item.missedLatLngs.length >= 2) {
          L.polyline(item.missedLatLngs, {
            color: '#f472b6', weight: interactive ? 2.4 : 1.5, opacity: 0.9, dashArray: '3 5'
          }).addTo(grp);
        }
        if (item.markers && item.markers.length) {
          item.markers.forEach(mk => {
            const pm = L.circleMarker([mk.lat, mk.lon], {
              radius: interactive ? 4.5 : 2.8, color: '#ffffff', weight: 1.5, fillColor: col, fillOpacity: 1
            }).addTo(grp);
            if (interactive) {
              const tipTxt = mk.altStr ? `${mk.code} (${mk.altStr})` : mk.code;
              pm.bindTooltip(tipTxt, { permanent: false, direction: 'right', offset: [6, 0], className: 'map-proc-tip' });
              pm.bindPopup(`
                <div style="font-size:12px;line-height:1.35;">
                  <strong style="color:${col};">${mk.code}</strong> <span style="color:#64748b;">(${mk.roleTag} • ${item.proc.n})</span><br>
                  ${mk.mag != null ? `Rm : <b>${String(mk.mag).padStart(3, '0')}°</b>` : ''}
                  ${mk.dist != null ? ` • Dist : <b>${mk.dist} Nm</b>` : ''}
                  ${mk.altStr ? `<br>Alt : <b>${mk.altStr}</b>` : ''}
                  ${mk.vert ? `<br>Pente : <b>${mk.vert}</b>` : ''}
                </div>
              `);
            }
          });
        }
      });
    }

    const addWpMarker = (p, color, isDgmt) => {
      bounds.push([p.info.lat, p.info.lon]);
      const m = L.circleMarker([p.info.lat, p.info.lon], {
        radius: interactive ? 6 : 4, color: '#ffffff', weight: 2, fillColor: color, fillOpacity: 1
      }).addTo(grp);

      if (interactive) {
        m.bindTooltip(p.code, { permanent: true, direction: 'top', offset: [0, -6], className: 'map-wp-tip' });
        const tr0Str = p.tr0Prev != null
          ? `<br>TR0 prévu: <b>${Math.round(p.tr0Prev)}${unit}</b> • mini: <b style="color:#b91c1c;">${p.tr0Mini != null ? Math.round(p.tr0Mini) + unit : '—'}</b>`
          : '';
        m.bindPopup(`
          <div style="font-size:12px;line-height:1.35;">
            <strong style="font-size:14px;">${p.code}</strong> <span style="color:#64748b;">(${p.info.type || 'WPT'} • ${stageLabel}${isDgmt ? ' Dgmt' : ''})</span><br>
            ${p.info.desc ? `<span>${p.info.desc}</span><br>` : ''}
            ${p.info.alt != null ? `Alt : <b>${p.info.alt} ft</b> • ` : ''}Déc : <b>${p.info.dec != null ? p.info.dec + '°' : '—'}</b>
            ${p.navaidFreq ? `<br><span style="color:#1d4ed8;font-family:monospace;">${p.navaidFreq} ${p.navaidMorse || ''}</span>` : ''}
            ${tr0Str}
          </div>
        `);
      }
    };

    mainPts.forEach(p => addWpMarker(p, colorMain, false));
    dgmtPts.slice(1).forEach(p => addWpMarker(p, colorDgmt, true));

    return bounds;
  }

  // =========================================================================
  // 1. MINI-MAP WIDGET (reflects active basemap + VFR/IFR overlays!)
  // =========================================================================
  function mountMiniMap(containerId, navComputed, stageNum, dbPoints) {
    const el = document.getElementById(containerId);
    if (!el || !global.L) return;

    if (miniMap) {
      try { miniMap.remove(); } catch (e) { /* ignore */ }
      miniMap = null;
    }

    miniMap = L.map(el, {
      zoomControl: false, attributionControl: false, dragging: false,
      scrollWheelZoom: false, doubleClickZoom: false, touchZoom: false, boxZoom: false, keyboard: false
    });

    addOfflineVectorBase(miniMap);
    const tile = createTileLayer(mapUi.basemap);
    if (tile) tile.addTo(miniMap);
    if (mapUi.showVfrZones && mapUi.basemap !== 'ofm') {
      const vo = createVfrAeroOverlay();
      if (vo) vo.addTo(miniMap);
    }

    const ifrGrp = L.layerGroup().addTo(miniMap);
    const grp = L.layerGroup().addTo(miniMap);
    const navStage = stageNum === 1 ? navComputed.etape1 : navComputed.etape2;
    const b = drawStageOnGroup(grp, navStage, navComputed.unit, {
      colorMain: stageNum === 1 ? '#1d4ed8' : '#15803d',
      colorDgmt: stageNum === 1 ? '#ea580c' : '#d97706',
      interactive: false, showLegLabels: false, stageLabel: 'Étape ' + stageNum
    });

    if (b.length >= 2) miniMap.fitBounds(b, { padding: [22, 22], maxZoom: 10 });
    else if (b.length === 1) miniMap.setView(b[0], 8);
    else miniMap.setView([46.2, 2.5], 5);

    if (mapUi.showIfrRoutes) {
      drawIfrAirwaysOverlay(miniMap, ifrGrp, dbPoints || global.APP_POINTS || [], false);
    }
  }

  // =========================================================================
  // 2. FULL-SCREEN EXPANDABLE MAP MODAL
  // =========================================================================
  function drawNearbyPoints(dbPoints) {
    if (!fullMap || !fullNearbyGroup) return;
    fullNearbyGroup.clearLayers();
    if (!mapUi.showNearby) return;
    const z = fullMap.getZoom();
    if (z < 7) return;
    const b = fullMap.getBounds();
    const s = b.getSouth(), n = b.getNorth(), w = b.getWest(), e = b.getEast();
    let count = 0;

    for (let i = 0; i < dbPoints.length && count < 180; i++) {
      const p = dbPoints[i];
      const lat = p[3], lon = p[4];
      if (!isValidLatLon(lat, lon) || lat < s || lat > n || lon < w || lon > e) continue;
      const t = p[2] || '';
      if (z < 9 && t === 'RNAV') continue;
      const col = t === 'AD' ? '#0f172a' : (t === 'Balise' ? '#7c3aed' : (t === 'HP' ? '#0d9488' : '#64748b'));
      const m = L.circleMarker([lat, lon], {
        radius: t === 'AD' || t === 'Balise' ? 5 : 3.5, color: '#fff', weight: 1.5, fillColor: col, fillOpacity: 0.9
      }).addTo(fullNearbyGroup);
      m.bindPopup(`
        <div style="font-size:12px;line-height:1.35;">
          <strong>${p[0]}</strong> <span style="color:#64748b;">(${t})</span><br>
          ${p[1] ? p[1] + '<br>' : ''}
          ${p[5] != null ? 'Alt: <b>' + p[5] + ' ft</b> • ' : ''}Déc: ${p[6] != null ? p[6] + '°' : '—'}
          ${p[7] ? `<br><span style="color:#1d4ed8;font-family:monospace;">${p[7]}${p[8] ? ' / ' + p[8] : ''}</span>` : ''}
          <div style="display:flex;gap:4px;margin-top:6px;">
            <button type="button" class="btn btn-sm btn-primary" style="min-height:28px;font-size:11px;" data-action="map-add-pt" data-stage="etape1" data-code="${p[0]}">+ Étape 1</button>
            <button type="button" class="btn btn-sm btn-success" style="min-height:28px;font-size:11px;" data-action="map-add-pt" data-stage="etape2" data-code="${p[0]}">+ Étape 2</button>
          </div>
        </div>
      `);
      count++;
    }
  }

  function applyFullBasemap() {
    if (!fullMap) return;
    if (fullTileLayer) {
      fullMap.removeLayer(fullTileLayer);
      fullTileLayer = null;
    }
    if (mapUi.basemap !== 'offline') {
      fullTileLayer = createTileLayer(mapUi.basemap);
      if (fullTileLayer) fullTileLayer.addTo(fullMap);
    }
    applyVfrOverlay();
  }

  function applyVfrOverlay() {
    if (!fullMap) return;
    if (fullVfrOverlay) {
      fullMap.removeLayer(fullVfrOverlay);
      fullVfrOverlay = null;
    }
    if (mapUi.showVfrZones && mapUi.basemap !== 'ofm') {
      fullVfrOverlay = createVfrAeroOverlay();
      if (fullVfrOverlay) fullVfrOverlay.addTo(fullMap);
    }
  }

  function refreshFullRoutes(navComputed, dbPoints, fitView = false) {
    if (!fullMap || !fullRouteGroup) return;
    fullRouteGroup.clearLayers();
    let allBounds = [];

    if (mapUi.showE1 && navComputed.etape1) {
      const b1 = drawStageOnGroup(fullRouteGroup, navComputed.etape1, navComputed.unit, {
        colorMain: '#1d4ed8', colorDgmt: '#ea580c', interactive: true, showLegLabels: true, showProcs: mapUi.showProcs, stageLabel: 'Étape 1'
      });
      allBounds = allBounds.concat(b1);
    }
    if (mapUi.showE2 && navComputed.etape2) {
      const b2 = drawStageOnGroup(fullRouteGroup, navComputed.etape2, navComputed.unit, {
        colorMain: '#15803d', colorDgmt: '#d97706', interactive: true, showLegLabels: true, showProcs: mapUi.showProcs, stageLabel: 'Étape 2'
      });
      allBounds = allBounds.concat(b2);
    }

    if (fitView) {
      if (allBounds.length >= 2) fullMap.fitBounds(allBounds, { padding: [45, 45], maxZoom: 11 });
      else if (allBounds.length === 1) fullMap.setView(allBounds[0], 8);
      else fullMap.setView([46.2, 2.5], 6);
    }
    drawIfrAirwaysOverlay(fullMap, fullIfrGroup, dbPoints, true);
    drawNearbyPoints(dbPoints);
  }

  function openFullMap(navComputed, dbPoints, focusStage = 1) {
    mapUi.isOpen = true;
    mapUi.focusStage = focusStage;

    let overlay = document.getElementById('map-fullscreen-overlay');
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'map-fullscreen-overlay';
      overlay.className = 'map-fs-overlay';
      document.body.appendChild(overlay);
    }

    overlay.innerHTML = `
      <div class="map-fs-bar">
        <div class="flex-row" style="gap:6px;">
          <strong style="font-size:13.5px;color:#fff;white-space:nowrap;">🗺 Fond :</strong>
          <select id="map-basemap-select" class="map-fs-select" aria-label="Choisir le fond de carte">
            ${BASEMAPS.map(b => `<option value="${b.id}" ${mapUi.basemap === b.id ? 'selected' : ''}>${b.label}</option>`).join('')}
          </select>
          <div class="regime-toggle map-quick-chips">
            <button type="button" class="${mapUi.basemap === 'oaci' ? 'active' : ''}" data-map-layer="oaci" title="OACI-VFR 1:500 000">1/500k</button>
            <button type="button" class="${mapUi.basemap === 'ign1m' ? 'active' : ''}" data-map-layer="ign1m" title="IGN 1:1 000 000">1/1M</button>
            <button type="button" class="${mapUi.basemap === 'routier' ? 'active' : ''}" data-map-layer="routier" title="Carte Routière IGN">Routier</button>
            <button type="button" class="${mapUi.basemap === 'ofm' ? 'active' : ''}" data-map-layer="ofm" title="OpenFlightMaps Europe VFR">OFM</button>
          </div>
        </div>
        <div class="flex-row" style="gap:5px;">
          <button type="button" class="tb-btn ${mapUi.showIfrRoutes ? 'map-toggle-on' : ''}" data-map-toggle="showIfrRoutes" style="border-color:#38bdf8;" title="Afficher les 289 Routes IFR / Airways SIA (100 % hors-ligne)">✈ Routes IFR</button>
          <button type="button" class="tb-btn ${mapUi.showVfrZones ? 'map-toggle-on' : ''}" data-map-toggle="showVfrZones" style="border-color:#fbbf24;" title="Superposer les espaces &amp; routes VFR (OFM Aero) sur le fond choisi">🌐 Zones VFR</button>
          <button type="button" class="tb-btn ${mapUi.showE1 ? 'map-toggle-on' : ''}" data-map-toggle="showE1" style="border-color:#60a5fa;">━ Ét.1</button>
          <button type="button" class="tb-btn ${mapUi.showE2 ? 'map-toggle-on' : ''}" data-map-toggle="showE2" style="border-color:#4ade80;">━ Ét.2</button>
          <button type="button" class="tb-btn ${mapUi.showProcs ? 'map-toggle-on' : ''}" data-map-toggle="showProcs" style="border-color:#e879f9;">┄ Proc.</button>
          <button type="button" class="tb-btn ${mapUi.showNearby ? 'map-toggle-on' : ''}" data-map-toggle="showNearby">📍 AD</button>
          <button type="button" class="tb-btn" data-map-cmd="fit" title="Recadrer sur l'itinéraire">🎯 Route</button>
          <button type="button" class="tb-btn" data-map-cmd="france" title="Vue France entière">🇫🇷</button>
          <button type="button" class="tb-btn" style="background:#dc2626;border-color:#ef4444;" data-map-cmd="close">✕ Fermer</button>
        </div>
      </div>
      <div id="map-fs-canvas" class="map-fs-canvas"></div>
      <div class="map-fs-legend">
        <span><i style="background:#1d4ed8;"></i> Ét.1</span>
        <span><i style="background:#ea580c;border-style:dashed;"></i> Dgmt 1</span>
        <span><i style="background:#15803d;"></i> Ét.2</span>
        <span><i style="background:#d97706;border-style:dashed;"></i> Dgmt 2</span>
        <span><i style="background:#7c3aed;border-style:dashed;"></i> SID</span>
        <span><i style="background:#0891b2;border-style:dashed;"></i> STAR</span>
        <span><i style="background:#db2777;"></i> Percée</span>
        <span><i style="background:#0369a1;"></i> Airways IFR</span>
        <span style="margin-left:auto;opacity:.8;">IGN · SIA ENR 3.2 · OFM • Hors-ligne intégré</span>
      </div>
    `;

    overlay.classList.remove('hidden');

    if (fullMap) {
      try { fullMap.remove(); } catch (e) { /* ignore */ }
      fullMap = null;
    }

    const canvas = document.getElementById('map-fs-canvas');
    fullMap = L.map(canvas, { zoomControl: true });
    fullOfflineGroup = addOfflineVectorBase(fullMap);
    applyFullBasemap();
    fullIfrGroup = L.layerGroup().addTo(fullMap);
    fullRouteGroup = L.layerGroup().addTo(fullMap);
    fullNearbyGroup = L.layerGroup().addTo(fullMap);

    refreshFullRoutes(navComputed, dbPoints, true);
    fullMap.on('moveend zoomend', () => {
      drawIfrAirwaysOverlay(fullMap, fullIfrGroup, dbPoints, true);
      drawNearbyPoints(dbPoints);
    });

    const syncBasemapUi = (newId) => {
      mapUi.basemap = newId;
      localStorage.setItem('log_perfos_basemap', mapUi.basemap);
      const sel = document.getElementById('map-basemap-select');
      if (sel) sel.value = mapUi.basemap;
      overlay.querySelectorAll('[data-map-layer]').forEach(b => b.classList.toggle('active', b.dataset.mapLayer === mapUi.basemap));
      applyFullBasemap();
    };

    const bmSelect = document.getElementById('map-basemap-select');
    if (bmSelect) {
      bmSelect.addEventListener('change', () => syncBasemapUi(bmSelect.value));
    }

    overlay.querySelectorAll('[data-map-layer]').forEach(btn => {
      btn.addEventListener('click', () => syncBasemapUi(btn.dataset.mapLayer));
    });

    overlay.querySelectorAll('[data-map-toggle]').forEach(btn => {
      btn.addEventListener('click', () => {
        const k = btn.dataset.mapToggle;
        mapUi[k] = !mapUi[k];
        if (k === 'showIfrRoutes') localStorage.setItem('log_perfos_map_ifr', mapUi[k] ? '1' : '0');
        if (k === 'showVfrZones') localStorage.setItem('log_perfos_map_vfr', mapUi[k] ? '1' : '0');
        btn.classList.toggle('map-toggle-on', mapUi[k]);
        if (k === 'showVfrZones') {
          applyVfrOverlay();
        } else {
          refreshFullRoutes(navComputed, dbPoints, false);
        }
      });
    });

    overlay.querySelectorAll('[data-map-cmd]').forEach(btn => {
      btn.addEventListener('click', () => {
        const cmd = btn.dataset.mapCmd;
        if (cmd === 'close') closeFullMap();
        else if (cmd === 'fit') refreshFullRoutes(navComputed, dbPoints, true);
        else if (cmd === 'france') fullMap.setView([46.2, 2.8], 6);
      });
    });
  }

  function closeFullMap() {
    mapUi.isOpen = false;
    const overlay = document.getElementById('map-fullscreen-overlay');
    if (overlay) overlay.classList.add('hidden');
    window.dispatchEvent(new CustomEvent('flightmap-closed'));
  }

  global.FlightMap = {
    BASEMAPS,
    mountMiniMap,
    openFullMap,
    closeFullMap,
    refreshFullRoutes,
    mapUi
  };
})(window);
