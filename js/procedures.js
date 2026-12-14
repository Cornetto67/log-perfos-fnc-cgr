/* ==========================================================================
   procedures.js — Moteur 100 % hors-ligne des procédures IFR (eAIP SIA)
   3 phases distinctes et cumulables :
     1. Départ (SID)                    -> surlongueur 1re branche
     2. Arrivée (STAR — optionnelle)    -> transition en-route -> IAF / AD
     3. Percée (RNP / ILS / VOR / NDB)  -> approche finale IAF -> IF -> FAF -> RWY
   Enchaînement exact STAR -> Percée avec calcul de la surlongueur combinée
   injectée dans dist supp. sans encombrer les 10 lignes du Log A4 !
   ========================================================================== */

(function (global) {
  'use strict';

  const IAP_TYPES = new Set(['RNP', 'ILS', 'LOC', 'VOR', 'NDB', 'TACAN', 'GCA', 'PAR', 'RNAV', 'VPT']);
  let activeDb = null;
  let localProcs = []; // Layer 2: Protected MIAC 2 / Military / Custom procedures

  function getDb() {
    if (activeDb) return activeDb;
    if (global.APP_PROCEDURES && global.APP_PROCEDURES.ads) {
      activeDb = global.APP_PROCEDURES;
      return activeDb;
    }
    return { meta: { total: 0, aerodromes: 0 }, pts: {}, ads: {} };
  }

  function setDb(db) {
    if (db && db.ads) activeDb = db;
  }

  function setLocalProcs(list) {
    localProcs = Array.isArray(list) ? list.filter(p => p && p.id && p.icao) : [];
  }

  function getLocalProcs() {
    return localProcs;
  }

  function getCombinedForAd(icao) {
    const c = normCode(icao);
    if (!c) return [];
    const base = (getDb().ads && getDb().ads[c]) || [];
    const custom = localProcs.filter(p => normCode(p.icao) === c);
    if (!custom.length) return base;
    const seen = new Set(custom.map(p => p.id));
    return [...custom, ...base.filter(p => !seen.has(p.id))];
  }

  function getMeta() {
    const db = getDb();
    return Object.assign({}, db.meta || { total: 0, aerodromes: 0 }, { localCount: localProcs.length });
  }

  function normCode(c) {
    return (c || '').trim().toUpperCase();
  }

  function getDepProcedures(icao) {
    return getCombinedForAd(icao).filter(p => p.t === 'SID');
  }

  function getStarProcedures(icao) {
    return getCombinedForAd(icao).filter(p => p.t === 'STAR');
  }

  function getIapProcedures(icao) {
    return getCombinedForAd(icao).filter(p => IAP_TYPES.has(p.t));
  }

  function findProc(icao, procId) {
    if (!procId) return null;
    const c = normCode(icao);
    if (c) {
      const hit = getCombinedForAd(c).find(p => p.id === procId);
      if (hit) return hit;
    }
    return localProcs.find(p => p.id === procId) || null;
  }

  function computeLegMagDist(lat1, lon1, lat2, lon2) {
    if (!Number.isFinite(lat1) || !Number.isFinite(lon1) || !Number.isFinite(lat2) || !Number.isFinite(lon2)) {
      return { mag: null, dist: null };
    }
    const dist = Math.round(haversineNm(lat1, lon1, lat2, lon2) * 10) / 10;
    const toRad = Math.PI / 180;
    const f1 = lat1 * toRad, f2 = lat2 * toRad, dl = (lon2 - lon1) * toRad;
    const y = Math.sin(dl) * Math.cos(f2);
    const x = Math.cos(f1) * Math.sin(f2) - Math.sin(f1) * Math.cos(f2) * Math.cos(dl);
    let rv = (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
    let decl = 0;
    if (global.WMM2025 && typeof global.WMM2025.declination === 'function') {
      decl = global.WMM2025.declination((lat1 + lat2) / 2, (lon1 + lon2) / 2);
    }
    let rm = Math.round((rv - decl + 360) % 360);
    if (rm === 0) rm = 360;
    return { mag: rm, dist };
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

    // 0. HIGHEST PRIORITY: Pilot's own Couche Locale correction (overrides SIA/AIRAC!)
    const pLoc = lookupPt(pointsMap, k);
    if (pLoc && pLoc.layer === 'LOCAL' && typeof pLoc.lat === 'number' && typeof pLoc.lon === 'number' && Number.isFinite(pLoc.lat) && Number.isFinite(pLoc.lon)) {
      return [pLoc.lat, pLoc.lon];
    }
    // 1. Aerodrome-scoped key (e.g. LFMV:RW17 or disambiguated terminal fix) — zero collision across France!
    if (adCode && db.pts && db.pts[adCode + ':' + k] && isValidLL(db.pts[adCode + ':' + k])) {
      return db.pts[adCode + ':' + k];
    }
    // 2. Runway threshold fallback to aerodrome coordinates (never use bare global RWxx!)
    if (k.startsWith('RW')) {
      return adLL;
    }
    // 3. Global terminal fixes (fresh SIA eAIP AD 2 DATA)
    if (db.pts && db.pts[k] && isValidLL(db.pts[k])) {
      const cand = db.pts[k];
      if (!adLL || haversineNm(adLL[0], adLL[1], cand[0], cand[1]) <= 220) return cand;
    }
    // 4. Main AIRAC 7,327 points DB
    const p = pLoc;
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
   * Evaluate one procedure's geometry & leg details.
   * @param {'dep'|'star'|'iap'} role
   */
  function evaluateProcedure(icao, procId, pointsMap, role, adjacentCode, opts) {
    const proc = findProc(icao, procId);
    if (!proc) return null;
    const options = opts || {};

    const adCode = normCode(icao);
    const adjCode = normCode(adjacentCode);
    const adLL = resolveWp(adCode, adCode, pointsMap);
    const adjLL = adjCode ? resolveWp(adjCode, adCode, pointsMap) : null;

    let rawLegs = proc.l || [];
    let matchedJoin = false;
    if (role === 'dep' && adjCode) {
      const mIdx = rawLegs.findIndex(l => normCode(l[0]) === adjCode);
      if (mIdx !== -1) {
        rawLegs = rawLegs.slice(0, mIdx + 1);
        matchedJoin = true;
      }
    }
    if ((role === 'star' || role === 'iap') && adjCode) {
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
      let mag = lg[2];
      let dist = lg[3];
      const altMin = lg[4] || '';
      const altMax = lg[5] || '';
      const vert = lg[6] || '';
      const ll = resolveWp(wp, adCode, pointsMap);

      if ((dist == null || mag == null) && isValidLL(prevLL) && isValidLL(ll)) {
        const calc = computeLegMagDist(prevLL[0], prevLL[1], ll[0], ll[1]);
        if (dist == null) dist = calc.dist;
        if (mag == null && (i > 0 || role === 'dep')) mag = calc.mag;
      }
      if (typeof dist === 'number' && Number.isFinite(dist)) {
        procNm += dist;
      }

      if (isValidLL(ll)) {
        mainLatLngs.push(ll);
        let roleTag = proc.t;
        if (IAP_TYPES.has(proc.t)) {
          if (i === 0) roleTag = 'IAF';
          else if (wp.startsWith('RW') || vert) roleTag = 'MAPt/RWY';
          else if (i === rawLegs.length - 2) roleTag = 'FAF';
          else roleTag = 'IF';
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
        vert,
        lat: isValidLL(ll) ? ll[0] : null,
        lon: isValidLL(ll) ? ll[1] : null
      });
    });

    // If STAR is used ALONE (no final IAP selected), close visually/dist-wise to the aerodrome
    const closeToAd = (role === 'star' && !options.hasFollowingIap) || role === 'iap';
    if (closeToAd && isValidLL(adLL) && isValidLL(prevLL)) {
      const lastWp = rawLegs.length ? normCode(rawLegs[rawLegs.length - 1][0]) : '';
      if (!lastWp.startsWith('RW') && lastWp !== adCode) {
        procNm += haversineNm(prevLL[0], prevLL[1], adLL[0], adLL[1]);
        mainLatLngs.push(adLL);
      }
    }

    // Missed approach track (for IAP)
    const missedLatLngs = [];
    const rawMissed = proc.m || [];
    if (rawMissed.length && mainLatLngs.length) {
      missedLatLngs.push(mainLatLngs[mainLatLngs.length - 1]);
      rawMissed.forEach(lg => {
        const ll = resolveWp(lg[0], adCode, pointsMap);
        if (isValidLL(ll)) missedLatLngs.push(ll);
      });
    }

    // Standalone surlongueur (used for SID, or single STAR, or single IAP)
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
   * Compute SID + optional STAR + optional IAP (Percée) for a Nav Stage,
   * including exact chained STAR -> IAP distance & combined extraNm!
   */
  function computeStageProcedures(stage, pointsMap) {
    const pts = stage.mainPoints || [];
    const filledIdx = [];
    pts.forEach((p, i) => {
      if (p && p.code && p.code.trim()) filledIdx.push(i);
    });
    if (filledIdx.length < 1) {
      return {
        dep: null, star: null, iap: null,
        arrExtraNm: 0, arrDirectNm: 0, arrFlownNm: 0,
        starToIapLink: null, depLegIdx: -1, arrLegIdx: -1
      };
    }

    const firstIdx = filledIdx[0];
    const lastIdx = filledIdx[filledIdx.length - 1];
    const depCode = pts[firstIdx].code;
    const nextCode = filledIdx.length >= 2 ? pts[filledIdx[1]].code : '';
    const arrCode = filledIdx.length >= 2 ? pts[lastIdx].code : '';
    const prevCode = filledIdx.length >= 2 ? pts[filledIdx[filledIdx.length - 2]].code : '';

    // Backwards-compatibility if legacy arrProc was saved in localStorage
    let starId = stage.starProc || '';
    let iapId = stage.iapProc || '';
    if (!starId && !iapId && stage.arrProc && arrCode) {
      const legacy = findProc(arrCode, stage.arrProc);
      if (legacy) {
        if (legacy.t === 'STAR') starId = legacy.id;
        else iapId = legacy.id;
      }
    }

    const dep = stage.depProc ? evaluateProcedure(depCode, stage.depProc, pointsMap, 'dep', nextCode) : null;
    const hasIap = !!(arrCode && iapId && findProc(arrCode, iapId));
    const star = (arrCode && starId)
      ? evaluateProcedure(arrCode, starId, pointsMap, 'star', prevCode, { hasFollowingIap: hasIap })
      : null;
    // If a STAR precedes the IAP, anchor IAP to the STAR's last waypoint (otherwise directly to prevCode!)
    const starLastWp = (star && star.legsDetail.length) ? star.legsDetail[star.legsDetail.length - 1].wp : '';
    const iap = (arrCode && iapId)
      ? evaluateProcedure(arrCode, iapId, pointsMap, 'iap', star ? starLastWp : prevCode)
      : null;

    // Combined arrival distance & surlongueur
    let arrExtraNm = 0;
    let arrDirectNm = 0;
    let arrFlownNm = 0;
    let starToIapLink = null;

    const adLL = arrCode ? resolveWp(arrCode, arrCode, pointsMap) : null;
    const prevLL = prevCode ? resolveWp(prevCode, arrCode, pointsMap) : null;
    if (isValidLL(adLL) && isValidLL(prevLL)) {
      arrDirectNm = Math.round(haversineNm(prevLL[0], prevLL[1], adLL[0], adLL[1]) * 10) / 10;
    }

    if (star && iap) {
      const starStartLL = star.mainLatLngs.length ? star.mainLatLngs[0] : prevLL;
      const starEndLL = star.mainLatLngs.length ? star.mainLatLngs[star.mainLatLngs.length - 1] : adLL;
      const iapStartLL = iap.mainLatLngs.length ? iap.mainLatLngs[0] : adLL;

      const entryJoinNm = (isValidLL(prevLL) && isValidLL(starStartLL) && !star.matchedJoin)
        ? haversineNm(prevLL[0], prevLL[1], starStartLL[0], starStartLL[1])
        : 0;
      const bridgeNm = (isValidLL(starEndLL) && isValidLL(iapStartLL))
        ? haversineNm(starEndLL[0], starEndLL[1], iapStartLL[0], iapStartLL[1])
        : 0;
      if (bridgeNm > 0.3 && isValidLL(starEndLL) && isValidLL(iapStartLL)) {
        starToIapLink = [starEndLL, iapStartLL];
      }
      arrFlownNm = Math.round((entryJoinNm + star.procNm + bridgeNm + iap.procNm) * 10) / 10;
      arrExtraNm = Math.max(0, Math.round(arrFlownNm - arrDirectNm));
    } else if (star) {
      arrFlownNm = star.flownNm;
      arrExtraNm = star.extraNm;
    } else if (iap) {
      arrFlownNm = iap.flownNm;
      arrExtraNm = iap.extraNm;
    }

    return {
      dep,
      star,
      iap,
      hasArrProc: !!(star || iap),
      arrExtraNm,
      arrDirectNm,
      arrFlownNm,
      starToIapLink,
      depCode: normCode(depCode),
      arrCode: normCode(arrCode),
      depLegIdx: filledIdx.length >= 2 ? firstIdx : -1,
      arrLegIdx: filledIdx.length >= 2 ? filledIdx[filledIdx.length - 2] : -1
    };
  }

  global.ProcEngine = {
    IAP_TYPES,
    getDb,
    setDb,
    setLocalProcs,
    getLocalProcs,
    getMeta,
    getDepProcedures,
    getStarProcedures,
    getIapProcedures,
    findProc,
    resolveWp,
    computeLegMagDist,
    evaluateProcedure,
    computeStageProcedures
  };
})(window);
