/* ==========================================================================
   map.js — Cartographie 100 % Aéronautique France + Corse + Frontaliers
   Fonds aéronautiques sélectionnables (zéro carte routière voiture !) :
     1. OACI 1/500k       : IGN/SIA officielle OACI-VFR 1:500 000
     2. OFM VFR Eur.      : OpenFlightMaps VFR Europe (FR + pays frontaliers)
     3. Routier IFR Inf.  : Carte croisière IFR Espace Inférieur (<=FL195, 100 % hors-ligne!)
                            Airways SIA ENR 3.2 + points RNAV + VOR/NDB + AD IFR
     4. Routier IFR Sup.  : Carte croisière IFR Espace Supérieur (>FL195, 100 % hors-ligne!)
     5. 1/1M Aéro         : Vue macro 1:1 000 000 (relief estompé + Zones VFR + Airways + Balises)
     6. Relief Montagne   : OpenTopoMap (Alpes / Pyrénées / Corse)
     7. Satellite IGN HR  : Photo aérienne HD (repérage terrains / DZ / hélistations)
   Surcouches indépendantes : ✈ Airways IFR, 🌐 Zones VFR, Ét.1, Ét.2, Proc. (SID/STAR/Percée), AD/Balises
   ========================================================================== */

(function (global) {
  'use strict';

  const OFFLINE_POLYGONS = [
    // France métropolitaine
    [[51.09,2.54],[50.95,1.85],[50.08,1.38],[49.50,0.10],[49.68,-1.94],[48.64,-2.02],[48.45,-4.77],[47.74,-4.35],[47.25,-2.52],[46.16,-1.15],[45.58,-1.10],[43.38,-1.78],[42.80,0.00],[42.43,3.17],[43.30,3.50],[43.30,5.37],[43.08,6.15],[43.78,7.50],[44.85,6.75],[45.88,6.86],[46.20,6.15],[46.40,6.80],[47.56,7.56],[48.97,8.23],[49.47,6.37],[50.00,4.85],[50.79,3.15],[51.09,2.54]],
    // Corse
    [[43.00,9.40],[42.65,9.45],[41.90,9.40],[41.38,9.20],[41.55,8.85],[41.92,8.74],[42.30,8.55],[42.57,8.75],[42.70,9.28],[43.00,9.40]]
  ];

  // Simplified bordering coastlines/borders for clean IFR Routier context (BE, DE, CH, IT, ES, UK South)
  const BORDER_LINES = [
    // UK South coast
    [[50.10,-5.50],[50.35,-4.15],[50.70,-2.00],[50.82,-0.15],[51.12,1.32],[51.40,1.45]],
    // Belgium / Netherlands / Germany coast
    [[51.09,2.54],[51.35,3.35],[51.95,4.10],[52.50,4.60]],
    // Spain Mediterranean & Atlantic north
    [[42.43,3.17],[41.38,2.18],[40.70,0.85],[39.50,-0.35]],
    [[43.38,-1.78],[43.45,-3.80],[43.55,-5.60]],
    // Italy NW coast
    [[43.78,7.50],[44.40,8.93],[44.05,9.85],[43.55,10.30],[42.40,11.15],[41.80,12.25]]
  ];

  const BASEMAPS = [
    { id: 'oaci', label: 'OACI 1/500k (SIA/IGN)' },
    { id: 'aero1m', label: '1/1M Aéro (VFR + IFR)' },
    { id: 'ifr_low', label: 'Routier IFR Inf. (≤FL195 · Hors-ligne)' },
    { id: 'ifr_high', label: 'Routier IFR Sup. (>FL195 · Hors-ligne)' },
    { id: 'ofm', label: 'OFM VFR Europe (Frontaliers)' },
    { id: 'topo', label: 'Relief Montagne (Topo)' },
    { id: 'sat', label: 'Satellite IGN HR (DZ/AD)' }
  ];

  const VALID_BASEMAPS = new Set(BASEMAPS.map(b => b.id));

  let miniMap = null;
  let fullMap = null;
  let fullTileLayer = null;
  let fullVfrOverlay = null;
  let fullIfrGroup = null;
  let fullOfflineGroup = null;
  let fullRouteGroup = null;
  let fullNearbyGroup = null;

  function loadInitialBasemap() {
    const saved = localStorage.getItem('log_perfos_basemap') || 'oaci';
    return VALID_BASEMAPS.has(saved) ? saved : 'oaci';
  }

  const mapUi = {
    isOpen: false,
    basemap: loadInitialBasemap(),
    showE1: true,
    showE2: true,
    showProcs: true,
    showIfrRoutes: localStorage.getItem('log_perfos_map_ifr') === '1',
    showVfrZones: localStorage.getItem('log_perfos_map_vfr') === '1',
    showNearby: false,
    focusStage: 1
  };

  function fmtCoordHtml(lat, lon) {
    if (!isValidLatLon(lat, lon)) return '';
    const dms = (global.NavEngine && global.NavEngine.formatDMSPretty)
      ? `${global.NavEngine.formatDMSPretty(lat, false)} &nbsp; ${global.NavEngine.formatDMSPretty(lon, true)}`
      : `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
    return `<div style="font-family:monospace;font-size:11px;color:#0f172a;background:#f1f5f9;padding:2px 5px;border-radius:4px;margin:3px 0;">
      <b>${dms}</b><br><span style="color:#64748b;font-size:10px;">${lat.toFixed(5)}°, ${lon.toFixed(5)}°</span>
    </div>`;
  }

  function isValidLatLon(lat, lon) {
    return typeof lat === 'number' && typeof lon === 'number' &&
      Number.isFinite(lat) && Number.isFinite(lon) &&
      lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180;
  }

  function isRoutierMode(bm) {
    return bm === 'ifr_low' || bm === 'ifr_high';
  }

  function createTileLayer(kind) {
    if (!global.L) return null;
    if (kind === 'oaci') {
      return L.tileLayer(
        'https://data.geopf.fr/private/wmts?SERVICE=WMTS&VERSION=1.0.0&REQUEST=GetTile' +
        '&apikey=ign_scan_ws&LAYER=GEOGRAPHICALGRIDSYSTEMS.MAPS.SCAN-OACI&STYLE=normal' +
        '&FORMAT=image/jpeg&TILEMATRIXSET=PM&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}',
        {
          minZoom: 5, minNativeZoom: 6, maxZoom: 13, maxNativeZoom: 11,
          attribution: '© IGN / SIA — OACI-VFR 1:500 000'
        }
      );
    }
    if (kind === 'aero1m') {
      // Vue aéronautique 1:1 000 000 : fond relief OpenFlightMaps estompé + surcouche Aero VFR + Airways IFR !
      return L.layerGroup([
        L.tileLayer('https://nwy-tiles-api.prod.newaydata.com/tiles/{z}/{x}/{y}.jpg?path=latest/base/latest', {
          minZoom: 5, minNativeZoom: 7, maxZoom: 12, maxNativeZoom: 10, opacity: 0.72,
          attribution: '1:1M Aéro © openflightmaps.org + SIA ENR 3.2'
        }),
        L.tileLayer('https://nwy-tiles-api.prod.newaydata.com/tiles/{z}/{x}/{y}.png?path=latest/aero/latest', {
          minZoom: 5, minNativeZoom: 7, maxZoom: 12, maxNativeZoom: 10, opacity: 0.95
        })
      ]);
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
        attribution: '© OpenTopoMap'
      });
    }
    if (kind === 'sat') {
      return L.tileLayer(
        'https://data.geopf.fr/wmts?SERVICE=WMTS&VERSION=1.0.0&REQUEST=GetTile' +
        '&LAYER=HR.ORTHOIMAGERY.ORTHOPHOTOS&STYLE=normal&FORMAT=image/jpeg' +
        '&TILEMATRIXSET=PM_6_19&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}',
        {
          minZoom: 5, minNativeZoom: 6, maxZoom: 18, maxNativeZoom: 18,
          attribution: '© IGN Géoplateforme — BD ORTHO HR'
        }
      );
    }
    // ifr_low & ifr_high use the crisp offline Jeppesen/SIA vector aeronautical basemap!
    return null;
  }

  function createVfrAeroOverlay() {
    if (!global.L) return null;
    return L.tileLayer('https://nwy-tiles-api.prod.newaydata.com/tiles/{z}/{x}/{y}.png?path=latest/aero/latest', {
      minZoom: 5, minNativeZoom: 7, maxZoom: 14, maxNativeZoom: 12, opacity: 0.92, zIndex: 350,
      attribution: 'Espaces VFR © openflightmaps.org'
    });
  }

  function addOfflineVectorBase(map) {
    if (!map.getPane('offlineBasePane')) {
      const pane = map.createPane('offlineBasePane');
      pane.style.zIndex = 150; // Strictly BELOW tilePane (200) so real OACI/OFM/Sat tiles are NEVER veiled!
      pane.style.pointerEvents = 'none';
    }
    const grp = L.layerGroup();
    // 1-degree aviation graticule (France + Corse + bordering FIRs)
    for (let lat = 40; lat <= 52; lat += 1) {
      L.polyline([[lat, -6], [lat, 13]], {
        pane: 'offlineBasePane',
        color: '#94a3b8', weight: lat % 2 === 0 ? 0.7 : 0.4, opacity: lat % 2 === 0 ? 0.45 : 0.25,
        dashArray: '3 4', interactive: false
      }).addTo(grp);
    }
    for (let lon = -6; lon <= 12; lon += 1) {
      L.polyline([[39, lon], [53, lon]], {
        pane: 'offlineBasePane',
        color: '#94a3b8', weight: lon % 2 === 0 ? 0.7 : 0.4, opacity: lon % 2 === 0 ? 0.45 : 0.25,
        dashArray: '3 4', interactive: false
      }).addTo(grp);
    }
    BORDER_LINES.forEach(line => {
      L.polyline(line, { pane: 'offlineBasePane', color: '#94a3b8', weight: 1.3, opacity: 0.7, interactive: false }).addTo(grp);
    });
    OFFLINE_POLYGONS.forEach(poly => {
      L.polygon(poly, {
        pane: 'offlineBasePane',
        color: '#475569', weight: 1.6, fillColor: '#f8fafc', fillOpacity: 0.94, interactive: false
      }).addTo(grp);
    });
    grp.addTo(map);
    return grp;
  }

  // -------------------------------------------------------------------------
  // 100 % OFFLINE ROUTIER IFR (SIA ENR 3.2 Airways + RNAV △ + VOR/NDB + AD)
  // -------------------------------------------------------------------------
  function buildPtsLookup(dbPoints) {
    const map = Object.create(null);
    if (Array.isArray(dbPoints)) {
      for (let i = 0; i < dbPoints.length; i++) {
        const p = dbPoints[i];
        if (p && p[0] && isValidLatLon(p[3], p[4])) {
          map[String(p[0]).toUpperCase()] = { lat: p[3], lon: p[4], type: p[2] || '', desc: p[1] || '', alt: p[5], freq: p[7] || '', dme: p[8] || '' };
        }
      }
    }
    const awy = global.APP_AIRWAYS;
    if (awy && awy.pts) {
      Object.keys(awy.pts).forEach(k => {
        const ll = awy.pts[k];
        if (Array.isArray(ll) && isValidLatLon(ll[0], ll[1]) && !map[k]) {
          map[k] = { lat: ll[0], lon: ll[1], type: 'RNAV', desc: 'ENR 3.2', alt: null, freq: '', dme: '' };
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

  function drawIfrAirwaysOverlay(targetMap, targetGroup, dbPoints, interactive, basemapId) {
    if (!targetMap || !targetGroup || !targetMap._loaded) return;
    targetGroup.clearLayers();

    const bm = basemapId || mapUi.basemap;
    const isLowRoutier = bm === 'ifr_low';
    const isHighRoutier = bm === 'ifr_high';
    const isAero1m = bm === 'aero1m';
    const enabled = isLowRoutier || isHighRoutier || isAero1m || mapUi.showIfrRoutes;
    if (!enabled) return;

    const awy = global.APP_AIRWAYS;
    if (!awy || !Array.isArray(awy.edges)) return;

    const z = targetMap.getZoom();
    const b = targetMap.getBounds().pad(0.15);
    const s = b.getSouth(), n = b.getNorth(), w = b.getWest(), e = b.getEast();
    const ptMap = buildPtsLookup(dbPoints);

    const labeledAirways = new Set();
    const airwayNodes = new Set();
    let drawn = 0;

    for (let i = 0; i < awy.edges.length; i++) {
      const [name, u, v, dist, lowFt, highFt, dir] = awy.edges[i];
      // Filter by altitude band in Routier Inf / Routier Sup / 1/1M Aéro!
      if ((isLowRoutier || isAero1m) && lowFt >= 19500) continue;
      if (isHighRoutier && highFt <= 19500) continue;

      const p1 = ptMap[u], p2 = ptMap[v];
      if (!p1 || !p2) continue;
      if (Math.max(p1.lat, p2.lat) < s || Math.min(p1.lat, p2.lat) > n ||
          Math.max(p1.lon, p2.lon) < w || Math.min(p1.lon, p2.lon) > e) continue;

      const isUpperOnly = lowFt >= 19500;
      const col = isHighRoutier ? '#4338ca' : (isUpperOnly ? '#4f46e5' : '#0369a1');
      const pl = L.polyline([[p1.lat, p1.lon], [p2.lat, p2.lon]], {
        color: col,
        weight: interactive ? ((isLowRoutier || isHighRoutier) ? 2.1 : (z >= 8 ? 1.8 : 1.3)) : 1.1,
        opacity: (isLowRoutier || isHighRoutier) ? 0.88 : (isUpperOnly ? 0.55 : 0.78),
        dashArray: (isUpperOnly && !isHighRoutier) ? '5 4' : null,
        interactive
      }).addTo(targetGroup);

      airwayNodes.add(u);
      airwayNodes.add(v);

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

        // Airway designator pill + MEA in Routier IFR modes!
        if (z >= 7 && !labeledAirways.has(name) && drawn < 260) {
          const midLat = (p1.lat + p2.lat) / 2;
          const midLon = (p1.lon + p2.lon) / 2;
          if (midLat >= s && midLat <= n && midLon >= w && midLon <= e) {
            labeledAirways.add(name);
            const meaTag = (isLowRoutier || isHighRoutier) && z >= 8 ? ` <small style="opacity:.75;">${fmtFl(lowFt)}</small>` : '';
            L.marker([midLat, midLon], {
              interactive: false,
              icon: L.divIcon({
                className: 'map-awy-badge',
                html: `<span style="border-color:${col};color:${col};">${name}${meaTag}</span>`,
                iconSize: null
              })
            }).addTo(targetGroup);
          }
        }
      }
      drawn++;
    }

    // In dedicated Routier IFR modes (Inférieur / Supérieur), render authentic RNAV △ fixes, VOR/NDB navaids & IFR airfields!
    if ((isLowRoutier || isHighRoutier) && interactive && z >= 7) {
      let nodeCount = 0;
      airwayNodes.forEach(code => {
        if (nodeCount > 180) return;
        const p = ptMap[code];
        if (!p || p.lat < s || p.lat > n || p.lon < w || p.lon > e) return;
        const isNav = p.type === 'Balise' || !!p.freq;
        const col = isNav ? '#6d28d9' : '#0f172a';
        const m = L.circleMarker([p.lat, p.lon], {
          radius: isNav ? 4.5 : 2.8,
          color: '#ffffff',
          weight: 1.2,
          fillColor: col,
          fillOpacity: 0.95
        }).addTo(targetGroup);

        if (z >= 8 || isNav) {
          const lbl = isNav && p.freq ? `${code} ${p.freq}` : code;
          m.bindTooltip(lbl, {
            permanent: z >= 9 || (isNav && z >= 8),
            direction: 'right',
            offset: [5, 0],
            className: isNav ? 'map-ifr-nav-tip' : 'map-ifr-wpt-tip'
          });
        }
        m.bindPopup(`
          <div style="font-size:12px;line-height:1.35;">
            <strong style="color:${col};">${code}</strong> <span style="color:#64748b;">(${p.type || 'RNAV'})</span><br>
            ${p.desc ? p.desc + '<br>' : ''}
            ${p.freq ? `<span style="color:#1d4ed8;font-family:monospace;">${p.freq}${p.dme ? ' / ' + p.dme : ''}</span><br>` : ''}
            <div style="display:flex;gap:4px;margin-top:5px;">
              <button type="button" class="btn btn-sm btn-primary" style="min-height:26px;font-size:11px;" data-action="map-add-pt" data-stage="etape1" data-code="${code}">+ Ét.1</button>
              <button type="button" class="btn btn-sm btn-success" style="min-height:26px;font-size:11px;" data-action="map-add-pt" data-stage="etape2" data-code="${code}">+ Ét.2</button>
            </div>
          </div>
        `);
        nodeCount++;
      });

      // Also plot IFR Aerodromes (those in procedures DB + main LFxx ADs) on Routier IFR
      const ifrAds = (global.APP_PROCEDURES && global.APP_PROCEDURES.ads) || {};
      let adCount = 0;
      Object.keys(ifrAds).forEach(icao => {
        if (adCount > 80) return;
        const p = ptMap[icao];
        if (!p || p.lat < s || p.lat > n || p.lon < w || p.lon > e) return;
        const am = L.circleMarker([p.lat, p.lon], {
          radius: 4.5, color: '#0369a1', weight: 2, fillColor: '#ffffff', fillOpacity: 1
        }).addTo(targetGroup);
        am.bindTooltip(icao, { permanent: z >= 8, direction: 'bottom', offset: [0, 4], className: 'map-ifr-ad-tip' });
        am.bindPopup(`
          <div style="font-size:12px;line-height:1.35;">
            <strong>${icao}</strong> — ${p.desc || 'Aérodrome IFR'}<br>
            ${fmtCoordHtml(p.lat, p.lon)}
            ${p.alt != null ? `Alt : <b>${p.alt} ft</b> • ` : ''}Procédures IFR : <b>${ifrAds[icao].length}</b>
            <div style="display:flex;gap:4px;margin-top:5px;flex-wrap:wrap;">
              <button type="button" class="btn btn-sm btn-danger" style="min-height:26px;font-size:11px;" data-action="gnss-direct-to" data-code="${icao}" data-lat="${p.lat}" data-lon="${p.lon}">D→ GO TO</button>
              <button type="button" class="btn btn-sm" style="min-height:26px;font-size:11px;" data-action="edit-point-coord" data-code="${icao}" data-lat="${p.lat}" data-lon="${p.lon}">✏ Coord.</button>
              <button type="button" class="btn btn-sm btn-primary" style="min-height:26px;font-size:11px;" data-action="map-add-pt" data-stage="etape1" data-code="${icao}">+ Ét.1</button>
              <button type="button" class="btn btn-sm btn-success" style="min-height:26px;font-size:11px;" data-action="map-add-pt" data-stage="etape2" data-code="${icao}">+ Ét.2</button>
            </div>
          </div>
        `);
        adCount++;
      });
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

    const procs = navStage && navStage.procedures;
    const procsVisible = !!(opts.showProcs !== false && procs);
    const hasDepProc = !!(procsVisible && procs.dep && procs.dep.mainLatLngs && procs.dep.mainLatLngs.length >= 2);
    const hasArrProc = !!(procsVisible && (
      (procs.star && procs.star.mainLatLngs && procs.star.mainLatLngs.length >= 2) ||
      (procs.iap && procs.iap.mainLatLngs && procs.iap.mainLatLngs.length >= 2)
    ));

    if (mainPts.length >= 2) {
      for (let i = 0; i < mainPts.length - 1; i++) {
        const pA = mainPts[i];
        const pB = mainPts[i + 1];
        const isDepLeg = (i === 0 && hasDepProc);
        const isArrLeg = (i === mainPts.length - 2 && hasArrProc);

        if (isDepLeg) {
          // SID replaces the direct departure leg: only draw a clean join if SID ends before pB!
          const sidEnd = procs.dep.mainLatLngs[procs.dep.mainLatLngs.length - 1];
          if (!procs.dep.matchedJoin && sidEnd && L.latLng(sidEnd).distanceTo([pB.info.lat, pB.info.lon]) > 500) {
            L.polyline([sidEnd, [pB.info.lat, pB.info.lon]], {
              color: colorMain, weight: interactive ? 3.5 : 2.5, opacity: 0.88, dashArray: '6 5'
            }).addTo(grp);
          }
          continue;
        }
        if (isArrLeg) {
          // STAR / Percée replaces the direct arrival leg to destination: only draw a clean join if entry fix != pA!
          const firstArr = (procs.star && procs.star.mainLatLngs && procs.star.mainLatLngs.length >= 2) ? procs.star : procs.iap;
          const arrStart = firstArr && firstArr.mainLatLngs[0];
          if (firstArr && !firstArr.matchedJoin && arrStart && L.latLng([pA.info.lat, pA.info.lon]).distanceTo(arrStart) > 500) {
            L.polyline([[pA.info.lat, pA.info.lon], arrStart], {
              color: colorMain, weight: interactive ? 3.5 : 2.5, opacity: 0.88, dashArray: '6 5'
            }).addTo(grp);
          }
          continue;
        }

        L.polyline([[pA.info.lat, pA.info.lon], [pB.info.lat, pB.info.lon]], {
          color: colorMain, weight: interactive ? 4 : 3, opacity: 0.92
        }).addTo(grp);

        if (showLegLabels) {
          const seg = navStage.main.segments[pA.idx];
          if (!seg || !seg.valid) continue;
          const midLat = (pA.info.lat + pB.info.lat) / 2;
          const midLon = (pA.info.lon + pB.info.lon) / 2;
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
    if (procsVisible) {
      const routeCodes = new Set([
        ...mainPts.map(p => String(p.code || '').toUpperCase()),
        ...dgmtPts.map(p => String(p.code || '').toUpperCase())
      ]);
      const procLabeled = new Set();

      if (procs.starToIapLink && procs.starToIapLink.length === 2) {
        L.polyline(procs.starToIapLink, {
          color: '#9333ea', weight: interactive ? 2.2 : 1.5, opacity: 0.78, dashArray: '4 6', interactive: false
        }).addTo(grp);
      }

      [
        { item: procs.dep, col: '#7c3aed', dash: '10 5', tag: 'SID', cls: 'map-proc-sid', pKey: (opts.stageKey || 'etape1') + '_dep' },
        { item: procs.star, col: '#0891b2', dash: '12 5', tag: 'STAR', cls: 'map-proc-star', pKey: (opts.stageKey || 'etape1') + '_star' },
        { item: procs.iap, col: '#db2777', dash: null, tag: 'PERCÉE', cls: 'map-proc-iap', pKey: (opts.stageKey || 'etape1') + '_iap' }
      ].forEach(({ item, col, dash, tag, cls, pKey }) => {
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
                <div style="margin-top:6px;">
                  <button type="button" class="btn btn-sm btn-primary" style="min-height:28px;font-size:11px;" data-action="open-proc-plate" data-key="${pKey}">📄 Ouvrir la fiche</button>
                </div>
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
          let lblIdx = 0;
          item.markers.forEach(mk => {
            const pm = L.circleMarker([mk.lat, mk.lon], {
              radius: interactive ? 4.8 : 2.8, color: '#ffffff', weight: 1.5, fillColor: col, fillOpacity: 1
            }).addTo(grp);
            if (interactive) {
              const codeUp = String(mk.code || '').toUpperCase();
              const alreadyOnRoute = routeCodes.has(codeUp);
              const alreadyProcLabeled = procLabeled.has(codeUp);
              if (codeUp && !alreadyOnRoute && !alreadyProcLabeled) {
                procLabeled.add(codeUp);
                const dir = (lblIdx % 2 === 0) ? 'right' : 'left';
                const off = (dir === 'right') ? [7, 0] : [-7, 0];
                lblIdx++;
                const lblHtml = mk.altStr
                  ? `${mk.code} <span class="map-proc-alt">${mk.altStr}</span>`
                  : mk.code;
                pm.bindTooltip(lblHtml, {
                  permanent: true,
                  direction: dir,
                  offset: off,
                  className: `map-proc-tip ${cls}`
                });
              }
              pm.bindPopup(`
                <div style="font-size:12px;line-height:1.35;">
                  <strong style="color:${col};">${mk.code}</strong> <span style="color:#64748b;">(${mk.roleTag} • ${item.proc.n})</span><br>
                  ${fmtCoordHtml(mk.lat, mk.lon)}
                  ${mk.mag != null ? `Rm : <b>${String(mk.mag).padStart(3, '0')}°</b>` : ''}
                  ${mk.dist != null ? ` • Dist : <b>${mk.dist} Nm</b>` : ''}
                  ${mk.altStr ? `<br>Alt : <b>${mk.altStr}</b>` : ''}
                  ${mk.vert ? `<br>Pente : <b>${mk.vert}</b>` : ''}
                  <div style="display:flex;gap:4px;margin-top:6px;flex-wrap:wrap;">
                    <button type="button" class="btn btn-sm btn-primary" style="min-height:26px;font-size:11px;" data-action="open-proc-plate" data-key="${pKey}">📄 Fiche</button>
                    <button type="button" class="btn btn-sm" style="min-height:26px;font-size:11px;" data-action="edit-point-coord" data-code="${mk.code}" data-lat="${mk.lat}" data-lon="${mk.lon}">✏ Coord.</button>
                    <button type="button" class="btn btn-sm btn-danger" style="min-height:26px;font-size:11px;" data-action="gnss-direct-to" data-code="${mk.code}" data-lat="${mk.lat}" data-lon="${mk.lon}">D→ GO TO</button>
                  </div>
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
            ${fmtCoordHtml(p.info.lat, p.info.lon)}
            ${p.info.alt != null ? `Alt : <b>${p.info.alt} ft</b> • ` : ''}Déc : <b>${p.info.dec != null ? p.info.dec + '°' : '—'}</b>
            ${p.navaidFreq ? `<br><span style="color:#1d4ed8;font-family:monospace;">${p.navaidFreq} ${p.navaidMorse || ''}</span>` : ''}
            ${tr0Str}
            <div style="display:flex;gap:4px;margin-top:6px;flex-wrap:wrap;">
              <button type="button" class="btn btn-sm btn-danger" style="min-height:26px;font-size:11px;" data-action="gnss-direct-to" data-code="${p.code}" data-lat="${p.info.lat}" data-lon="${p.info.lon}">D→ GO TO</button>
              <button type="button" class="btn btn-sm" style="min-height:26px;font-size:11px;" data-action="edit-point-coord" data-code="${p.code}" data-lat="${p.info.lat}" data-lon="${p.info.lon}">✏ Coord.</button>
            </div>
          </div>
        `);
      }
    };

    mainPts.forEach(p => addWpMarker(p, colorMain, false));
    dgmtPts.slice(1).forEach(p => addWpMarker(p, colorDgmt, true));

    return bounds;
  }

  // =========================================================================
  // 1. MINI-MAP WIDGET
  // =========================================================================
  function mountMiniMap(containerId, navComputed, stageNum, dbPoints) {
    const el = document.getElementById(containerId);
    if (!el || !global.L) return;

    if (miniMap) {
      try { miniMap.remove(); } catch (e) { /* ignore */ }
      miniMap = null;
    }

    el.classList.toggle('map-routier-sea', isRoutierMode(mapUi.basemap));

    miniMap = L.map(el, {
      zoomControl: false, attributionControl: false, dragging: false,
      scrollWheelZoom: false, doubleClickZoom: false, touchZoom: false, boxZoom: false, keyboard: false
    });

    addOfflineVectorBase(miniMap);
    const tile = createTileLayer(mapUi.basemap);
    if (tile) tile.addTo(miniMap);
    if (mapUi.showVfrZones && mapUi.basemap !== 'ofm' && mapUi.basemap !== 'aero1m') {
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

    drawIfrAirwaysOverlay(miniMap, ifrGrp, dbPoints || global.APP_POINTS || [], false, mapUi.basemap);
  }

  // =========================================================================
  // 2. FULL-SCREEN EXPANDABLE AERONAUTICAL MAP MODAL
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
          ${fmtCoordHtml(lat, lon)}
          ${p[5] != null ? 'Alt: <b>' + p[5] + ' ft</b> • ' : ''}Déc: ${p[6] != null ? p[6] + '°' : '—'}
          ${p[7] ? `<br><span style="color:#1d4ed8;font-family:monospace;">${p[7]}${p[8] ? ' / ' + p[8] : ''}</span>` : ''}
          <div style="display:flex;gap:4px;margin-top:6px;flex-wrap:wrap;">
            <button type="button" class="btn btn-sm btn-danger" style="min-height:28px;font-size:11px;" data-action="gnss-direct-to" data-code="${p[0]}" data-lat="${lat}" data-lon="${lon}">D→ GO TO</button>
            <button type="button" class="btn btn-sm" style="min-height:28px;font-size:11px;" data-action="edit-point-coord" data-code="${p[0]}" data-lat="${lat}" data-lon="${lon}">✏ Coord.</button>
            <button type="button" class="btn btn-sm btn-primary" style="min-height:28px;font-size:11px;" data-action="map-add-pt" data-stage="etape1" data-code="${p[0]}">+ Étape 1</button>
            <button type="button" class="btn btn-sm btn-success" style="min-height:28px;font-size:11px;" data-action="map-add-pt" data-stage="etape2" data-code="${p[0]}">+ Étape 2</button>
          </div>
        </div>
      `);
      count++;
    }
  }

  function applyFullBasemap(dbPoints) {
    if (!fullMap) return;
    const canvas = document.getElementById('map-fs-canvas');
    if (canvas) canvas.classList.toggle('map-routier-sea', isRoutierMode(mapUi.basemap));

    if (fullTileLayer) {
      fullMap.removeLayer(fullTileLayer);
      fullTileLayer = null;
    }
    fullTileLayer = createTileLayer(mapUi.basemap);
    if (fullTileLayer) fullTileLayer.addTo(fullMap);

    applyVfrOverlay();
    if (dbPoints) drawIfrAirwaysOverlay(fullMap, fullIfrGroup, dbPoints, true, mapUi.basemap);
  }

  function applyVfrOverlay() {
    if (!fullMap) return;
    if (fullVfrOverlay) {
      fullMap.removeLayer(fullVfrOverlay);
      fullVfrOverlay = null;
    }
    if (mapUi.showVfrZones && mapUi.basemap !== 'ofm' && mapUi.basemap !== 'aero1m') {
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
        colorMain: '#1d4ed8', colorDgmt: '#ea580c', interactive: true, showLegLabels: true, showProcs: mapUi.showProcs, stageLabel: 'Étape 1', stageKey: 'etape1'
      });
      allBounds = allBounds.concat(b1);
    }
    if (mapUi.showE2 && navComputed.etape2) {
      const b2 = drawStageOnGroup(fullRouteGroup, navComputed.etape2, navComputed.unit, {
        colorMain: '#15803d', colorDgmt: '#d97706', interactive: true, showLegLabels: true, showProcs: mapUi.showProcs, stageLabel: 'Étape 2', stageKey: 'etape2'
      });
      allBounds = allBounds.concat(b2);
    }

    if (fitView) {
      if (allBounds.length >= 2) fullMap.fitBounds(allBounds, { padding: [45, 45], maxZoom: 11 });
      else if (allBounds.length === 1) fullMap.setView(allBounds[0], 8);
      else fullMap.setView([46.2, 2.5], 6);
    }
    drawIfrAirwaysOverlay(fullMap, fullIfrGroup, dbPoints, true, mapUi.basemap);
    drawNearbyPoints(dbPoints);
  }

  function getSiaEnr6Urls() {
    const awyMeta = global.APP_AIRWAYS && global.APP_AIRWAYS.meta;
    const iso = (awyMeta && awyMeta.validFrom) || '2026-11-26';
    const d = new Date(iso + 'T00:00:00Z');
    const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
    const dd = String(d.getUTCDate()).padStart(2, '0');
    const mmm = months[d.getUTCMonth()];
    const yyyy = d.getUTCFullYear();
    const base = `https://www.sia.aviation-civile.gouv.fr/media/dvd/eAIP_${dd}_${mmm}_${yyyy}/FRANCE/AIRAC-${iso}/html/eAIP/Documents_AIP/MIA/ENR/`;
    return {
      low: base + 'ENR-6.1/ENR%206.1%20-%20CARTE%20CROISIERE%20ESPACE%20INFERIEUR.pdf',
      high: base + 'ENR-6.2/ENR%206.2%20-%20CARTE%20CROISIERE%20ESPACE%20SUPERIEUR.pdf'
    };
  }

  // =========================================================================
  // 2b. OFFLINE ROUTE TILE PRELOADER (Caches OACI / active basemap into sw.js)
  // =========================================================================
  let preloadAbort = false;

  function lonLatToTile(lon, lat, z) {
    const n = Math.pow(2, z);
    const x = Math.floor(((lon + 180) / 360) * n);
    const latRad = (lat * Math.PI) / 180;
    const y = Math.floor(((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n);
    return [Math.max(0, Math.min(n - 1, x)), Math.max(0, Math.min(n - 1, y))];
  }

  function tileUrlForBasemap(basemapId, z, x, y) {
    if (basemapId === 'oaci' || basemapId === 'ifr_low' || basemapId === 'ifr_high') {
      return 'https://data.geopf.fr/private/wmts?SERVICE=WMTS&VERSION=1.0.0&REQUEST=GetTile' +
        '&apikey=ign_scan_ws&LAYER=GEOGRAPHICALGRIDSYSTEMS.MAPS.SCAN-OACI&STYLE=normal' +
        `&FORMAT=image/jpeg&TILEMATRIXSET=PM&TILEMATRIX=${z}&TILEROW=${y}&TILECOL=${x}`;
    }
    if (basemapId === 'ofm' || basemapId === 'aero1m') {
      return [
        `https://nwy-tiles-api.prod.newaydata.com/tiles/${z}/${x}/${y}.jpg?path=latest/base/latest`,
        `https://nwy-tiles-api.prod.newaydata.com/tiles/${z}/${x}/${y}.png?path=latest/aero/latest`
      ];
    }
    if (basemapId === 'topo') {
      return `https://a.tile.opentopomap.org/${z}/${x}/${y}.png`;
    }
    if (basemapId === 'sat') {
      return 'https://data.geopf.fr/wmts?SERVICE=WMTS&VERSION=1.0.0&REQUEST=GetTile' +
        '&LAYER=ORTHOIMAGERY.ORTHOPHOTOS&STYLE=normal&FORMAT=image/jpeg' +
        `&TILEMATRIXSET=PM&TILEMATRIX=${z}&TILEROW=${y}&TILECOL=${x}`;
    }
    return null;
  }

  function collectCorridorCoords(navComputed) {
    const segs = [];
    const pushChain = pts => {
      for (let i = 0; i < pts.length; i++) {
        segs.push([pts[i][0], pts[i][1]]);
        if (i < pts.length - 1) {
          const steps = 6;
          for (let s = 1; s < steps; s++) {
            const f = s / steps;
            segs.push([pts[i][0] + (pts[i + 1][0] - pts[i][0]) * f, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * f]);
          }
        }
      }
    };
    ['etape1', 'etape2'].forEach(k => {
      const st = navComputed && navComputed[k];
      if (!st) return;
      const { mainPts, dgmtPts } = collectCoords(st);
      pushChain(mainPts.map(p => [p.info.lat, p.info.lon]));
      pushChain(dgmtPts.map(p => [p.info.lat, p.info.lon]));
      if (st.procedures) {
        [st.procedures.dep, st.procedures.star, st.procedures.iap].forEach(pr => {
          if (pr && pr.mainLatLngs) pushChain(pr.mainLatLngs);
        });
      }
    });
    return segs;
  }

  async function preloadRouteTiles(navComputed, barEl) {
    if (!('caches' in window)) {
      if (barEl) {
        barEl.innerHTML = '<span>⚠ Cache hors-ligne disponible uniquement en HTTPS (GitHub Pages).</span><button type="button" class="btn btn-sm" data-preload-close="1">OK</button>';
        barEl.classList.remove('hidden');
      }
      return;
    }
    const pts = collectCorridorCoords(navComputed);
    if (!pts.length) {
      if (barEl) {
        barEl.innerHTML = '<span>⚠ Aucun point de route à pré-charger.</span><button type="button" class="btn btn-sm" data-preload-close="1">OK</button>';
        barEl.classList.remove('hidden');
      }
      return;
    }

    const bm = isRoutierMode(mapUi.basemap) ? 'oaci' : mapUi.basemap;
    const bmLabel = (BASEMAPS.find(b => b.id === bm) || {}).label || 'OACI 1/500k';
    const zoomLevels = (bm === 'oaci') ? [7, 8, 9, 10, 11] : [7, 8, 9, 10];
    const bufLat = 0.20; // ~12 Nm buffer around corridor
    const bufLon = 0.28;
    const MAX_TILES = 420;
    const urlSet = new Set();

    for (const z of zoomLevels) {
      const zUrls = [];
      const seenXY = new Set();
      for (const [lat, lon] of pts) {
        const [x1, y1] = lonLatToTile(lon - bufLon, lat + bufLat, z);
        const [x2, y2] = lonLatToTile(lon + bufLon, lat - bufLat, z);
        for (let x = Math.min(x1, x2); x <= Math.max(x1, x2); x++) {
          for (let y = Math.min(y1, y2); y <= Math.max(y1, y2); y++) {
            const k = `${x}_${y}`;
            if (seenXY.has(k)) continue;
            seenXY.add(k);
            const u = tileUrlForBasemap(bm, z, x, y);
            if (Array.isArray(u)) u.forEach(s => zUrls.push(s));
            else if (u) zUrls.push(u);
          }
        }
      }
      if (urlSet.size + zUrls.length > MAX_TILES && z >= 10) {
        // Cap cleanly while keeping full zooms 7..9 + as much of 10 as fits
        for (const s of zUrls) {
          if (urlSet.size >= MAX_TILES) break;
          urlSet.add(s);
        }
        break;
      }
      zUrls.forEach(s => urlSet.add(s));
    }

    const urls = Array.from(urlSet);
    preloadAbort = false;
    const cache = await caches.open('log-perfos-tiles-v1');
    let done = 0, ok = 0, cachedAlready = 0;

    const updateBar = (finished) => {
      if (!barEl) return;
      barEl.classList.remove('hidden');
      const pct = Math.round((done / Math.max(1, urls.length)) * 100);
      if (finished) {
        barEl.innerHTML = `
          <span>✅ <b>${bmLabel}</b> : ${ok + cachedAlready}/${urls.length} tuiles prêtes hors-ligne (${cachedAlready} déjà en cache)</span>
          <button type="button" class="btn btn-sm btn-primary" data-preload-close="1">OK</button>`;
      } else {
        barEl.innerHTML = `
          <span>📥 Pré-chargement <b>${bmLabel}</b> : ${done}/${urls.length} (${pct}%)</span>
          <div class="tile-preload-track"><div class="tile-preload-fill" style="width:${pct}%;"></div></div>
          <button type="button" class="btn btn-sm btn-danger" data-preload-cancel="1">Annuler</button>`;
      }
    };

    updateBar(false);
    const CONCURRENCY = 6;
    let idx = 0;
    const worker = async () => {
      while (idx < urls.length && !preloadAbort) {
        const u = urls[idx++];
        try {
          const existing = await cache.match(u, { ignoreVary: true });
          if (existing) {
            cachedAlready++;
          } else {
            const resp = await fetch(u, { mode: 'no-cors' });
            if (resp && (resp.ok || resp.type === 'opaque')) {
              await cache.put(u, resp);
              ok++;
            }
          }
        } catch (e) { /* offline or tile unavailable */ }
        done++;
        if (done % 4 === 0 || done === urls.length) updateBar(false);
      }
    };

    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    updateBar(true);
  }

  function renderGnssHudHtml(snap) {
    if (!snap || (!snap.active && snap.status === 'off' && !snap.directTo)) return '';
    const tel = snap.telemetry;
    const f = tel && tel.fix;
    const tgt = (tel && tel.target) || (snap.directTo ? { code: snap.directTo.code, isDirect: true } : null);

    let badgeCls = 'gnss-st-acq';
    let badgeTxt = '📡 ACQUISITION GNSS…';
    if (snap.status === 'locked') {
      badgeCls = 'gnss-st-ok';
      badgeTxt = `📡 GNSS LIVE${f && f.accuracyM ? ' ±' + f.accuracyM + 'm' : ''}`;
    } else if (snap.status === 'sim') {
      badgeCls = 'gnss-st-sim';
      badgeTxt = '🧪 SIMU VOL';
    } else if (snap.status === 'error') {
      badgeCls = 'gnss-st-err';
      badgeTxt = '⚠ GNSS';
    }

    let xtkHtml = '—';
    if (tel && tel.xtkNm != null) {
      const absX = Math.abs(tel.xtkNm).toFixed(1);
      if (tel.xtkSide === 'AXE') xtkHtml = '<span style="color:#4ade80;">SUR AXE</span>';
      else if (tel.xtkSide === 'D') xtkHtml = `<span style="color:#fbbf24;">${absX} Nm D →</span>`;
      else xtkHtml = `<span style="color:#fbbf24;">← G ${absX} Nm</span>`;
    }

    return `
      <div class="gnss-hud-row">
        <div class="gnss-hud-left">
          <span class="gnss-status-pill ${badgeCls}">${badgeTxt}</span>
          ${snap.errorMsg ? `<span class="gnss-err-txt">${snap.errorMsg}</span>` : ''}
          <div class="gnss-metric"><small>Vs</small><strong>${f ? f.speedKt + ' kt' : '—'}</strong></div>
          <div class="gnss-metric"><small>Rm (GNSS)</small><strong>${f && f.trackMag != null ? String(f.trackMag).padStart(3, '0') + '°' : '—'}</strong></div>
          <div class="gnss-metric"><small>Alt GPS</small><strong>${f && f.altFt != null ? f.altFt + ' ft' : '—'}</strong></div>
        </div>

        <div class="gnss-hud-nav">
          <div class="gnss-wpt-box">
            <button type="button" class="gnss-mini-btn" data-gnss-cmd="prev-wp" title="Point précédent">◀</button>
            <div class="gnss-wpt-name">
              <small>${tgt && tgt.isDirect ? 'DIRECT-TO' : 'PROCHAIN WPT'}</small>
              <strong>${tgt ? tgt.code : '—'}</strong>
            </div>
            <button type="button" class="gnss-mini-btn" data-gnss-cmd="next-wp" title="Point suivant">▶</button>
            ${tgt && tgt.isDirect ? `<button type="button" class="gnss-mini-btn" data-gnss-cmd="clear-dto" title="Revenir à la route">✕</button>` : ''}
          </div>
          <div class="gnss-metric"><small>BRG</small><strong>${tel && tel.brgMag != null ? String(tel.brgMag).padStart(3, '0') + '°' : '—'}</strong></div>
          <div class="gnss-metric"><small>DIST</small><strong>${tel && tel.distNm != null ? tel.distNm.toFixed(1) + ' Nm' : '—'}</strong></div>
          <div class="gnss-metric"><small>ETE</small><strong>${tel ? tel.ete : '—'}</strong></div>
          <div class="gnss-metric"><small>XTK</small><strong>${xtkHtml}</strong></div>
        </div>

        <div class="gnss-hud-actions">
          <button type="button" class="tb-btn ${snap.follow ? 'map-toggle-on' : ''}" data-gnss-cmd="follow" title="Centrage auto sur l'hélicoptère">🎯 Suivi</button>
          <button type="button" class="tb-btn ${snap.showTrace ? 'map-toggle-on' : ''}" data-gnss-cmd="trace" title="Afficher/masquer la trace parcourue">〰 ${snap.traceDistNm} Nm</button>
          ${snap.traceCount >= 2 ? `<button type="button" class="tb-btn" data-gnss-cmd="export-gpx" title="Exporter la trace en GPX">⬇ GPX</button>` : ''}
          ${snap.traceCount > 0 ? `<button type="button" class="tb-btn" data-gnss-cmd="clear-trace" title="Effacer la trace">🗑</button>` : ''}
          <button type="button" class="tb-btn ${snap.simActive ? 'map-toggle-on' : ''}" data-gnss-cmd="sim" title="Simuler un vol le long de la route (test au sol)">🧪 Simu</button>
          <button type="button" class="tb-btn" style="background:#991b1b;border-color:#ef4444;" data-gnss-cmd="stop" title="Arrêter le suivi GNSS">⏹</button>
        </div>
      </div>
    `;
  }

  function openFullMap(navComputed, dbPoints, focusStage = 1) {
    mapUi.isOpen = true;
    mapUi.focusStage = focusStage;
    const enr6 = getSiaEnr6Urls();
    const activeProcs = global.ProcPlate ? global.ProcPlate.collectActiveProcedures(navComputed) : [];
    const gnssSnap = global.GnssEngine ? global.GnssEngine.getSnapshot() : null;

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
          <strong style="font-size:13px;color:#fff;white-space:nowrap;">🗺 Carte :</strong>
          <select id="map-basemap-select" class="map-fs-select" aria-label="Choisir la carte aéronautique">
            ${BASEMAPS.map(b => `<option value="${b.id}" ${mapUi.basemap === b.id ? 'selected' : ''}>${b.label}</option>`).join('')}
          </select>
          <div class="regime-toggle map-quick-chips">
            <button type="button" class="${mapUi.basemap === 'oaci' ? 'active' : ''}" data-map-layer="oaci" title="OACI-VFR 1:500 000">OACI 1/500k</button>
            <button type="button" class="${mapUi.basemap === 'aero1m' ? 'active' : ''}" data-map-layer="aero1m" title="Vue 1:1 000 000 VFR + Airways IFR">1/1M Aéro</button>
            <button type="button" class="${mapUi.basemap === 'ifr_low' ? 'active' : ''}" data-map-layer="ifr_low" title="Routier IFR Inférieur ≤FL195 (100% hors-ligne)">Routier Inf.</button>
            <button type="button" class="${mapUi.basemap === 'ifr_high' ? 'active' : ''}" data-map-layer="ifr_high" title="Routier IFR Supérieur >FL195 (100% hors-ligne)">Routier Sup.</button>
          </div>
        </div>
        <div class="flex-row" style="gap:5px;">
          <button type="button" id="btn-map-gnss" class="tb-btn ${gnssSnap && gnssSnap.active ? 'gnss-btn-live' : ''}" data-map-cmd="gnss" style="border-color:#22c55e;" title="Activer le suivi GNSS iPad en temps réel (ou Simulation)">📡 GNSS</button>
          <button type="button" id="btn-map-goto" class="tb-btn ${gnssSnap && gnssSnap.directTo ? 'goto-btn-active' : ''}" data-map-cmd="goto" style="border-color:#f43f5e;" title="GO TO direct vers n'importe quel point (y compris hors Log ou point libre sur la carte)">D→ GO TO</button>
          <button type="button" class="tb-btn" data-map-cmd="preload" style="border-color:#38bdf8;" title="Pré-charger les tuiles de la carte le long de la route pour le vol hors-ligne">📥 Pré-charger</button>
          <button type="button" class="tb-btn ${activeProcs.length ? 'map-toggle-on' : ''}" data-map-cmd="plates" style="border-color:#f472b6;" title="Afficher la fiche de la procédure insérée (SVG hors-ligne + PDF SIA)">📄 Fiches${activeProcs.length ? ' (' + activeProcs.length + ')' : ''}</button>
          <button type="button" class="tb-btn ${mapUi.showIfrRoutes ? 'map-toggle-on' : ''}" data-map-toggle="showIfrRoutes" style="border-color:#38bdf8;" title="Superposer les 289 Airways IFR SIA sur la carte choisie">✈ Airways</button>
          <button type="button" class="tb-btn ${mapUi.showVfrZones ? 'map-toggle-on' : ''}" data-map-toggle="showVfrZones" style="border-color:#fbbf24;" title="Superposer les espaces VFR (CTR/TMA/Zones)">🌐 Zones</button>
          <button type="button" class="tb-btn ${mapUi.showE1 ? 'map-toggle-on' : ''}" data-map-toggle="showE1" style="border-color:#60a5fa;">━ Ét.1</button>
          <button type="button" class="tb-btn ${mapUi.showE2 ? 'map-toggle-on' : ''}" data-map-toggle="showE2" style="border-color:#4ade80;">━ Ét.2</button>
          <button type="button" class="tb-btn ${mapUi.showProcs ? 'map-toggle-on' : ''}" data-map-toggle="showProcs" style="border-color:#e879f9;">┄ Proc.</button>
          <button type="button" class="tb-btn ${mapUi.showNearby ? 'map-toggle-on' : ''}" data-map-toggle="showNearby">📍 AD</button>
          <button type="button" class="tb-btn" data-map-cmd="fit" title="Recadrer sur l'itinéraire">🎯 Route</button>
          <button type="button" class="tb-btn" data-map-cmd="france" title="Vue France entière">🇫🇷</button>
          <button type="button" class="tb-btn" style="background:#dc2626;border-color:#ef4444;" data-map-cmd="close">✕ Fermer</button>
        </div>
      </div>
      <div id="map-preload-bar" class="tile-preload-bar hidden"></div>
      <div id="map-goto-panel" class="map-goto-panel hidden">
        <div class="goto-bar-row">
          <strong style="color:#fda4af;white-space:nowrap;">D→ GO TO :</strong>
          <input type="search" id="map-goto-input" class="goto-search-inp" placeholder="Code OACI, balise, point RNAV hors Log (ex: LFLL, AVN, MRM, LFMN)…" autocomplete="off" autocapitalize="characters">
          <button type="button" id="btn-goto-pick" class="tb-btn" style="border-color:#f43f5e;" title="Toucher n'importe quel endroit sur la carte pour faire un GO TO libre">📍 Pointer sur la carte</button>
          <button type="button" id="btn-goto-clear" class="tb-btn hidden" style="background:#991b1b;border-color:#ef4444;">✕ Fin GO TO</button>
          <button type="button" id="btn-goto-close" class="tb-btn">Fermer</button>
        </div>
        <div id="map-goto-pick-hint" class="goto-pick-hint hidden">🎯 Touchez n'importe quel endroit de la carte pour lancer un <b>D→ GO TO</b> direct vers ce point GPS libre…</div>
        <div id="map-goto-results" class="goto-results hidden"></div>
      </div>
      <div id="map-fs-canvas" class="map-fs-canvas"></div>
      <div id="map-gnss-hud" class="gnss-hud ${gnssSnap && gnssSnap.active ? '' : 'hidden'}">${renderGnssHudHtml(gnssSnap)}</div>
      <div class="map-fs-legend">
        <span><i style="background:#1d4ed8;"></i> Ét.1</span>
        <span><i style="background:#ea580c;border-style:dashed;"></i> Dgmt 1</span>
        <span><i style="background:#15803d;"></i> Ét.2</span>
        <span><i style="background:#d97706;border-style:dashed;"></i> Dgmt 2</span>
        <span><i style="background:#7c3aed;border-style:dashed;"></i> SID</span>
        <span><i style="background:#0891b2;border-style:dashed;"></i> STAR</span>
        <span><i style="background:#db2777;"></i> Percée</span>
        <span><i style="background:#f97316;"></i> Trace GNSS</span>
        <span style="margin-left:auto;display:flex;gap:8px;align-items:center;">
          <a href="${enr6.low}" target="_blank" rel="noopener" style="color:#93c5fd;text-decoration:none;font-weight:700;">📄 ENR 6.1 Inf.</a>
          <a href="${enr6.high}" target="_blank" rel="noopener" style="color:#c4b5fd;text-decoration:none;font-weight:700;">📄 ENR 6.2 Sup.</a>
        </span>
      </div>
    `;

    overlay.classList.remove('hidden');

    if (fullMap) {
      try { fullMap.remove(); } catch (e) { /* ignore */ }
      fullMap = null;
    }

    const canvas = document.getElementById('map-fs-canvas');
    fullMap = L.map(canvas, { zoomControl: true, center: [46.2, 2.5], zoom: 6 });
    fullOfflineGroup = addOfflineVectorBase(fullMap);
    fullIfrGroup = L.layerGroup().addTo(fullMap);
    fullRouteGroup = L.layerGroup().addTo(fullMap);
    fullNearbyGroup = L.layerGroup().addTo(fullMap);
    applyFullBasemap(dbPoints);

    refreshFullRoutes(navComputed, dbPoints, true);
    fullMap.on('moveend zoomend', () => {
      drawIfrAirwaysOverlay(fullMap, fullIfrGroup, dbPoints, true, mapUi.basemap);
      drawNearbyPoints(dbPoints);
    });

    const hudEl = document.getElementById('map-gnss-hud');
    const gnssBtn = document.getElementById('btn-map-gnss');
    const gotoBtn = document.getElementById('btn-map-goto');
    const preloadBar = document.getElementById('map-preload-bar');
    const gotoPanel = document.getElementById('map-goto-panel');
    const gotoInput = document.getElementById('map-goto-input');
    const gotoResults = document.getElementById('map-goto-results');
    const gotoPickBtn = document.getElementById('btn-goto-pick');
    const gotoPickHint = document.getElementById('map-goto-pick-hint');
    const gotoClearBtn = document.getElementById('btn-goto-clear');
    const gotoCloseBtn = document.getElementById('btn-goto-close');
    let pickMode = false;

    const setPickMode = (on) => {
      pickMode = !!on;
      if (gotoPickBtn) gotoPickBtn.classList.toggle('goto-btn-active', pickMode);
      if (gotoPickHint) gotoPickHint.classList.toggle('hidden', !pickMode);
      if (canvas) canvas.classList.toggle('map-pick-cursor', pickMode);
    };

    const closeGotoPanel = () => {
      setPickMode(false);
      if (gotoPanel) gotoPanel.classList.add('hidden');
      if (gotoResults) { gotoResults.innerHTML = ''; gotoResults.classList.add('hidden'); }
    };

    const renderGotoMatches = (qRaw) => {
      if (!gotoResults) return;
      const q = (qRaw || '').trim().toUpperCase();
      if (!q) {
        gotoResults.innerHTML = '';
        gotoResults.classList.add('hidden');
        return;
      }
      const snap = global.GnssEngine ? global.GnssEngine.getSnapshot() : null;
      const refLat = (snap && snap.telemetry && snap.telemetry.fix) ? snap.telemetry.fix.lat : fullMap.getCenter().lat;
      const refLon = (snap && snap.telemetry && snap.telemetry.fix) ? snap.telemetry.fix.lon : fullMap.getCenter().lng;

      const exact = [], prefix = [], substr = [];
      for (let i = 0; i < dbPoints.length; i++) {
        const p = dbPoints[i];
        const lat = p[3], lon = p[4];
        if (!isValidLatLon(lat, lon)) continue;
        const code = String(p[0] || '').toUpperCase();
        const desc = String(p[1] || '').toUpperCase();
        if (code === q) exact.push(p);
        else if (code.startsWith(q)) prefix.push(p);
        else if (code.includes(q) || desc.includes(q)) substr.push(p);
        if (exact.length + prefix.length + substr.length > 60 && exact.length + prefix.length >= 12) break;
      }

      const combined = [...exact, ...prefix, ...substr].slice(0, 12).map(p => {
        const bd = global.GnssEngine ? global.GnssEngine.bearingDistFrom(refLat, refLon, p[3], p[4]) : null;
        return { p, bd };
      });
      if (!exact.length) {
        combined.sort((a, b) => (a.bd ? a.bd.distNm : 9999) - (b.bd ? b.bd.distNm : 9999));
      }

      if (!combined.length) {
        gotoResults.innerHTML = '<div class="goto-empty">Aucun point trouvé dans les 7 327 points — utilisez <b>📍 Pointer sur la carte</b> pour un point GPS libre.</div>';
        gotoResults.classList.remove('hidden');
        return;
      }

      gotoResults.innerHTML = combined.map(({ p, bd }) => `
        <button type="button" class="goto-item" data-goto-code="${p[0]}" data-goto-lat="${p[3]}" data-goto-lon="${p[4]}">
          <span class="goto-item-code">${p[0]}</span>
          <span class="goto-item-type">${p[2] || 'WPT'}</span>
          <span class="goto-item-desc">${p[1] || ''}</span>
          <span class="goto-item-meta">${bd ? `${String(bd.brgMag).padStart(3, '0')}° · ${bd.distNm.toFixed(1)} Nm` : ''}</span>
        </button>
      `).join('');
      gotoResults.classList.remove('hidden');
    };

    if (gotoInput) {
      gotoInput.addEventListener('input', () => renderGotoMatches(gotoInput.value));
      gotoInput.addEventListener('keydown', e => {
        if (e.key === 'Enter') {
          const first = gotoResults && gotoResults.querySelector('.goto-item');
          if (first) { e.preventDefault(); first.click(); }
        } else if (e.key === 'Escape') {
          closeGotoPanel();
        }
      });
    }
    if (gotoResults) {
      gotoResults.addEventListener('click', e => {
        const item = e.target.closest('.goto-item');
        if (!item || !global.GnssEngine) return;
        global.GnssEngine.setDirectTo(item.dataset.gotoCode, Number(item.dataset.gotoLat), Number(item.dataset.gotoLon));
        closeGotoPanel();
      });
    }
    if (gotoPickBtn) gotoPickBtn.addEventListener('click', () => setPickMode(!pickMode));
    if (gotoClearBtn) gotoClearBtn.addEventListener('click', () => {
      if (global.GnssEngine) global.GnssEngine.clearDirectTo();
      closeGotoPanel();
    });
    if (gotoCloseBtn) gotoCloseBtn.addEventListener('click', closeGotoPanel);

    fullMap.on('click', e => {
      if (!pickMode || !global.GnssEngine) return;
      const lat = e.latlng.lat, lon = e.latlng.lng;
      const ns = lat >= 0 ? 'N' : 'S', ew = lon >= 0 ? 'E' : 'W';
      const label = `GPS ${Math.abs(lat).toFixed(2)}${ns}/${Math.abs(lon).toFixed(2)}${ew}`;
      global.GnssEngine.setDirectTo(label, lat, lon);
      closeGotoPanel();
    });

    const updateGnssUi = (snap) => {
      if (gnssBtn) gnssBtn.classList.toggle('gnss-btn-live', !!(snap && snap.active));
      if (gotoBtn) {
        const hasDto = !!(snap && snap.directTo);
        gotoBtn.classList.toggle('goto-btn-active', hasDto);
        gotoBtn.textContent = hasDto ? `D→ ${snap.directTo.code}` : 'D→ GO TO';
      }
      if (gotoClearBtn) gotoClearBtn.classList.toggle('hidden', !(snap && snap.directTo));
      if (hudEl) {
        const visible = !!(snap && (snap.active || snap.status === 'error' || snap.directTo));
        hudEl.classList.toggle('hidden', !visible);
        hudEl.innerHTML = visible ? renderGnssHudHtml(snap) : '';
      }
    };

    if (global.GnssEngine) {
      global.GnssEngine.setRouteContext(navComputed, focusStage);
      global.GnssEngine.attachMap(fullMap, updateGnssUi);
    }

    if (hudEl) {
      hudEl.addEventListener('click', e => {
        const b = e.target.closest('[data-gnss-cmd]');
        if (!b || !global.GnssEngine) return;
        const c = b.dataset.gnssCmd;
        if (c === 'follow') global.GnssEngine.toggleFollow();
        else if (c === 'trace') global.GnssEngine.toggleTrace();
        else if (c === 'clear-trace') global.GnssEngine.clearTrace();
        else if (c === 'prev-wp') global.GnssEngine.stepWaypoint(-1);
        else if (c === 'next-wp') global.GnssEngine.stepWaypoint(1);
        else if (c === 'clear-dto') global.GnssEngine.clearDirectTo();
        else if (c === 'stop') global.GnssEngine.stopGnss();
        else if (c === 'sim') {
          const s = global.GnssEngine.getSnapshot();
          if (s.simActive) global.GnssEngine.stopGnss();
          else global.GnssEngine.startSimulation();
        } else if (c === 'export-gpx') {
          const gpx = global.GnssEngine.exportTraceGPX();
          if (gpx) {
            const blob = new Blob([gpx], { type: 'application/gpx+xml' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `trace_fennec_${new Date().toISOString().slice(0, 10)}.gpx`;
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
          }
        }
      });
    }

    if (preloadBar) {
      preloadBar.addEventListener('click', e => {
        if (e.target.closest('[data-preload-cancel]')) {
          preloadAbort = true;
          preloadBar.classList.add('hidden');
        } else if (e.target.closest('[data-preload-close]')) {
          preloadBar.classList.add('hidden');
        }
      });
    }

    const syncBasemapUi = (newId) => {
      mapUi.basemap = newId;
      localStorage.setItem('log_perfos_basemap', mapUi.basemap);
      const sel = document.getElementById('map-basemap-select');
      if (sel) sel.value = mapUi.basemap;
      overlay.querySelectorAll('[data-map-layer]').forEach(b => b.classList.toggle('active', b.dataset.mapLayer === mapUi.basemap));
      applyFullBasemap(dbPoints);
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
        else if (cmd === 'preload') preloadRouteTiles(navComputed, preloadBar);
        else if (cmd === 'plates') {
          if (global.ProcPlate) global.ProcPlate.openPlateModal(navComputed, null);
        } else if (cmd === 'goto') {
          if (gotoPanel) {
            const wasHidden = gotoPanel.classList.contains('hidden');
            gotoPanel.classList.toggle('hidden', !wasHidden);
            if (wasHidden && gotoInput) {
              gotoInput.value = '';
              renderGotoMatches('');
              setTimeout(() => gotoInput.focus(), 60);
            } else {
              setPickMode(false);
            }
          }
        } else if (cmd === 'gnss' && global.GnssEngine) {
          const s = global.GnssEngine.getSnapshot();
          if (s.active) global.GnssEngine.stopGnss();
          else global.GnssEngine.startGnss();
        }
      });
    });
  }

  function closeFullMap() {
    mapUi.isOpen = false;
    preloadAbort = true;
    if (global.GnssEngine) global.GnssEngine.detachMap();
    const overlay = document.getElementById('map-fullscreen-overlay');
    if (overlay) overlay.classList.add('hidden');
    window.dispatchEvent(new CustomEvent('flightmap-closed'));
  }

  function closeOpenPopup() {
    if (fullMap) {
      try { fullMap.closePopup(); } catch (e) { /* ignore */ }
    }
  }

  global.FlightMap = {
    BASEMAPS,
    mountMiniMap,
    openFullMap,
    closeFullMap,
    closeOpenPopup,
    refreshFullRoutes,
    mapUi
  };
})(window);
