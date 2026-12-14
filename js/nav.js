/* ==========================================================================
   nav.js — Moteur de calcul Log de Navigation (Etape 1, Etape 2, Bilan Carbu)
   Reproduction 100% fidèle des formules de Calculs_logs / Etape 1 / Etape 2
   ========================================================================== */

(function (global) {
  'use strict';

  const DEG = Math.PI / 180;
  const RAD = 180 / Math.PI;
  const EARTH_R_KM = 6371;
  const KM_PER_NM = 1.852;

  function norm360(angle) {
    let a = angle % 360;
    if (a < 0) a += 360;
    return a;
  }

  function normDegInt(angle) {
    let a = Math.round(norm360(angle));
    if (a === 0) a = 360;
    return a;
  }

  function estimateDeclination(lat, lon) {
    if (global.WMM2025) return global.WMM2025.declination(lat, lon);
    if (lat == null || lon == null) return 2.0;
    return Math.round((1.80 + 0.26 * (lon - 2) - 0.02 * (lat - 46)) * 100) / 100;
  }

  function parseCoord(str) {
    if (str == null) return null;
    if (typeof str === 'number') return Number.isFinite(str) ? str : null;
    const s = String(str).trim().toUpperCase()
      .replace(/,/g, '.')
      .replace(/[′’]/g, "'")
      .replace(/[″”]/g, '"')
      .replace(/''/g, '"')
      .replace(/º/g, '°');
    if (!s) return null;
    const num = Number(s);
    if (!isNaN(num)) return Math.round(num * 100000) / 100000;

    // 1. DMS with symbols or spaces: 45°33'00.0"N | N 45°33'00" | 45 33 00.5 N
    let m = s.match(/^([NSEW])?\s*(\d{1,3})\s*[°\s]\s*(\d{1,2})\s*['\s]\s*(\d{1,2}(?:\.\d+)?)\s*"?\s*([NSEW])?$/);
    if (m && (m[1] || m[5])) {
      const hemi = m[1] || m[5];
      let val = parseInt(m[2], 10) + parseInt(m[3], 10) / 60 + parseFloat(m[4]) / 3600;
      if (hemi === 'S' || hemi === 'W') val = -val;
      return Math.round(val * 100000) / 100000;
    }
    // 2. Degrees + decimal minutes: 45°33.5'N | N45 33.5
    m = s.match(/^([NSEW])?\s*(\d{1,3})\s*[°\s]\s*(\d{1,2}(?:\.\d+)?)\s*'?\s*([NSEW])?$/);
    if (m && (m[1] || m[4])) {
      const hemi = m[1] || m[4];
      let val = parseInt(m[2], 10) + parseFloat(m[3]) / 60;
      if (hemi === 'S' || hemi === 'W') val = -val;
      return Math.round(val * 100000) / 100000;
    }
    // 3. Compact DDMMSS(.s)H or HDDMMSS(.s)
    m = s.match(/^([NSEW])?(\d{2,3})(\d{2})(\d{2}(?:\.\d+)?)([NSEW])?$/);
    if (m && (m[1] || m[5])) {
      const hemi = m[1] || m[5];
      let val = parseInt(m[2], 10) + parseInt(m[3], 10) / 60 + parseFloat(m[4]) / 3600;
      if (hemi === 'S' || hemi === 'W') val = -val;
      return Math.round(val * 100000) / 100000;
    }
    return null;
  }

  function formatDMSPretty(val, isLon) {
    if (val == null || isNaN(val)) return '—';
    const hemi = isLon ? (val >= 0 ? 'E' : 'W') : (val >= 0 ? 'N' : 'S');
    const abs = Math.abs(val);
    let d = Math.floor(abs);
    let mf = (abs - d) * 60;
    let m = Math.floor(mf);
    let s = (mf - m) * 60;
    if (s >= 59.95) { s = 0; m++; }
    if (m >= 60) { m = 0; d++; }
    return `${String(d).padStart(isLon ? 3 : 2, '0')}°${String(m).padStart(2, '0')}'${s.toFixed(1).padStart(4, '0')}"${hemi}`;
  }

  function formatDMS(val, isLon) {
    if (val == null || isNaN(val)) return '';
    const hemi = isLon ? (val >= 0 ? 'E' : 'W') : (val >= 0 ? 'N' : 'S');
    const abs = Math.abs(val);
    const d = Math.floor(abs);
    const mf = (abs - d) * 60;
    const m = Math.floor(mf);
    const s = (mf - m) * 60;
    const dStr = String(d).padStart(isLon ? 3 : 2, '0');
    const mStr = String(m).padStart(2, '0');
    const sStr = s.toFixed(1).padStart(4, '0').replace('.', ',');
    return `${dStr}°${mStr}'${sStr}"${hemi}`;
  }

  function toMorse(code) {
    if (!code) return '';
    const base = String(code).split('_')[0].toUpperCase();
    const map = global.APP_MORSE || {};
    return base.split('').map(ch => map[ch] || '').filter(Boolean).join('  ');
  }

  function buildPointsIndex(pointsList) {
    const map = Object.create(null);
    for (let i = 0; i < pointsList.length; i++) {
      const p = pointsList[i];
      const key = String(p[0]).toUpperCase();
      if (!map[key]) {
        map[key] = {
          code: p[0],
          desc: p[1] || '',
          type: p[2] || '',
          lat: p[3],
          lon: p[4],
          alt: p[5],
          dec: p[6] != null ? p[6] : estimateDeclination(p[3], p[4]),
          freq: p[7] || '',
          dme: p[8] || '',
          baliseType: p[9] || ''
        };
      }
    }
    return map;
  }

  function computeSegmentGeo(p1, p2) {
    if (!p1 || !p2 || p1.lat == null || p1.lon == null || p2.lat == null || p2.lon == null) {
      return null;
    }
    if (Math.abs(p1.lat - p2.lat) < 1e-7 && Math.abs(p1.lon - p2.lon) < 1e-7) {
      return { distNm: 0, rv: 0 };
    }
    const lat1 = p1.lat * DEG;
    const lon1 = p1.lon * DEG;
    const lat2 = p2.lat * DEG;
    const lon2 = p2.lon * DEG;

    const cosD = Math.min(1, Math.max(-1,
      Math.sin(lat1) * Math.sin(lat2) +
      Math.cos(lat1) * Math.cos(lat2) * Math.cos(lon2 - lon1)
    ));
    const dRad = Math.acos(cosD);
    const distNm = (EARTH_R_KM * dRad) / KM_PER_NM;

    const y = Math.sin(lon2 - lon1) * Math.cos(lat2);
    const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(lon2 - lon1);
    const rv = norm360(Math.atan2(y, x) * RAD);

    return { distNm, rv };
  }

  function convertFuel(val, fromUnit, toUnit, pleinMaxL, density) {
    if (val == null || isNaN(val)) return 0;
    if (fromUnit === toUnit) return val;
    const d = density || 0.79;
    const capL = pleinMaxL || 730;
    let liters = val;
    if (fromUnit === '%') liters = (val / 100) * capL;
    else if (fromUnit === 'kg') liters = val / d;
    if (toUnit === '%') return (liters / capL) * 100;
    if (toUnit === 'kg') return liters * d;
    return liters;
  }

  // Default final reserve matching Feuil45.bas exactly (QMS table or IFR 30' / VFR 20')
  function defaultFinalReserve(ac, regime, unit, consoCruise, density) {
    const qmsRaw = (regime === 'IFR') ? ac.qmsIfr : ac.qmsVfr;
    if (qmsRaw && qmsRaw > 0) {
      if (ac.unit === unit) return qmsRaw;
      return Math.round(convertFuel(qmsRaw, ac.unit, unit, ac.pleinMaxL, density));
    }
    if (regime === 'IFR') {
      const half = (consoCruise || ac.consoEco) / 2;
      return unit === '%' ? Math.ceil(half) : Math.ceil(half / 10) * 10;
    }
    const third = (ac.consoPmc || consoCruise || ac.consoEco) / 3;
    return unit === '%' ? Math.ceil(third) : Math.ceil(third / 10) * 10;
  }

  function computeLegBlock(ptsArr, legsArr, opts, ptsIndex) {
    const {
      windDir, windSpd, vp, climbAlt, climbCorrMin, climbCorrStep,
      consoCruise, decOverride
    } = opts;

    const pointInfos = ptsArr.map(pt => {
      const code = (pt.code || '').trim().toUpperCase();
      const info = code ? ptsIndex[code] || null : null;
      let navaidFreq = '';
      let navaidMorse = '';
      if (info && info.type === 'Balise') {
        navaidFreq = info.freq + (info.dme ? ' / ' + info.dme : '');
        navaidMorse = toMorse(info.code);
      } else if (info && info.freq) {
        navaidFreq = info.freq + (info.dme ? ' / ' + info.dme : '');
      }
      return {
        code: pt.code || '',
        found: !!info,
        info,
        navaidFreq,
        navaidMorse,
        freqSup: pt.freqSup || '',
        freqInf: pt.freqInf || ''
      };
    });

    const climbMin = (climbCorrStep > 0 && climbAlt > 0)
      ? (climbCorrMin * climbAlt) / climbCorrStep
      : 0;

    const segments = [];
    let totalDist = 0;
    let totalTsv = 0;
    let totalTc = 0;
    let totalTr0 = 0;
    let firstValidIdx = -1;

    for (let i = 0; i < legsArr.length; i++) {
      const p1 = pointInfos[i].info;
      const p2 = pointInfos[i + 1].info;
      const legInput = legsArr[i];
      const distSupp = Number(legInput.distSupp) || 0;

      if (!p1 || !p2) {
        segments.push({
          valid: false,
          distBase: 0, distSupp, distTotal: 0,
          rv: null, rm: null, drift: null, cm: null, vs: null,
          tsv: 0, tc: 0, tr0: 0,
          altPrev: legInput.altPrev || '',
          altMini: legInput.altMini || ''
        });
        continue;
      }

      if (firstValidIdx === -1) firstValidIdx = i;
      const geo = computeSegmentGeo(p1, p2);
      const dec = (decOverride != null && decOverride !== '' && !isNaN(Number(decOverride)))
        ? Number(decOverride)
        : (p1.dec != null ? p1.dec : 0);

      const rm = norm360(geo.rv - dec);
      const vpSafe = Math.max(20, Number(vp) || 110);
      const vw = Number(windSpd) || 0;
      const wd = Number(windDir) || 0;

      const sinArg = Math.max(-0.99, Math.min(0.99, (vw / vpSafe) * Math.sin((rm - wd) * DEG)));
      const drift = Math.asin(sinArg) * RAD;
      const cm = norm360(geo.rv - drift - dec);
      const vs = Math.max(15, vpSafe - Math.cos((wd - rm) * DEG) * vw);

      const distTotal = geo.distNm + distSupp;
      const extraMin = (i === firstValidIdx) ? climbMin : 0;
      const tsv = extraMin + (distTotal * 60) / vpSafe;
      const tc = extraMin + (distTotal * 60) / vs;
      const tr0 = (tc * (Number(consoCruise) || 0)) / 60;

      totalDist += distTotal;
      totalTsv += tsv;
      totalTc += tc;
      totalTr0 += tr0;

      segments.push({
        valid: true,
        distBase: geo.distNm,
        distSupp,
        procAuto: !!legInput.procAuto,
        distTotal,
        rv: geo.rv,
        rm,
        rmDisp: normDegInt(rm),
        drift,
        cm,
        cmDisp: normDegInt(cm),
        vs,
        tsv,
        tc,
        tr0,
        altPrev: legInput.altPrev || '',
        altMini: legInput.altMini || ''
      });
    }

    const validPts = pointInfos.filter(p => p.code.trim() !== '');
    const firstPt = validPts.length ? validPts[0].code.trim().toUpperCase() : '';
    const lastPt = validPts.length > 1 ? validPts[validPts.length - 1].code.trim().toUpperCase() : firstPt;
    const firstDesc = firstPt && ptsIndex[firstPt] ? ptsIndex[firstPt].desc : '';
    const lastDesc = lastPt && ptsIndex[lastPt] ? ptsIndex[lastPt].desc : '';

    return {
      points: pointInfos,
      segments,
      totals: { dist: totalDist, tsv: totalTsv, tc: totalTc, tr0: totalTr0 },
      firstPt,
      lastPt,
      firstDesc,
      lastDesc,
      hasRoute: firstValidIdx !== -1
    };
  }

  // Full paired Etape 1 <-> Etape 2 calculation matching EVERY Excel cell formula
  function computeNavigation(state, aircraftList, ptsIndex) {
    const ac = aircraftList.find(a => a.name === state.aircraftType) || aircraftList[0];
    const unit = state.fuelUnit || ac.unit || '%';
    const density = Number(state.density) || 0.79;
    const consoCruise = Number(state.consoCruise) || ac.consoEco;
    const climbCorrMin = Number(state.etape1.climbCorrMin) || 1;
    const climbCorrStep = Number(state.etape1.climbCorrStep) || 2000;

    const defaultForfaitMr = convertFuel(ac.forfaitMr || 0, ac.unit, unit, ac.pleinMaxL, density);
    const maxCapInUnit = convertFuel(ac.pleinMaxL, 'L', unit, ac.pleinMaxL, density);

    function calcStage(etapeState, isStage2, stage1Ref) {
      const stageRegime = etapeState.regime || state.regime || 'IFR';

      // EXACT EXCEL LINK: Etape 2!B7 = 'Etape 1'!D2 (Départ Etape 2 is ALWAYS linked to Arrivée Etape 1!)
      const ptsCopy = etapeState.pts.map(p => ({ ...p }));
      if (isStage2 && stage1Ref && stage1Ref.arr) {
        ptsCopy[0].code = stage1Ref.arr;
      }

      // Compute active offline IFR procedures (SID / STAR / Percée IAP) & auto distSupp overrides
      let procInfo = { dep: null, star: null, iap: null, hasArrProc: false, arrExtraNm: 0, depLegIdx: -1, arrLegIdx: -1 };
      const legsCopy = etapeState.legs.map(l => ({ ...l, procAuto: false }));
      if (global.ProcEngine) {
        procInfo = global.ProcEngine.computeStageProcedures({
          mainPoints: ptsCopy,
          depProc: etapeState.depProc || '',
          starProc: etapeState.starProc || '',
          iapProc: etapeState.iapProc || '',
          arrProc: etapeState.arrProc || ''
        }, ptsIndex);
        if (procInfo.dep && procInfo.depLegIdx >= 0 && legsCopy[procInfo.depLegIdx]) {
          legsCopy[procInfo.depLegIdx].distSupp = procInfo.dep.extraNm;
          legsCopy[procInfo.depLegIdx].procAuto = true;
        }
        if (procInfo.hasArrProc && procInfo.arrLegIdx >= 0 && legsCopy[procInfo.arrLegIdx]) {
          if (procInfo.arrLegIdx === procInfo.depLegIdx && procInfo.dep) {
            legsCopy[procInfo.arrLegIdx].distSupp = procInfo.dep.extraNm + procInfo.arrExtraNm;
          } else {
            legsCopy[procInfo.arrLegIdx].distSupp = procInfo.arrExtraNm;
          }
          legsCopy[procInfo.arrLegIdx].procAuto = true;
        }
      }

      const main = computeLegBlock(ptsCopy, legsCopy, {
        windDir: etapeState.windDir,
        windSpd: etapeState.windSpd,
        vp: etapeState.vp,
        climbAlt: etapeState.climbAlt,
        climbCorrMin,
        climbCorrStep,
        consoCruise,
        decOverride: etapeState.decOverride
      }, ptsIndex);

      // EXACT EXCEL LINK: Dégagement B44 = Arrivée D2
      const dgmtCopy = etapeState.dgmtPts.map(p => ({ ...p }));
      if (main.lastPt) {
        dgmtCopy[0].code = main.lastPt;
      }

      const dgmt = computeLegBlock(dgmtCopy, etapeState.dgmtLegs, {
        windDir: etapeState.dgmtWindDir,
        windSpd: etapeState.dgmtWindSpd,
        vp: etapeState.dgmtVp || etapeState.vp,
        climbAlt: etapeState.dgmtClimbAlt,
        climbCorrMin,
        climbCorrStep,
        consoCruise,
        decOverride: etapeState.decOverride
      }, ptsIndex);

      // Fuel budget (lines 1..8) matching Etape 1 & Etape 2 formulas EXACTLY
      const f1_forfait = (etapeState.forfaitMr != null && etapeState.forfaitMr !== '')
        ? Number(etapeState.forfaitMr)
        : (isStage2 ? 0 : defaultForfaitMr);
      const f2_consoEtape = main.totals.tr0;
      const f3_resRoute = main.hasRoute
        ? ((stageRegime === 'IFR') ? Math.ceil(f2_consoEtape * 10) / 100 : Math.ceil(f2_consoEtape * 5) / 100)
        : 0;
      const f4_dgmt = dgmt.totals.tr0;
      const autoResFinale = defaultFinalReserve(ac, stageRegime, unit, consoCruise, density);
      const f5_resFinale = (etapeState.reserveFinale != null && etapeState.reserveFinale !== '')
        ? Number(etapeState.reserveFinale)
        : autoResFinale;

      const f6_totalMiniEtape = main.hasRoute
        ? (f1_forfait + f2_consoEtape + f3_resRoute + f4_dgmt + f5_resFinale)
        : 0;

      // EXACT EXCEL FORMULAS FOR LINES 7 & 8:
      // Etape 1: B70 is user input (Total embarqué), B69 = B70 - E68 (Carbu sup)
      // Etape 2: J70 is Complément avitaillement, B69 = (Etape1!H7 - Etape1!G37) - B68 + J70, B70 = B68 + B69
      let f7_carbuSup = 0;
      let f8_totalEmbarque = 0;
      const compAvit = Number(etapeState.complementAvit) || 0;

      if (!isStage2) {
        f8_totalEmbarque = (etapeState.totalEmbarque != null && etapeState.totalEmbarque !== '')
          ? Number(etapeState.totalEmbarque)
          : Math.round(maxCapInUnit);
        f7_carbuSup = main.hasRoute ? (f8_totalEmbarque - f6_totalMiniEtape) : 0;
      } else {
        const remFromS1 = stage1Ref
          ? (stage1Ref.fuel.f8_totalEmbarque - stage1Ref.fuel.f1_forfait - stage1Ref.fuel.f2_consoEtape)
          : 0;
        if (main.hasRoute) {
          f7_carbuSup = remFromS1 - f6_totalMiniEtape + compAvit;
          f8_totalEmbarque = f6_totalMiniEtape + f7_carbuSup; // = remFromS1 + compAvit
        } else {
          f7_carbuSup = 0;
          f8_totalEmbarque = 0;
        }
      }

      // Running TR0 prévu
      const mainTr0Prevu = new Array(10).fill(null);
      const mainTr0Mini = new Array(10).fill(null);
      let rem = f8_totalEmbarque - f1_forfait;
      let lastMainIdx = 0;
      for (let i = 0; i < 10; i++) {
        if (i === 0) {
          if (main.points[0].code && main.hasRoute) mainTr0Prevu[0] = rem;
        } else if (main.segments[i - 1].valid) {
          rem -= main.segments[i - 1].tr0;
          mainTr0Prevu[i] = rem;
          lastMainIdx = i;
        }
      }

      const dgmtTr0Prevu = new Array(5).fill(null);
      const dgmtTr0Mini = new Array(5).fill(null);
      let dRem = mainTr0Prevu[lastMainIdx] != null ? mainTr0Prevu[lastMainIdx] : rem;
      let lastDgmtIdx = 0;
      for (let i = 0; i < 5; i++) {
        if (i === 0) {
          if (dgmt.points[0].code && dgmt.segments[0].valid) dgmtTr0Prevu[0] = dRem;
        } else if (dgmt.segments[i - 1].valid) {
          dRem -= dgmt.segments[i - 1].tr0;
          dgmtTr0Prevu[i] = dRem;
          lastDgmtIdx = i;
        }
      }

      if (lastDgmtIdx > 0) {
        dgmtTr0Mini[lastDgmtIdx] = f5_resFinale;
        for (let i = lastDgmtIdx - 1; i >= 0; i--) {
          dgmtTr0Mini[i] = dgmtTr0Mini[i + 1] + dgmt.segments[i].tr0;
        }
      }

      const destMini = (lastDgmtIdx > 0) ? dgmtTr0Mini[0] : f5_resFinale;
      if (lastMainIdx > 0) {
        mainTr0Mini[lastMainIdx] = destMini;
        for (let i = lastMainIdx - 1; i >= 0; i--) {
          mainTr0Mini[i] = mainTr0Mini[i + 1] + main.segments[i].tr0;
        }
      }

      const dgmtCode = dgmt.hasRoute ? dgmt.lastPt : '';
      const dgmtDesc = dgmtCode && ptsIndex[dgmtCode] ? ptsIndex[dgmtCode].desc : '';

      return {
        regime: stageRegime,
        dep: main.firstPt || '',
        depDesc: main.firstDesc || '',
        arr: main.hasRoute ? main.lastPt : '',
        arrDesc: main.hasRoute ? main.lastDesc : '',
        dgmtCode,
        dgmtDesc,
        hasRoute: main.hasRoute,
        hasDgmt: dgmt.hasRoute,
        procedures: procInfo,
        main,
        dgmt,
        fuel: {
          unit,
          f1_forfait,
          f2_consoEtape,
          f3_resRoute,
          f4_dgmt,
          f5_resFinale,
          f6_totalMiniEtape,
          f6_totalMini12: null,
          f7_carbuSup,
          f8_totalEmbarque,
          compAvit,
          maxCapInUnit,
          overCapacity: f8_totalEmbarque > maxCapInUnit + 0.05,
          underMinimum: main.hasRoute && (f7_carbuSup < -0.05)
        },
        mainTr0Prevu,
        mainTr0Mini,
        mainMiniTotal: new Array(10).fill(null),
        dgmtTr0Prevu,
        dgmtTr0Mini,
        lastMainIdx,
        lastDgmtIdx
      };
    }

    const s1 = calcStage(state.etape1, false, null);
    const s2 = calcStage(state.etape2, true, s1);

    // EXACT EXCEL FORMULA Etape 1!C68:
    // SUM(E63, Etape2!E63, E64, Etape2!E64, E65, Etape2!E65, B66, Etape2!B66, Etape2!E67)
    if (s2.hasRoute) {
      s1.fuel.f6_totalMini12 =
        s1.fuel.f1_forfait + s2.fuel.f1_forfait +
        s1.fuel.f2_consoEtape + s2.fuel.f2_consoEtape +
        s1.fuel.f3_resRoute + s2.fuel.f3_resRoute +
        s1.fuel.f4_dgmt + s2.fuel.f4_dgmt +
        s2.fuel.f5_resFinale;
    }

    // EXACT EXCEL FORMULA Etape 1 mini total (I8, I11...):
    // When Etape 2 has a route AND Etape 2!J70 == 0 (no refuel): MAX(I44, Etape2!I7 + Etape2!E63)
    if (s2.hasRoute && s2.fuel.compAvit === 0 && s1.lastMainIdx > 0 && s2.mainTr0Mini[0] != null) {
      const s2StartNeed = s2.mainTr0Mini[0] + s2.fuel.f1_forfait;
      const s1DgmtNeed = s1.hasDgmt && s1.dgmtTr0Mini[0] != null ? s1.dgmtTr0Mini[0] : 0;
      s1.mainMiniTotal[s1.lastMainIdx] = Math.max(s1DgmtNeed, s2StartNeed);
      for (let i = s1.lastMainIdx - 1; i >= 0; i--) {
        s1.mainMiniTotal[i] = s1.mainMiniTotal[i + 1] + s1.main.segments[i].tr0;
      }
    }

    return { ac, regime: s1.regime, unit, density, consoCruise, etape1: s1, etape2: s2 };
  }

  function exportRouteToGPX(routeName, pointsList, ptsIndex) {
    const valid = pointsList
      .map(c => (c || '').trim().toUpperCase())
      .filter(Boolean)
      .map(c => ptsIndex[c])
      .filter(p => p && p.lat != null && p.lon != null);

    const lines = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<gpx version="1.1" creator="Log+Perfos FENNEC iPad App" xmlns="http://www.topografix.com/GPX/1/1">',
      `  <rte><name>${(routeName || 'Navigation').replace(/[<>&]/g, '')}</name>`
    ];
    valid.forEach(p => {
      lines.push(`    <rtept lat="${p.lat}" lon="${p.lon}"><name>${p.code}</name></rtept>`);
    });
    lines.push('  </rte>', '</gpx>');
    return lines.join('\n');
  }

  function parseGPX(xmlText) {
    const parser = new DOMParser();
    const doc = parser.parseFromString(xmlText, 'application/xml');
    const nodes = doc.querySelectorAll('rtept, wpt, trkpt');
    const out = [];
    nodes.forEach(n => {
      const nameEl = n.querySelector('name');
      const lat = parseFloat(n.getAttribute('lat'));
      const lon = parseFloat(n.getAttribute('lon'));
      const code = nameEl ? nameEl.textContent.trim().toUpperCase() : '';
      if (code || (!isNaN(lat) && !isNaN(lon))) {
        out.push({ code, lat, lon });
      }
    });
    return out;
  }

  global.NavEngine = {
    norm360,
    normDegInt,
    estimateDeclination,
    parseCoord,
    formatDMS,
    formatDMSPretty,
    toMorse,
    buildPointsIndex,
    computeSegmentGeo,
    convertFuel,
    defaultFinalReserve,
    computeNavigation,
    exportRouteToGPX,
    parseGPX
  };
})(window);
