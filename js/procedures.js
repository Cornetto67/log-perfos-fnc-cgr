/* ==========================================================================
   procedures.js — Moteur 100 % hors-ligne des procédures IFR (SID / STAR / RNP)
   - Exploite data/procedures.js (embarqué offline) + synchro IndexedDB AIRAC
   - Calcule automatiquement la surlongueur (dist supp.) sur la 1re / dernière
     branche du Log de Navigation sans encombrer les 10 lignes A4
   - Fournit les coordonnées résolues pour le tracé dédié sur la carte OACI-VFR
     et le contenu du pop-up au clic sur le terrain
   ========================================================================== */

(function (global) {
  'use strict';

  let activeDb = null;

  function getDb() {
    if (activeDb) return activeDb;
    if (global.APP_PROCEDURES && global.APP_PROCEDURES.ads) {
      activeDb = global.APP_PROCEDURES;
      return activeDb;
    }
    return { meta: { total: 0, aerodromes: 0 }, pts: {}, ads: {} };
  }

  function setDb(db) {
    if (db && db.ads) {
      activeDb = db;
    }
  }

  function getMeta() {
    const db = getDb();
    return db.meta || { total: 0, aerodromes: 0 };
  }

  function normCode(c) {
    return (c || '').trim().toUpperCase();
  }

  function getDepProcedures(icao) {
    const c = normCode(icao);
    if (!c) return [];
    const list = (getDb().ads && getDb().ads[c]) || [];
    return list.filter(p => p.t === 'SID');
  }

  function getArrProcedures(icao) {
    const c = normCode(icao);
    if (!c) return [];
    const list = (getDb().ads && getDb().ads[c]) || [];
    return list.filter(p => p.t === 'RNP' || p.t === 'STAR');
  }

  function findProc(icao, procId) {
    const c = normCode(icao);
    if (!c || !procId) return null;
    const list = (getDb().ads && getDb().ads[c]) || [];
    return list.find(p => p.id === procId) || null;
  }

  function haversineNm(lat1, lon1, lat2, lon2) {
    const R = 3440.065;
    const toRad = Math.PI / 180;
    const dLat = (lat2 - lat1) * toRad;
    const dLon = (lon2 - lon1) * toRad;
    const a = Math.sin(dLat / 2) ** 2 +
      Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
  }

  function isValidLL(ll) {
    return ll && typeof ll[0] === 'number' && typeof ll[1] === 'number' &&
      Number.isFinite(ll[0]) && Number.isFinite(ll[1]);
  }

  function lookupPt(pointsIndex, key) {
    if (!pointsIndex) return null;
    return (pointsIndex instanceof Map) ? pointsIndex.get(key) : pointsIndex[key];
  }

  function resolveWp(code, icao, pointsMap) {
    const k = normCode(code);
    if (!k) return null;
    const db = getDb();
    const adCode = normCode(icao);
    const ad = adCode ? lookupPt(pointsMap, adCode) : null;
    const adLL = (ad && typeof ad.lat === 'number' && typeof ad.lon === 'number' && Number.isFinite(ad.lat) && Number.isFinite(ad.lon))
      ? [ad.lat, ad.lon] : null;

    // 1. Aerodrome-scoped key (e.g. LFMV:RW17) — zero collision across France!
    if (adCode && db.pts && db.pts[adCode + ':' + k] && isValidLL(db.pts[adCode + ':' + k])) {
      return db.pts[adCode + ':' + k];
    }
    // 2. Runway threshold fallback to aerodrome coordinates (never use bare global RWxx!)
    if (k.startsWith('RW')) {
      return adLL;
    }
    // 3. Global terminal fixes (AD 2 DATA)
    if (db.pts && db.pts[k] && isValidLL(db.pts[k])) {
      const cand = db.pts[k];
      if (!adLL || haversineNm(adLL[0], adLL[1], cand[0], cand[1]) <= 220) return cand;
    }
    // 4. Main AIRAC + Local 7,327 points DB
    const p = lookupPt(pointsMap, k);
    if (p && typeof p.lat === 'number' && typeof p.lon === 'number' && Number.isFinite(p.lat) && Number.isFinite(p.lon)) {
      const cand = [p.lat, p.lon];
      if (!adLL || haversineNm(adLL[0], adLL[1], cand[0], cand[1]) <= 220) return cand;
    }
    return null;
  }

  function formatAltConstraint(altMin, altMax) {
    if (altMin && altMax && altMin === altMax) return `${altMin}`;
    if (altMin && altMax) return `${altMin}–${altMax}`;
    if (altMin) return `+${altMin}`;
    if (altMax) return `-${altMax}`;
    return '';
  }

  /**
   * Compute resolved geometry, legs, and extra Nm (surlongueur) for a departure or arrival procedure.
   * @param {string} icao - Departure or Arrival aerodrome ICAO code
   * @param {string} procId - Selected procedure ID
   * @param {Map} pointsMap - Points lookup map
   * @param {'dep'|'arr'} role - Departure (SID) or Arrival (STAR/RNP)
   * @param {string} adjacentCode - First en-route point (for dep) or last en-route point before AD (for arr)
   */
  function evaluateProcedure(icao, procId, pointsMap, role, adjacentCode) {
    const proc = findProc(icao, procId);
    if (!proc) return null;

    const adCode = normCode(icao);
    const adjCode = normCode(adjacentCode);
    const adLL = resolveWp(adCode, adCode, pointsMap);
    const adjLL = adjCode ? resolveWp(adjCode, adCode, pointsMap) : null;

    // Legs format: [wp, path, mag, dist, altMin, altMax, vert]
    let rawLegs = proc.l || [];
    // If SID passes through the first en-route waypoint, truncate SID at that waypoint for clean joining
    let matchedJoin = false;
    if (role === 'dep' && adjCode) {
      const mIdx = rawLegs.findIndex(l => normCode(l[0]) === adjCode);
      if (mIdx !== -1) {
        rawLegs = rawLegs.slice(0, mIdx + 1);
        matchedJoin = true;
      }
    }
    // If ARR/STAR passes through the previous en-route waypoint, start from that waypoint
    if (role === 'arr' && adjCode) {
      const mIdx = rawLegs.findIndex(l => normCode(l[0]) === adjCode);
      if (mIdx !== -1) {
        rawLegs = rawLegs.slice(mIdx);
        matchedJoin = true;
      }
    }

    const mainLatLngs = [];
    const markers = [];
    const legsDetail = [];

    if (role === 'dep' && isValidLL(adLL)) {
      mainLatLngs.push(adLL);
    }

    let procNm = 0;
    let prevLL = role === 'dep' ? adLL : null;

    rawLegs.forEach((lg, i) => {
      const wp = normCode(lg[0]);
      const path = lg[1] || '';
      const mag = lg[2];
      let dist = lg[3];
      const altMin = lg[4] || '';
      const altMax = lg[5] || '';
      const vert = lg[6] || '';
      const ll = resolveWp(wp, adCode, pointsMap);

      if (dist == null && isValidLL(prevLL) && isValidLL(ll)) {
        dist = Math.round(haversineNm(prevLL[0], prevLL[1], ll[0], ll[1]) * 10) / 10;
      }
      if (typeof dist === 'number' && Number.isFinite(dist)) {
        procNm += dist;
      }

      if (isValidLL(ll)) {
        mainLatLngs.push(ll);
        let roleTag = '';
        if (proc.t === 'RNP') {
          if (i === 0) roleTag = 'IAF';
          else if (wp.startsWith('RW') || vert) roleTag = 'MAPt/RWY';
          else if (i === rawLegs.length - 2) roleTag = 'FAF';
          else roleTag = 'IF';
        } else {
          roleTag = proc.t;
        }
        markers.push({
          lat: ll[0], lon: ll[1], code: wp, roleTag,
          altStr: formatAltConstraint(altMin, altMax),
          mag, dist, vert
        });
        prevLL = ll;
      }

      legsDetail.push({
        wp, path, mag, dist,
        altStr: formatAltConstraint(altMin, altMax),
        vert
      });
    });

    // For arrival procedures that don't end at a runway fix (e.g. STAR ending at IAF), connect to AD
    if (role === 'arr' && isValidLL(adLL) && isValidLL(prevLL)) {
      const lastWp = rawLegs.length ? normCode(rawLegs[rawLegs.length - 1][0]) : '';
      if (!lastWp.startsWith('RW') && lastWp !== adCode) {
        const tailNm = haversineNm(prevLL[0], prevLL[1], adLL[0], adLL[1]);
        procNm += tailNm;
        mainLatLngs.push(adLL);
      }
    }

    // Missed approach track (for RNP)
    const missedLatLngs = [];
    const rawMissed = proc.m || [];
    if (rawMissed.length && mainLatLngs.length) {
      missedLatLngs.push(mainLatLngs[mainLatLngs.length - 1]);
      rawMissed.forEach(lg => {
        const ll = resolveWp(lg[0], adCode, pointsMap);
        if (isValidLL(ll)) missedLatLngs.push(ll);
      });
    }

    // Compute surlongueur (extra Nm vs direct leg already counted in the Nav Log)
    let directNm = 0;
    let flownNm = procNm;
    let extraNm = 0;

    if (isValidLL(adLL) && isValidLL(adjLL)) {
      directNm = haversineNm(adLL[0], adLL[1], adjLL[0], adjLL[1]);
      if (role === 'dep') {
        const sidEndLL = mainLatLngs.length ? mainLatLngs[mainLatLngs.length - 1] : adLL;
        const joinNm = matchedJoin ? 0 : haversineNm(sidEndLL[0], sidEndLL[1], adjLL[0], adjLL[1]);
        flownNm = procNm + joinNm;
      } else {
        const arrStartLL = mainLatLngs.length ? mainLatLngs[0] : adLL;
        const joinNm = matchedJoin ? 0 : haversineNm(adjLL[0], adjLL[1], arrStartLL[0], arrStartLL[1]);
        flownNm = joinNm + procNm;
      }
      extraNm = Math.max(0, Math.round(flownNm - directNm));
    } else {
      extraNm = Math.max(0, Math.round(procNm));
    }

    return {
      proc,
      icao: adCode,
      role,
      matchedJoin,
      procNm: Math.round(procNm * 10) / 10,
      directNm: Math.round(directNm * 10) / 10,
      flownNm: Math.round(flownNm * 10) / 10,
      extraNm,
      mainLatLngs,
      missedLatLngs,
      markers,
      legsDetail,
      missedLegs: rawMissed.map(lg => ({
        wp: normCode(lg[0]), path: lg[1] || '', mag: lg[2], dist: lg[3],
        altStr: formatAltConstraint(lg[4] || '', lg[5] || ''), vert: lg[6] || ''
      }))
    };
  }

  /**
   * Compute both dep & arr procedures for a Nav Stage and return effective distSupp overrides.
   */
  function computeStageProcedures(stage, pointsMap) {
    const pts = stage.mainPoints || [];
    const filledIdx = [];
    pts.forEach((p, i) => {
      if (p && p.code && p.code.trim()) filledIdx.push(i);
    });
    if (filledIdx.length < 1) return { dep: null, arr: null, depLegIdx: -1, arrLegIdx: -1 };

    const firstIdx = filledIdx[0];
    const lastIdx = filledIdx[filledIdx.length - 1];
    const depCode = pts[firstIdx].code;
    const nextCode = filledIdx.length >= 2 ? pts[filledIdx[1]].code : '';
    const arrCode = filledIdx.length >= 2 ? pts[lastIdx].code : '';
    const prevCode = filledIdx.length >= 2 ? pts[filledIdx[filledIdx.length - 2]].code : '';

    const dep = stage.depProc ? evaluateProcedure(depCode, stage.depProc, pointsMap, 'dep', nextCode) : null;
    const arr = (arrCode && stage.arrProc) ? evaluateProcedure(arrCode, stage.arrProc, pointsMap, 'arr', prevCode) : null;

    return {
      dep,
      arr,
      depCode: normCode(depCode),
      arrCode: normCode(arrCode),
      depLegIdx: filledIdx.length >= 2 ? firstIdx : -1,
      arrLegIdx: filledIdx.length >= 2 ? filledIdx[filledIdx.length - 2] : -1
    };
  }

  global.ProcEngine = {
    getDb,
    setDb,
    getMeta,
    getDepProcedures,
    getArrProcedures,
    findProc,
    evaluateProcedure,
    computeStageProcedures
  };
})(window);
