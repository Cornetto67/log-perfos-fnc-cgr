/* ==========================================================================
   fennec.js — Moteur de calcul Performances & Centrage AS-555 Fennec
   Reproduction fidèle des 21 feuilles de courbes constructeur + Centrage
   ========================================================================== */

(function (global) {
  'use strict';

  const C = () => global.FENNEC_CURVES;

  // Binary-search linear interpolation on flat sorted array [x0, y0, x1, y1, ...]
  // Returns { val, outLow, outHigh }
  function interp1D(flat, x, clampLow = false, clampHigh = false) {
    const n = flat.length / 2;
    if (n === 0) return null;
    if (x < flat[0]) {
      if (clampLow) return flat[1];
      return null;
    }
    if (x > flat[(n - 1) * 2]) {
      if (clampHigh) return flat[(n - 1) * 2 + 1];
      return null;
    }
    let lo = 0, hi = n - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const mx = flat[mid * 2];
      if (mx === x) return flat[mid * 2 + 1];
      if (mx < x) lo = mid + 1;
      else hi = mid - 1;
    }
    // hi < lo; flat[hi*2] <= x <= flat[lo*2]
    const i0 = Math.max(0, hi);
    const i1 = Math.min(n - 1, lo);
    if (i0 === i1) return flat[i0 * 2 + 1];
    const x0 = flat[i0 * 2], y0 = flat[i0 * 2 + 1];
    const x1 = flat[i1 * 2], y1 = flat[i1 * 2 + 1];
    if (x1 === x0) return y0;
    return y0 + ((x - x0) / (x1 - x0)) * (y1 - y0);
  }

  // 2D interpolation across a family of curves [{p: param, d: [x0,y0,...]}, ...]
  // Finds bracketing curves p0 <= param <= p1 (works ascending or descending p!)
  function interp2D(series, param, x, opts = {}) {
    const { clampParamLow = false, clampParamHigh = false, clampXLow = false, clampXHigh = false } = opts;
    if (!series || !series.length) return null;

    // Sort by param ascending without mutating original
    const s = series.slice().sort((a, b) => a.p - b.p);
    let p = param;
    if (p < s[0].p) {
      if (!clampParamLow) return null;
      p = s[0].p;
    }
    if (p > s[s.length - 1].p) {
      if (!clampParamHigh) return null;
      p = s[s.length - 1].p;
    }

    // Find bracket
    let i0 = 0, i1 = 0;
    for (let i = 0; i < s.length - 1; i++) {
      if (p >= s[i].p && p <= s[i + 1].p) {
        i0 = i;
        i1 = i + 1;
        break;
      }
    }
    if (p === s[s.length - 1].p) {
      i0 = i1 = s.length - 1;
    }

    if (i0 === i1 || s[i0].p === s[i1].p) {
      return interp1D(s[i0].d, x, clampXLow, clampXHigh);
    }

    const y0 = interp1D(s[i0].d, x, clampXLow, clampXHigh);
    const y1 = interp1D(s[i1].d, x, clampXLow, clampXHigh);
    if (y0 == null && y1 == null) return null;
    if (y0 == null) return y1;
    if (y1 == null) return y0;

    const t = (p - s[i0].p) / (s[i1].p - s[i0].p);
    return y0 + t * (y1 - y0);
  }

  function roundStep(val, step) {
    if (val == null || isNaN(val)) return null;
    return Math.round(val / step) * step;
  }

  function floorStep(val, step) {
    if (val == null || isNaN(val)) return null;
    return Math.floor(val / step) * step;
  }

  function calcZp(altFt, qnh) {
    return Math.round(((1013 - (qnh || 1013)) * 28 + (altFt || 0)) / 10) * 10;
  }

  // ------------------------------------------------------------------
  // CG Envelope Check (exact piecewise linear limits from Centrage sheet)
  // ------------------------------------------------------------------
  function getCgLimits(mass) {
    // Forward limit (same for IFR & VFR)
    // 1200..2150 -> 3.17, 2150..2600 -> linear 3.17..3.26
    let fwd = 3.17;
    if (mass > 2150) {
      fwd = 3.17 + ((mass - 2150) / (2600 - 2150)) * (3.26 - 3.17);
    }
    // Aft VFR Internal: 1200..1500 -> 3.54; 1500..2050 -> 3.54..3.47; 2050..2600 -> 3.47..3.44
    let aftVfrInt = 3.54;
    if (mass > 1500 && mass <= 2050) {
      aftVfrInt = 3.54 - ((mass - 1500) / (2050 - 1500)) * (3.54 - 3.47);
    } else if (mass > 2050) {
      aftVfrInt = 3.47 - ((mass - 2050) / (2600 - 2050)) * (3.47 - 3.44);
    }
    // Aft IFR Internal: 1200..1800 -> 3.49; 1800..2600 -> 3.49..3.44
    let aftIfrInt = 3.49;
    if (mass > 1800) {
      aftIfrInt = 3.49 - ((mass - 1800) / (2600 - 1800)) * (3.49 - 3.44);
    }
    // Aft VFR External (sling): 3.54 up to 2200, then 3.49 at 2600
    let aftVfrExt = mass <= 2200 ? 3.54 : 3.54 - ((mass - 2200) / 400) * 0.05;

    return { fwd, aftVfrInt, aftIfrInt, aftVfrExt };
  }

  // ------------------------------------------------------------------
  // Individual Curve Calculators (all 21 workbook sheets)
  // ------------------------------------------------------------------
  function calcMasseCorrigee(zp, temp, mass) {
    const mc = C().masseCorrigee;
    if (temp < -40 || temp > 50 || zp < -1000 || zp > 20000) return null;
    if (mass < 1400 || mass > 2600) return null;
    const y = interp2D(mc.zp, zp, temp, { clampParamLow: true, clampParamHigh: true, clampXLow: true, clampXHigh: true });
    if (y == null) return null;
    const raw = interp2D(mc.mass, mass, y, { clampParamLow: true, clampParamHigh: true, clampXLow: true, clampXHigh: true });
    if (raw == null) return null;
    return roundStep(raw, 20);
  }

  function calcMaxMassDegagee(zp, temp) {
    if (temp > 50 || zp > 10000) return 'Hors limites';
    const tClamped = Math.max(-20, temp);
    const zClamped = Math.max(0, zp);
    const val = interp2D(C().zpDegagee, tClamped, zClamped, { clampParamLow: true, clampParamHigh: true, clampXLow: true });
    if (val == null) return 2600;
    return Math.min(2600, roundStep(val, 10));
  }

  function calcMaxMassDegageeEcole(zp, temp) {
    if (temp < -40 || temp > 50 || zp > 15000) return 'Hors limites';
    const zClamped = Math.max(-1000, zp);
    const val = interp2D(C().degageeEcole, temp, zClamped, { clampParamLow: true, clampParamHigh: true, clampXLow: true });
    if (val == null) return 'Hors limites';
    return Math.min(2600, roundStep(val, 10));
  }

  function calcMaxMassPonctuel(zp, temp) {
    if (temp > 50 || zp > 10000) return 'Hors limites';
    const zClamped = Math.max(0, zp);
    const hv = interp1D(C().ponctuel.hv, zClamped, true, true);
    let mTemp = 2600;
    if (temp >= 0) {
      const v = interp2D(C().ponctuel.temp, temp, zClamped, { clampParamLow: true, clampParamHigh: true, clampXLow: true });
      if (v != null) mTemp = v;
      else return 'Hors limites';
    }
    const res = Math.min(2600, hv != null ? hv : 2600, mTemp);
    return roundStep(res, 10);
  }

  function calcMaxMassPonctuelEcole(zp, temp) {
    if (temp < -40 || temp > 50 || zp > 12000) return 'Hors limites';
    const zClamped = Math.max(-1000, zp);
    const val = interp2D(C().ponctuelEcole, temp, zClamped, { clampParamLow: true, clampParamHigh: true, clampXLow: true });
    if (val == null) return 'Hors limites';
    return Math.min(2600, roundStep(val, 10));
  }

  function calcDes2Alt(mass, temp) {
    if (temp < -40 || temp > 40 || mass < 1600 || mass > 2600) return 'Hors limites';
    const v = interp2D(C().des2.alt, temp, mass, { clampParamLow: true, clampParamHigh: true, clampXLow: true, clampXHigh: true });
    return v == null ? 'Hors limites' : roundStep(v, 10);
  }

  function calcDes2Mass(zp, temp) {
    if (temp < -40 || temp > 40) return 'Hors limites';
    const v = interp2D(C().des2.mass, temp, Math.max(-1000, zp), { clampParamLow: true, clampParamHigh: true, clampXLow: true });
    return v == null ? 'Hors limites' : Math.min(2600, roundStep(v, 10));
  }

  function calcHes2Alt(mass, temp) {
    if (temp < -40 || temp > 50 || mass < 1600 || mass > 2600) return 'Hors limites';
    const v = interp2D(C().hes2.alt, temp, mass, { clampParamLow: true, clampParamHigh: true, clampXLow: true, clampXHigh: true });
    return v == null ? 'Hors limites' : roundStep(v, 10);
  }

  function calcHes2Mass(zp, temp) {
    if (temp < -40 || temp > 50) return 'Hors limites';
    const v = interp2D(C().hes2.mass, temp, Math.max(-1000, zp), { clampParamLow: true, clampParamHigh: true, clampXLow: true });
    return v == null ? 'Hors limites' : Math.min(2600, roundStep(v, 10));
  }

  function calcDes1Mass(zp, temp) {
    if (temp < -40 || temp > 50) return 'Hors limites';
    const v = interp2D(C().des1, temp, Math.max(-1000, zp), { clampParamLow: true, clampParamHigh: true, clampXLow: true });
    return v == null ? 'Hors limites' : Math.min(2600, roundStep(v, 10));
  }

  function calcHes1Mass(zp, temp, windEff) {
    if (temp < -40 || temp > 50) return 'Hors limites';
    const base = interp2D(C().hes1.base, temp, Math.max(-1000, zp), { clampParamLow: true, clampParamHigh: true, clampXLow: true });
    if (base == null) return 'Hors limites';
    if (!windEff || windEff <= 0) return Math.min(2600, roundStep(base, 10));
    const w = Math.min(30, windEff);
    const adj = interp2D(C().hes1.wind, base, w, { clampParamLow: true, clampParamHigh: true, clampXLow: true, clampXHigh: true });
    return Math.min(2600, roundStep(adj != null ? adj : base, 10));
  }

  function calcDA50(zp, temp, windEff) {
    if (temp < -40 || temp > 40 || zp > 8000) return 'Hors limites';
    const base = interp2D(C().da50.base, temp, Math.max(-1000, zp), { clampParamLow: true, clampParamHigh: true, clampXLow: true });
    if (base == null) return 'Hors limites';
    const w = Math.max(0, Math.min(30, windEff || 0));
    const adj = w > 0
      ? interp2D(C().da50.wind, base, w, { clampParamLow: true, clampParamHigh: true, clampXLow: true, clampXHigh: true })
      : base;
    return roundStep(adj != null ? adj : base, 10);
  }

  function calcDAA(zp, temp, windEff) {
    if (temp < -40 || temp > 40 || zp > 8000) return 'Hors limites';
    const base = interp2D(C().daa.base, temp, Math.max(-1000, zp), { clampParamLow: true, clampParamHigh: true, clampXLow: true });
    if (base == null) return 'Hors limites';
    const w = Math.max(0, Math.min(30, windEff || 0));
    const adj = w > 0
      ? interp2D(C().daa.wind, base, w, { clampParamLow: true, clampParamHigh: true, clampXLow: true, clampXHigh: true })
      : base;
    return roundStep(adj != null ? adj : base, 10);
  }

  function calcDF35(zp, temp, mass) {
    if (temp < -40 || temp > 50 || zp > 8000 || mass < 1600 || mass > 2600) return 'Hors limites';
    const y = interp2D(C().df35.zp, Math.max(0, zp), temp, { clampParamLow: true, clampParamHigh: true, clampXLow: true, clampXHigh: true });
    if (y == null) return 'Hors limites';
    const v = interp2D(C().df35.mass, mass, y, { clampParamLow: true, clampParamHigh: true, clampXLow: true, clampXHigh: true });
    return v == null ? 'Hors limites' : roundStep(v, 10);
  }

  // Generic VZ curve lookup + option drag penalties
  function calcVZ(curveKey, zp, temp, masseCorr, opts, isBi) {
    const tbl = C()[curveKey];
    if (!tbl || temp < -40 || temp > 50 || zp > 20000 || masseCorr == null) return 'Hors limites';
    if (masseCorr < 1400 || masseCorr > 3200) return 'Hors limites';
    const zClamped = Math.max(0, zp);
    const y = interp2D(tbl.zp, zClamped, temp, { clampParamLow: true, clampParamHigh: true, clampXLow: true });
    if (y == null) return 'Voir courbes';
    let vz = interp2D(tbl.mass, masseCorr, y, { clampParamLow: true, clampParamHigh: true });
    if (vz == null) return 'Voir courbes';

    // Option drag penalties (exact workbook formulas)
    if (opts) {
      if (opts.canon) vz -= 150;
      if (opts.treuil) vz -= (isBi ? 100 : 20);
      const pct = isBi ? 0.07 : 0.10;
      if (opts.flirChlio) vz -= vz * pct;
      if (opts.flirUltra) vz -= vz * pct;
      if (opts.wescam) vz -= vz * pct;
    }
    return roundStep(vz, 10);
  }

  // Altitude de stabilisation (1 GTM 65 kt Vz = 50 ft/min, lapse rate -2°C / 1000 ft)
  function calcAltiStab(zp0, temp0, mass, opts) {
    if (mass < 1400 || mass > 2600) return 'Hors limites';
    let prevZ = null, prevVz = null;
    for (let z = 0; z <= 20000; z += 500) {
      const tz = temp0 - ((z - zp0) / 1000) * 2;
      const mc = calcMasseCorrigee(z, tz, mass);
      if (mc == null) continue;
      const vz = calcVZ('vz1_65', z, tz, mc, opts, false);
      if (typeof vz !== 'number') continue;
      if (vz <= 50) {
        if (prevZ == null) return z;
        // Linear interpolation to Vz = 50
        const frac = (prevVz - 50) / Math.max(1, prevVz - vz);
        const zStab = prevZ + frac * (z - prevZ);
        return roundStep(zStab, 100);
      }
      prevZ = z;
      prevVz = vz;
    }
    return prevZ != null ? '> 20000' : 'Hors limites';
  }

  // Perte de hauteur en stationnaire (Normal & Ecole)
  // X-axis is Temp (-40..50), parameter is Mass (1600..2600 normal, 1600..2300 ecole)
  function calcPerteStatio(temp, mass, windEff, isEcole) {
    const tbl = isEcole ? C().perteStatioEcole : C().perteStatio;
    const maxM = isEcole ? 2300 : 2600;
    if (mass > maxM || mass < 1600 || temp < -40 || temp > 50) return 'Hors limites';
    const base = interp2D(tbl.mass, mass, temp, { clampParamLow: true, clampParamHigh: true, clampXLow: true });
    if (base == null) return 'Hors limites';
    if (!windEff || windEff <= 0) {
      return roundStep(base, 5);
    }
    const w = Math.min(30, windEff);
    const adj = interp2D(tbl.wind, base, w, { clampParamLow: true, clampParamHigh: true, clampXLow: true, clampXHigh: true });
    return adj == null ? roundStep(base, 5) : roundStep(adj, 5);
  }

  // Domaine Hauteur Vitesse (DHV)
  function calcDHV(zp, mass) {
    if (mass < 2300) {
      return { status: 'OK', high: 0, low: 0, kneeV: 0, kneeH: 0, note: 'Masse < 2300 kg' };
    }
    if (mass > 2600 || zp > 10000) {
      return { status: 'Hors limites', high: null, low: null, kneeV: 50, kneeH: 30 };
    }
    const zClamped = Math.max(0, zp);
    const refX = interp2D(C().dhv.mass, mass, zClamped, { clampParamLow: true, clampParamHigh: true, clampXLow: true });
    if (refX == null) {
      return { status: 'OK', high: 0, low: 0, kneeV: 0, kneeH: 0, note: 'Hors zone HV' };
    }
    const high = interp1D(C().dhv.high, refX, true, true);
    const low = interp1D(C().dhv.low, refX, true, true);
    return {
      status: 'ACTIF',
      high: high != null ? Math.round(high) : null,
      low: low != null ? Math.round(low) : null,
      kneeV: 30,
      kneeH: 50
    };
  }

  // Fuel limit helper: if mass >= maxMass, compute fuel L at which mass == maxMass
  function fuelForLimit(mass, maxMass, fuelL, density) {
    if (typeof maxMass !== 'number') return '—';
    if (mass <= maxMass) return 'OK';
    const remL = fuelL - (mass - maxMass) / (density || 0.79);
    if (remL < 0) return 'JAMAIS';
    return roundStep(remL, 10) + ' L';
  }

  // ------------------------------------------------------------------
  // Full 3-column Fennec Perfo calculation (Départ, Arrivée, Dégagement)
  // ------------------------------------------------------------------
  function computeFennecPerfo(perfoState, navStage, tailObj, density, regime) {
    const d = density || 0.79;
    const emptyMass = tailObj ? tailObj.mass : 1731;
    const emptyCg = tailObj ? tailObj.cg : 3.484;

    // Starting fuel in Liters from navStage
    const startFuelL = global.NavEngine.convertFuel(
      navStage.fuel.f8_totalEmbarque,
      navStage.fuel.unit,
      'L',
      730,
      d
    );
    const forfaitL = Math.round(global.NavEngine.convertFuel(
      navStage.fuel.f1_forfait,
      navStage.fuel.unit,
      'L',
      730,
      d
    ));

    const durStageMin = navStage.main.totals.tc || 0;
    const durDgmtMin = navStage.dgmt.totals.tc || 0;
    const consoLH = Number(perfoState.consoLH) || 190;
    const dgmtConsoLH = Number(perfoState.dgmtConsoLH) || 190;

    const burnStageL = (durStageMin / 60) * consoLH;
    const burnDgmtL = (durDgmtMin / 60) * dgmtConsoLH;

    // Tank split (AV max 330L, AR remainder up to 400L) matching Centrage sheet!
    // At Depart: AV = min(330, startFuelL/2), AR = startFuelL - AV
    const av0 = Math.min(330, startFuelL / 2);
    const ar0 = Math.max(0, startFuelL - av0);
    // Burn is split 50/50 between AV and AR tanks (after taxi forfait)
    const av1 = av0 - (forfaitL + burnStageL) / 2;
    const ar1 = ar0 - (forfaitL + burnStageL) / 2;
    const av2 = av1 - burnDgmtL / 2;
    const ar2 = ar1 - burnDgmtL / 2;

    const fuelTanks = [
      { av: av0, ar: ar0, avDisp: av0 < 45 ? 'COMB AV' : roundStep(av0, 5), arDisp: ar0 < 45 ? 'COMB AR' : roundStep(ar0, 5) },
      { av: av1, ar: ar1, avDisp: av1 < 45 ? 'COMB AV' : roundStep(av1, 5), arDisp: ar1 < 45 ? 'COMB AR' : roundStep(ar1, 5) },
      { av: av2, ar: ar2, avDisp: av2 < 45 ? 'COMB AV' : roundStep(av2, 5), arDisp: ar2 < 45 ? 'COMB AR' : roundStep(ar2, 5) }
    ];

    const opts = perfoState.opts;
    const labels = [
      navStage.dep || 'Départ',
      navStage.arr || 'Arrivée',
      navStage.dgmtCode || 'Dégagement'
    ];

    const cols = [0, 1, 2].map(idx => {
      const inp = perfoState.cols[idx];
      const temp = Number(inp.temp) || 0;
      const alt = Number(inp.alt) || 0;
      const qnh = Number(inp.qnh) || 1013;
      const wind = Number(inp.wind) || 0;
      const windPct = Number(inp.windPct) || 50;
      const windEff = wind * (windPct / 100);
      const zp = calcZp(alt, qnh);

      const avL = Math.max(0, fuelTanks[idx].av);
      const arL = Math.max(0, fuelTanks[idx].ar);
      const totalFuelL = (typeof fuelTanks[idx].avDisp === 'number' && typeof fuelTanks[idx].arDisp === 'number')
        ? fuelTanks[idx].avDisp + fuelTanks[idx].arDisp
        : Math.max(0, avL + arL);
      const totalFuelPct = Math.round(totalFuelL / 7.3);

      // Weight & CG items (exact arms from Centrage sheet)
      const mCrew = Number(perfoState.crew[idx]) || 0;
      const mPax = Number(perfoState.pax[idx]) || 0;
      const mFret = Number(perfoState.fret[idx]) || 0;
      const mSouteG = Number(perfoState.souteG[idx]) || 0;
      const mSouteD = Number(perfoState.souteD[idx]) || 0;
      const mSouteAR = Number(perfoState.souteAR[idx]) || 0;

      const mTreuil = opts.treuil ? 36 : 0;
      const mTreuilLoad = opts.treuil ? (Number(opts.treuilLoad[idx]) || 0) : 0;
      const mCargo = opts.cargo ? 13.3 : 0;
      const mCargoLoad = opts.cargo ? (Number(opts.cargoLoad[idx]) || 0) : 0;
      const mConv = opts.conv ? 35 : 0;
      const mConvFuel = opts.conv ? (Number(opts.convL[idx]) || 0) * d : 0;
      const mFlotta = opts.flotta ? 67.4 : 0;
      const mCanon = opts.canon ? 174 : 0;
      const mMun = opts.canon ? (Number(opts.munitions[idx]) || 0) * (78 / 240) : 0;
      const mFlirChlio = opts.flirChlio ? 111 : 0;
      const mFlirUltra = opts.flirUltra ? 55 : 0;
      const mWescam = opts.wescam ? 68 : 0;

      const mFuelAV = (typeof fuelTanks[idx].avDisp === 'number' ? fuelTanks[idx].avDisp : avL) * d;
      const mFuelAR = (typeof fuelTanks[idx].arDisp === 'number' ? fuelTanks[idx].arDisp : arL) * d;

      const items = [
        [emptyMass, emptyCg],
        [mCrew, 1.55],
        [mFret, 2.25],
        [mConv + mConvFuel, 2.32],
        [mPax, 2.54],
        [mTreuil + mTreuilLoad, 2.76],
        [mSouteG + mSouteD, 3.20],
        [mCargo + mCargoLoad, 3.33],
        [mFuelAV, 3.24],
        [mFuelAR, 3.85],
        [mSouteAR, 4.60],
        [mFlotta, 3.365],
        [mCanon + mMun, 2.23],
        [mFlirChlio, 2.80],
        [mFlirUltra, 2.41],
        [mWescam, 4.318]
      ];

      let massRaw = 0;
      let moment = 0;
      for (const [m, arm] of items) {
        massRaw += m;
        moment += m * arm;
      }
      const mass = roundStep(massRaw, 5);
      const cg = massRaw > 0 ? Math.round((moment / massRaw) * 1000) / 1000 : 0;
      const cgLim = getCgLimits(massRaw);
      const aftLim = (regime === 'IFR') ? cgLim.aftIfrInt : (mCargoLoad > 0 ? cgLim.aftVfrExt : cgLim.aftVfrInt);
      const cgOk = massRaw <= 2600 && massRaw >= 1200 && cg >= cgLim.fwd && cg <= aftLim;
      const massOk = massRaw <= 2600;

      // Zero-fuel mass (for Perte Statio fuel table 700L -> 50L)
      const zfw = massRaw - (mFuelAV + mFuelAR);

      // Performance curves
      const masseCorr = calcMasseCorrigee(zp, temp, Math.min(2600, mass));
      const maxDeg = calcMaxMassDegagee(zp, temp);
      const maxDegEco = calcMaxMassDegageeEcole(zp, temp);
      const maxPonc = calcMaxMassPonctuel(zp, temp);
      const maxPoncEco = calcMaxMassPonctuelEcole(zp, temp);

      const des2Alt = calcDes2Alt(Math.min(2600, mass), temp);
      const des2Mass = calcDes2Mass(zp, temp);
      const hes2Alt = calcHes2Alt(Math.min(2600, mass), temp);
      const hes2Mass = calcHes2Mass(zp, temp);
      const des1Mass = calcDes1Mass(zp, temp);
      const hes1Mass = calcHes1Mass(zp, temp, windEff);

      const da50 = calcDA50(zp, temp, windEff);
      const daa = calcDAA(zp, temp, windEff);
      const df35 = calcDF35(zp, temp, Math.min(2600, mass));

      const vz2_55 = calcVZ('vz2_55', zp, temp, masseCorr, opts, true);
      const vz1_55 = calcVZ('vz1_55', zp, temp, masseCorr, opts, false);
      const vz2_65 = calcVZ('vz2_65', zp, temp, masseCorr, opts, true);
      const vz1_65 = calcVZ('vz1_65', zp, temp, masseCorr, opts, false);
      const vz1_55_eco = calcVZ('vz1_55_eco', zp, temp, masseCorr, opts, false);
      const vz1_65_eco = calcVZ('vz1_65_eco', zp, temp, masseCorr, opts, false);

      const altiStab = calcAltiStab(zp, temp, Math.min(2600, mass), opts);
      const perteStatio = calcPerteStatio(temp, mass, windEff, false);
      const perteStatioEco = calcPerteStatio(temp, mass, windEff, true);
      const dhv = calcDHV(zp, mass);

      // Fuel-step Perte Statio table for Perfo CIEH (700L down to 50L step 50L)
      const perteTable = [];
      for (let fL = 700; fL >= 50; fL -= 50) {
        const mAtF = roundStep(zfw + fL * d, 5);
        perteTable.push({
          fuelL: fL,
          fuelPct: Math.round(fL / 7.3),
          mass: mAtF,
          normal: mAtF <= 2600 ? calcPerteStatio(temp, mAtF, windEff, false) : 'M > 2600',
          ecole: mAtF <= 2300 ? calcPerteStatio(temp, mAtF, windEff, true) : 'Hors lim.'
        });
      }

      return {
        label: labels[idx],
        temp, alt, qnh, wind, windPct, windEff, zp,
        fuelAV: fuelTanks[idx].avDisp,
        fuelAR: fuelTanks[idx].arDisp,
        fuelAVPct: typeof fuelTanks[idx].avDisp === 'number' ? Math.round(fuelTanks[idx].avDisp / 7.3) : '< 45L',
        fuelARPct: typeof fuelTanks[idx].arDisp === 'number' ? Math.round(fuelTanks[idx].arDisp / 7.3) : '< 45L',
        totalFuelL: Math.round(totalFuelL),
        totalFuelPct,
        mass,
        massRaw: Math.round(massRaw),
        zfw: Math.round(zfw),
        cg,
        cgLim,
        aftLim,
        cgOk,
        massOk,
        masseCorr,
        maxDeg, maxDegFuel: fuelForLimit(mass, maxDeg, totalFuelL, d),
        maxDegEco, maxDegEcoFuel: fuelForLimit(mass, maxDegEco, totalFuelL, d),
        maxPonc, maxPoncFuel: fuelForLimit(mass, maxPonc, totalFuelL, d),
        maxPoncEco, maxPoncEcoFuel: fuelForLimit(mass, maxPoncEco, totalFuelL, d),
        des2Alt, des2Mass, des2Fuel: fuelForLimit(mass, des2Mass, totalFuelL, d),
        hes2Alt, hes2Mass, hes2Fuel: fuelForLimit(mass, hes2Mass, totalFuelL, d),
        des1Mass, des1Fuel: fuelForLimit(mass, des1Mass, totalFuelL, d),
        hes1Mass, hes1Fuel: fuelForLimit(mass, hes1Mass, totalFuelL, d),
        da50, daa, df35,
        vz2_55, vz1_55, vz2_65, vz1_65, vz1_55_eco, vz1_65_eco,
        altiStab,
        perteStatio,
        perteStatioEco,
        dhv,
        perteTable
      };
    });

    return {
      tailObj,
      emptyMass,
      emptyCg,
      density: d,
      forfaitL,
      durStageMin,
      durDgmtMin,
      cols
    };
  }

  // Inline SVG generator for Fennec Height-Velocity (Domaine H/V) diagram
  function renderDHVSvg(dhv, label) {
    const W = 320, H = 200;
    const padL = 42, padR = 16, padT = 20, padB = 32;
    const pw = W - padL - padR, ph = H - padT - padB;
    const maxV = 60, maxH = 400;
    const xOf = v => padL + (v / maxV) * pw;
    const yOf = h => padT + ph - (h / maxH) * ph;

    let zoneHtml = '';
    if (dhv && dhv.status === 'ACTIF' && dhv.high != null && dhv.low != null) {
      const hHi = Math.min(maxH, dhv.high);
      const hLo = Math.max(0, dhv.low);
      const kneeV = dhv.kneeV || 30;
      const kneeH = dhv.kneeH || 50;
      // Classic H-V shaded avoid zone polygon
      const pts = [
        `${xOf(0)},${yOf(hHi)}`,
        `${xOf(kneeV)},${yOf(kneeH)}`,
        `${xOf(0)},${yOf(hLo)}`
      ].join(' ');
      zoneHtml = `
        <polygon points="${pts}" fill="rgba(220,38,38,0.22)" stroke="#dc2626" stroke-width="2"/>
        <circle cx="${xOf(0)}" cy="${yOf(hHi)}" r="4" fill="#dc2626"/>
        <circle cx="${xOf(0)}" cy="${yOf(hLo)}" r="4" fill="#dc2626"/>
        <circle cx="${xOf(kneeV)}" cy="${yOf(kneeH)}" r="4" fill="#dc2626"/>
        <text x="${xOf(2)}" y="${yOf(hHi) - 5}" font-size="11" font-weight="700" fill="#b91c1c">${dhv.high} ft</text>
        <text x="${xOf(2)}" y="${yOf(hLo) + 12}" font-size="11" font-weight="700" fill="#b91c1c">${dhv.low} ft</text>
        <text x="${xOf(kneeV) + 5}" y="${yOf(kneeH) + 4}" font-size="10" font-weight="700" fill="#b91c1c">${kneeH} ft / ${kneeV} kt</text>
      `;
    } else if (dhv && dhv.status === 'OK') {
      zoneHtml = `<text x="${W / 2}" y="${H / 2}" text-anchor="middle" font-size="12" font-weight="700" fill="#15803d">Zone H/V réduite (${dhv.note || 'OK'})</text>`;
    } else {
      zoneHtml = `<text x="${W / 2}" y="${H / 2}" text-anchor="middle" font-size="12" font-weight="700" fill="#dc2626">Hors limites DHV</text>`;
    }

    let grid = '';
    for (let h = 0; h <= maxH; h += 100) {
      grid += `<line x1="${padL}" y1="${yOf(h)}" x2="${W - padR}" y2="${yOf(h)}" stroke="currentColor" stroke-opacity="0.12"/>`;
      grid += `<text x="${padL - 5}" y="${yOf(h) + 3}" text-anchor="end" font-size="9" fill="currentColor" opacity="0.7">${h}</text>`;
    }
    for (let v = 0; v <= maxV; v += 10) {
      grid += `<line x1="${xOf(v)}" y1="${padT}" x2="${xOf(v)}" y2="${H - padB}" stroke="currentColor" stroke-opacity="0.12"/>`;
      grid += `<text x="${xOf(v)}" y="${H - padB + 12}" text-anchor="middle" font-size="9" fill="currentColor" opacity="0.7">${v}</text>`;
    }

    return `<svg viewBox="0 0 ${W} ${H}" class="dhv-svg" role="img" aria-label="Domaine Hauteur Vitesse ${label || ''}">
      ${grid}
      <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${H - padB}" stroke="currentColor" stroke-width="1.5"/>
      <line x1="${padL}" y1="${H - padB}" x2="${W - padR}" y2="${H - padB}" stroke="currentColor" stroke-width="1.5"/>
      ${zoneHtml}
      <text x="${W / 2}" y="${H - 4}" text-anchor="middle" font-size="10" fill="currentColor" opacity="0.8">Vitesse Vi (kt)</text>
      <text x="12" y="${H / 2}" text-anchor="middle" font-size="10" fill="currentColor" opacity="0.8" transform="rotate(-90 12 ${H / 2})">Hauteur (ft)</text>
      ${label ? `<text x="${W - padR}" y="13" text-anchor="end" font-size="10" font-weight="700" fill="currentColor">${label}</text>` : ''}
    </svg>`;
  }

  // Inline SVG generator for Fennec Weight & CG Envelope
  function renderCgEnvelopeSvg(cols, regime) {
    const W = 340, H = 210;
    const padL = 44, padR = 16, padT = 18, padB = 30;
    const pw = W - padL - padR, ph = H - padT - padB;
    const minX = 3.12, maxX = 3.58;
    const minY = 1200, maxY = 2700;
    const xOf = cg => padL + ((cg - minX) / (maxX - minX)) * pw;
    const yOf = m => padT + ph - ((m - minY) / (maxY - minY)) * ph;

    // VFR Envelope polygon
    const vfrPts = [
      [3.17, 1200], [3.17, 2150], [3.26, 2600],
      [3.44, 2600], [3.47, 2050], [3.54, 1500], [3.54, 1200]
    ].map(([x, y]) => `${xOf(x)},${yOf(y)}`).join(' ');

    // IFR Aft line
    const ifrPts = [
      [3.17, 1200], [3.17, 2150], [3.26, 2600],
      [3.44, 2600], [3.49, 1800], [3.49, 1200]
    ].map(([x, y]) => `${xOf(x)},${yOf(y)}`).join(' ');

    let grid = '';
    for (let m = 1200; m <= 2600; m += 200) {
      grid += `<line x1="${padL}" y1="${yOf(m)}" x2="${W - padR}" y2="${yOf(m)}" stroke="currentColor" stroke-opacity="0.1"/>`;
      grid += `<text x="${padL - 5}" y="${yOf(m) + 3}" text-anchor="end" font-size="9" fill="currentColor" opacity="0.7">${m}</text>`;
    }
    for (let x = 3.15; x <= 3.56; x += 0.05) {
      grid += `<line x1="${xOf(x)}" y1="${padT}" x2="${xOf(x)}" y2="${H - padB}" stroke="currentColor" stroke-opacity="0.1"/>`;
      grid += `<text x="${xOf(x)}" y="${H - padB + 12}" text-anchor="middle" font-size="9" fill="currentColor" opacity="0.7">${x.toFixed(2)}</text>`;
    }

    const colors = ['#2563eb', '#16a34a', '#d97706'];
    const tags = ['Dép', 'Arr', 'Dég'];
    let dots = '';
    let pathPts = [];
    cols.forEach((c, i) => {
      const cx = xOf(Math.max(minX, Math.min(maxX, c.cg)));
      const cy = yOf(Math.max(minY, Math.min(maxY, c.massRaw)));
      pathPts.push(`${cx},${cy}`);
      dots += `<circle cx="${cx}" cy="${cy}" r="5" fill="${c.cgOk ? colors[i] : '#dc2626'}" stroke="#fff" stroke-width="1.5"/>`;
      dots += `<text x="${cx + 7}" y="${cy + (i === 1 ? 10 : -4)}" font-size="9" font-weight="700" fill="${c.cgOk ? colors[i] : '#dc2626'}">${tags[i]}</text>`;
    });

    return `<svg viewBox="0 0 ${W} ${H}" class="cg-svg" role="img" aria-label="Domaine de centrage Fennec">
      ${grid}
      <polygon points="${vfrPts}" fill="rgba(34,197,94,0.12)" stroke="#16a34a" stroke-width="1.5" stroke-dasharray="4 2"/>
      <polygon points="${ifrPts}" fill="rgba(37,99,235,0.12)" stroke="#2563eb" stroke-width="1.8"/>
      <polyline points="${pathPts.join(' ')}" fill="none" stroke="#0f172a" stroke-width="1.5" stroke-dasharray="3 2"/>
      ${dots}
      <text x="${W / 2}" y="${H - 4}" text-anchor="middle" font-size="10" fill="currentColor" opacity="0.8">Centrage (m) — Bleu: IFR / Vert: VFR</text>
      <text x="12" y="${H / 2}" text-anchor="middle" font-size="10" fill="currentColor" opacity="0.8" transform="rotate(-90 12 ${H / 2})">Masse (kg)</text>
    </svg>`;
  }

  global.FennecEngine = {
    calcZp,
    getCgLimits,
    calcMasseCorrigee,
    computeFennecPerfo,
    renderDHVSvg,
    renderCgEnvelopeSvg
  };
})(window);
