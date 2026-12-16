/* ==========================================================================
   efb-v2/js/efb_live.js — Moteur Carton IFR Live & Vues Cockpit Portrait
   - Ne modifie JAMAIS la préparation théorique (state reste 100 % figé !)
   - Recalcule en direct les 21 courbes exactes AS-555 Fennec (FennecEngine) :
       • En route (Instantané) : TR0 actuel + OAT réelle + Alt/QNH -> ALTI STAB. N-1
       • Arrivée & Dégagement : Kéro réactualisé (direct ou auto depuis TR0 + ETE)
         + OAT réelle + QNH réel (Zp auto) + Vent réel -> Carton IFR complet + Δ Prépa
   ========================================================================== */

(function (global) {
  'use strict';

  const STORAGE_LIVE_KEY = 'log_perfos_fennec_v2_efb_live';

  function esc(s) {
    if (s == null) return '';
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  function pctToL(pct) { return Math.round((Number(pct) || 0) * 7.3); }
  function lToPct(liters) { return Math.round((Number(liters) || 0) / 7.3); }

  function defaultStageLive(fRes, navStage, state) {
    const depCol = fRes.cols[0];
    const arrCol = fRes.cols[1];
    const dgmtCol = fRes.cols[2];
    const cruiseAlt = Math.max(2000, Number((state.etape1 && state.etape1.climbAlt) || 6000));
    // Standard ISA lapse rate ~2°C per 1000 ft from departure OAT
    const estCruiseTemp = Math.round((depCol.temp || 15) - ((cruiseAlt - (depCol.alt || 0)) / 1000) * 2);

    return {
      phase: 'arr',           // 'enroute' | 'arr' | 'dgmt'
      fuelMode: 'auto',       // 'auto' (TR0 actuel + ETE) | 'direct' (Kéro estimé direct)
      // At takeoff (after startup/taxi forfait), remaining fuel minus flight burn equals exact prepared arrival fuel!
      nowFuelL: Math.max(0, Math.round(depCol.totalFuelL - (fRes.forfaitL || 0))),
      eteMin: Math.round(navStage.main.totals.tc || 30),
      enroute: {
        temp: clamp(estCruiseTemp, -40, 45),
        alt: cruiseAlt,
        qnh: depCol.qnh || 1013
      },
      arr: {
        fuelL: arrCol.totalFuelL,
        temp: arrCol.temp,
        qnh: arrCol.qnh || 1013,
        wind: arrCol.wind || 0
      },
      dgmt: {
        fuelL: dgmtCol.totalFuelL,
        temp: dgmtCol.temp,
        qnh: dgmtCol.qnh || 1013,
        wind: dgmtCol.wind || 0
      },
      touched: false
    };
  }

  function loadAllLive() {
    try {
      const raw = localStorage.getItem(STORAGE_LIVE_KEY);
      if (raw) return JSON.parse(raw);
    } catch (e) { /* ignore */ }
    return {};
  }

  function saveAllLive(obj) {
    try { localStorage.setItem(STORAGE_LIVE_KEY, JSON.stringify(obj)); } catch (e) { /* ignore */ }
  }

  function ensureStageLive(allLive, stageKey, fRes, navStage, state) {
    const def = defaultStageLive(fRes, navStage, state);
    if (!allLive[stageKey] || !allLive[stageKey].touched) {
      // Keep cleanly synced with prepared flight until pilot touches live values!
      const prevPhase = allLive[stageKey] ? allLive[stageKey].phase : 'arr';
      const prevMode = allLive[stageKey] ? allLive[stageKey].fuelMode : 'auto';
      allLive[stageKey] = Object.assign(def, { phase: prevPhase, fuelMode: prevMode });
    } else {
      allLive[stageKey] = Object.assign(def, allLive[stageKey]);
      allLive[stageKey].enroute = Object.assign(def.enroute, allLive[stageKey].enroute || {});
      allLive[stageKey].arr = Object.assign(def.arr, allLive[stageKey].arr || {});
      allLive[stageKey].dgmt = Object.assign(def.dgmt, allLive[stageKey].dgmt || {});
    }
    return allLive[stageKey];
  }

  /**
   * Evaluate exact 21-curve Fennec performance for ONE live state (zero mutation of prep!).
   */
  function evaluateSingleLiveCol(perfoState, tailObj, density, regime, refColIdx, overrides) {
    const pClone = JSON.parse(JSON.stringify(perfoState));
    const loadFields = ['crew', 'pax', 'fret', 'souteG', 'souteD', 'souteAR'];
    loadFields.forEach(f => {
      const val = pClone[f][refColIdx];
      pClone[f] = [val, val, val];
    });
    if (pClone.opts) {
      ['treuilLoad', 'cargoLoad', 'convL', 'munitions'].forEach(f => {
        if (Array.isArray(pClone.opts[f])) {
          const val = pClone.opts[f][refColIdx];
          pClone.opts[f] = [val, val, val];
        }
      });
    }
    const baseCol = pClone.cols[refColIdx] || pClone.cols[0];
    const colCfg = {
      temp: overrides.temp != null ? Number(overrides.temp) : baseCol.temp,
      alt: overrides.alt != null ? Number(overrides.alt) : baseCol.alt,
      qnh: overrides.qnh != null ? Number(overrides.qnh) : baseCol.qnh,
      wind: overrides.wind != null ? Number(overrides.wind) : baseCol.wind,
      windPct: baseCol.windPct != null ? baseCol.windPct : 50
    };
    pClone.cols = [colCfg, colCfg, colCfg];

    const fakeNav = {
      dep: overrides.label || 'LIVE',
      arr: overrides.label || 'LIVE',
      dgmtCode: overrides.label || 'LIVE',
      fuel: {
        f8_totalEmbarque: Math.max(0, Math.min(730, Number(overrides.fuelL) || 0)),
        f1_forfait: 0,
        unit: 'L'
      },
      main: { totals: { tc: 0 } },
      dgmt: { totals: { tc: 0 } }
    };

    const res = global.FennecEngine.computeFennecPerfo(pClone, fakeNav, tailObj, density, regime);
    return res.cols[0];
  }

  /**
   * Compute live fuel projections + exact Fennec curves for En-Route, Arrival & Alternate.
   */
  function computeLiveBundle(stageNum, state, navStage, fPrep, tailObj, liveSt) {
    const perfoState = stageNum === 1 ? state.fennec1 : state.fennec2;
    const density = Number(state.density) || 0.79;
    const regime = navStage.regime || 'IFR';
    const consoLH = Number(perfoState.consoLH) || 190;
    const dgmtConsoLH = Number(perfoState.dgmtConsoLH) || 190;
    const durDgmtMin = navStage.dgmt.totals.tc || 0;
    const burnDgmtL = (durDgmtMin / 60) * dgmtConsoLH;

    const nowFuelL = clamp(Math.round(liveSt.nowFuelL), 0, 730);
    const eteMin = clamp(Math.round(liveSt.eteMin || 0), 0, 300);
    const burnToArrL = (eteMin / 60) * consoLH;

    // Effective arrival & alternate fuel depending on fuelMode ('auto' vs 'direct')
    const arrFuelL = liveSt.fuelMode === 'auto'
      ? clamp(Math.round(nowFuelL - burnToArrL), 0, 730)
      : clamp(Math.round(liveSt.arr.fuelL), 0, 730);

    const dgmtFuelL = liveSt.fuelMode === 'auto'
      ? clamp(Math.round(arrFuelL - burnDgmtL), 0, 730)
      : clamp(Math.round(liveSt.dgmt.fuelL), 0, 730);

    const enrouteCol = evaluateSingleLiveCol(perfoState, tailObj, density, regime, 0, {
      label: 'EN ROUTE',
      fuelL: nowFuelL,
      temp: liveSt.enroute.temp,
      alt: liveSt.enroute.alt,
      qnh: liveSt.enroute.qnh,
      wind: 0
    });

    const arrCol = evaluateSingleLiveCol(perfoState, tailObj, density, regime, 1, {
      label: navStage.arr || 'ARRIVÉE',
      fuelL: arrFuelL,
      temp: liveSt.arr.temp,
      alt: perfoState.cols[1].alt,
      qnh: liveSt.arr.qnh,
      wind: liveSt.arr.wind
    });

    const dgmtCol = evaluateSingleLiveCol(perfoState, tailObj, density, regime, 2, {
      label: navStage.dgmtCode || 'DÉGAGEMENT',
      fuelL: dgmtFuelL,
      temp: liveSt.dgmt.temp,
      alt: perfoState.cols[2].alt,
      qnh: liveSt.dgmt.qnh,
      wind: liveSt.dgmt.wind
    });

    // Reserve check (compare projected arrival fuel vs prepared minimum at arrival)
    const minArrL = global.NavEngine.convertFuel(
      (navStage.fuel.f2_dgmt || 0) + (navStage.fuel.f3_reserve || 0),
      navStage.fuel.unit, 'L', 730, density
    );
    const minDgmtL = global.NavEngine.convertFuel(
      navStage.fuel.f3_reserve || 0,
      navStage.fuel.unit, 'L', 730, density
    );

    return {
      nowFuelL,
      eteMin,
      arrFuelL,
      dgmtFuelL,
      minArrL: Math.round(minArrL),
      minDgmtL: Math.round(minDgmtL),
      enrouteCol,
      arrCol,
      dgmtCol
    };
  }

  function fmtDelta(liveVal, prepVal, unit, higherIsBetter = true) {
    if (typeof liveVal !== 'number' || typeof prepVal !== 'number' || !Number.isFinite(liveVal) || !Number.isFinite(prepVal)) {
      return `<span class="delta-same">Prépa : ${esc(prepVal != null ? prepVal : '—')}</span>`;
    }
    const diff = Math.round((liveVal - prepVal) * 100) / 100;
    if (Math.abs(diff) < 0.005) {
      return `<span class="delta-same">= Prépa (${prepVal}${unit})</span>`;
    }
    const sign = diff > 0 ? '+' : '';
    const isGood = higherIsBetter ? (diff > 0) : (diff < 0);
    return `<span class="${isGood ? 'delta-up' : 'delta-down'}">${sign}${diff}${unit} vs prépa (${prepVal}${unit})</span>`;
  }

  function fmtFuelDisp(liters, fuelUnit) {
    const pct = lToPct(liters);
    if (fuelUnit === 'L') return `${Math.round(liters)} L <span class="efb-stepper-sub">(${pct}%)</span>`;
    return `${pct}% <span class="efb-stepper-sub">(${Math.round(liters)} L)</span>`;
  }

  function fmtMonoDesText(c, density) {
    const massVal = typeof c.des1Mass === 'number' ? `${c.des1Mass} kg` : (c.des1Mass || '—');
    if (typeof c.des1Mass !== 'number') return { text: massVal, ok: false };
    const ok = c.des1Fuel === 'OK';
    const remL = Math.round(((c.totalFuelL - (c.mass - c.des1Mass) / density) / 10)) * 10;
    const pct = remL < 0 ? '—' : `${Math.round((remL * 100) / 730)}%`;
    return { text: `${massVal} · ${ok ? 'OK' : c.des1Fuel + ' (' + pct + ')'}`, ok };
  }

  /**
   * Compute live GNSS ETE to destination aerodrome if GNSS/Simu is running!
   */
  function getGnssLiveEte(navStage, ptsIndex, vpKt) {
    if (!global.GnssEngine) return null;
    const snap = global.GnssEngine.getSnapshot();
    if (!snap || !snap.active || !snap.telemetry || !snap.telemetry.fix) return null;
    const fix = snap.telemetry.fix;
    const spd = fix.speedKt >= 30 ? fix.speedKt : (Number(vpKt) || 110);
    // If Direct-To is active, show ETE to Direct-To target or Destination
    const arrPt = navStage.arr && ptsIndex ? ptsIndex[navStage.arr.toUpperCase()] : null;
    if (arrPt && typeof arrPt.lat === 'number' && typeof arrPt.lon === 'number') {
      const bd = global.GnssEngine.bearingDistFrom(arrPt.lat, arrPt.lon);
      if (bd && Number.isFinite(bd.distNm)) {
        const min = Math.max(1, Math.round((bd.distNm / spd) * 60));
        return { min, distNm: Math.round(bd.distNm * 10) / 10, target: navStage.arr, spd };
      }
    }
    return null;
  }

  // =========================================================================
  // VIEW 1 : ⚡ CARTON IFR LIVE (Portrait iPad mini Cockpit)
  // =========================================================================
  function renderCartonLiveView(stageNum, state, navStage, fPrep, tailObj, liveSt, ptsIndex) {
    const unit = state.fuelUnit === 'L' ? 'L' : '%';
    const density = Number(state.density) || 0.79;
    const bundle = computeLiveBundle(stageNum, state, navStage, fPrep, tailObj, liveSt);
    const phase = liveSt.phase || 'arr';
    const hasDgmt = navStage.hasDgmt;
    const gnssEte = getGnssLiveEte(navStage, ptsIndex, (stageNum === 1 ? state.etape1.vp : state.etape2.vp));

    // Active live col & matching prepared baseline col
    const activeCol = phase === 'enroute' ? bundle.enrouteCol : (phase === 'dgmt' ? bundle.dgmtCol : bundle.arrCol);
    const prepCol = phase === 'enroute' ? fPrep.cols[0] : (phase === 'dgmt' ? fPrep.cols[2] : fPrep.cols[1]);
    const phaseTitle = phase === 'enroute'
      ? `EN ROUTE — INSTANTANÉ (Z ${liveSt.enroute.alt} ft)`
      : (phase === 'dgmt' ? `DÉGAGEMENT — ${navStage.dgmtCode || 'DGMT'}` : `ARRIVÉE — ${navStage.arr || 'ÉTAPE ' + stageNum}`);

    const monoDesLive = fmtMonoDesText(activeCol, density);
    const monoDesPrep = fmtMonoDesText(prepCol, density);
    const vz1Pente = typeof activeCol.vz1_65 === 'number' ? Math.round(activeCol.vz1_65 / 65) : null;
    const vz2Pente = typeof activeCol.vz2_65 === 'number' ? Math.round(activeCol.vz2_65 / 65) : null;
    const prepVz1Pente = typeof prepCol.vz1_65 === 'number' ? Math.round(prepCol.vz1_65 / 65) : null;
    const prepVz2Pente = typeof prepCol.vz2_65 === 'number' ? Math.round(prepCol.vz2_65 / 65) : null;

    // Step sizes adapted to % or Liters
    const fuelStepBig = unit === 'L' ? 35 : 5;
    const fuelStepSm = unit === 'L' ? 10 : 1;

    // Prepared Carton IFR notes (read-only in EFB!)
    const notesObj = state['cartonIfr' + stageNum] || {};
    const noteIdx = phase === 'dgmt' ? 2 : (phase === 'arr' ? 1 : 0);
    const nVisi = Array.isArray(notesObj.visi) ? notesObj.visi[noteIdx] : '';
    const nPlaf = Array.isArray(notesObj.plafond) ? notesObj.plafond[noteIdx] : '';
    const nAcc = Array.isArray(notesObj.access) ? notesObj.access[noteIdx] : '';
    const nCompDl = Array.isArray(notesObj.compDl) ? notesObj.compDl[noteIdx] : '';
    const nCompApi = Array.isArray(notesObj.compApi) ? notesObj.compApi[noteIdx] : '';
    const nPanne = Array.isArray(notesObj.panneDl) ? notesObj.panneDl[noteIdx] : '';

    // Fuel alert badges
    const arrFuelOk = bundle.arrFuelL >= bundle.minArrL;
    const dgmtFuelOk = bundle.dgmtFuelL >= bundle.minDgmtL;

    const altiClass = typeof activeCol.altiStab === 'number'
      ? (phase === 'enroute' && activeCol.altiStab < liveSt.enroute.alt ? 'kpi-danger' : 'kpi-hero')
      : 'kpi-danger';

    const vz1Class = typeof activeCol.vz1_65 === 'number'
      ? (activeCol.vz1_65 >= 150 ? 'kpi-ok' : (activeCol.vz1_65 >= 50 ? 'kpi-warn' : 'kpi-danger'))
      : 'kpi-danger';

    const massClass = (!activeCol.massOk || !activeCol.cgOk) ? 'kpi-danger' : 'kpi-ok';

    // Controls HTML depending on phase
    let controlsHtml = '';
    if (phase === 'enroute') {
      controlsHtml = `
        <div class="efb-steppers-grid">
          <div class="efb-stepper">
            <div class="efb-stepper-top">
              <span class="efb-stepper-lbl">⛽ TR0 Actuel</span>
              <span class="efb-stepper-val">${fmtFuelDisp(bundle.nowFuelL, unit)}</span>
            </div>
            <div class="efb-stepper-btns">
              <button type="button" class="efb-step-btn step-big" data-efb-step="nowFuel" data-delta="-${fuelStepBig}">−${fuelStepBig}${unit}</button>
              <button type="button" class="efb-step-btn" data-efb-step="nowFuel" data-delta="-${fuelStepSm}">−${fuelStepSm}</button>
              <button type="button" class="efb-step-btn" data-efb-step="nowFuel" data-delta="${fuelStepSm}">+${fuelStepSm}</button>
              <button type="button" class="efb-step-btn step-big" data-efb-step="nowFuel" data-delta="${fuelStepBig}">+${fuelStepBig}${unit}</button>
            </div>
          </div>

          <div class="efb-stepper">
            <div class="efb-stepper-top">
              <span class="efb-stepper-lbl">🌡 OAT Réelle</span>
              <span class="efb-stepper-val">${liveSt.enroute.temp > 0 ? '+' : ''}${liveSt.enroute.temp}°C</span>
            </div>
            <div class="efb-stepper-btns">
              <button type="button" class="efb-step-btn step-big" data-efb-step="enroute.temp" data-delta="-5">−5°</button>
              <button type="button" class="efb-step-btn" data-efb-step="enroute.temp" data-delta="-1">−1°</button>
              <button type="button" class="efb-step-btn" data-efb-step="enroute.temp" data-delta="1">+1°</button>
              <button type="button" class="efb-step-btn step-big" data-efb-step="enroute.temp" data-delta="5">+5°</button>
            </div>
          </div>

          <div class="efb-stepper">
            <div class="efb-stepper-top">
              <span class="efb-stepper-lbl">⛰ Altitude Vol</span>
              <span class="efb-stepper-val">${liveSt.enroute.alt} <span class="efb-stepper-sub">ft (Zp ${activeCol.zp})</span></span>
            </div>
            <div class="efb-stepper-btns">
              <button type="button" class="efb-step-btn step-big" data-efb-step="enroute.alt" data-delta="-1000">−1000</button>
              <button type="button" class="efb-step-btn" data-efb-step="enroute.alt" data-delta="-500">−500</button>
              <button type="button" class="efb-step-btn" data-efb-step="enroute.alt" data-delta="500">+500</button>
              <button type="button" class="efb-step-btn step-big" data-efb-step="enroute.alt" data-delta="1000">+1000</button>
            </div>
          </div>

          <div class="efb-stepper">
            <div class="efb-stepper-top">
              <span class="efb-stepper-lbl">🧭 QNH</span>
              <span class="efb-stepper-val">${liveSt.enroute.qnh} <span class="efb-stepper-sub">hPa</span></span>
            </div>
            <div class="efb-stepper-btns">
              <button type="button" class="efb-step-btn step-big" data-efb-step="enroute.qnh" data-delta="-5">−5</button>
              <button type="button" class="efb-step-btn" data-efb-step="enroute.qnh" data-delta="-1">−1</button>
              <button type="button" class="efb-step-btn" data-efb-step="enroute.qnh" data-delta="1">+1</button>
              <button type="button" class="efb-step-btn step-big" data-efb-step="enroute.qnh" data-delta="5">+5</button>
            </div>
          </div>
        </div>
      `;
    } else {
      const targetKey = phase === 'dgmt' ? 'dgmt' : 'arr';
      const curTarget = liveSt[targetKey];
      const targetFuelL = phase === 'dgmt' ? bundle.dgmtFuelL : bundle.arrFuelL;

      controlsHtml = `
        <div class="efb-ctrl-hdr">
          <span style="font-size:12px;font-weight:800;">⚡ Réactualisation Kéro &amp; ATIS (${esc(phase === 'dgmt' ? (navStage.dgmtCode || 'Dég.') : (navStage.arr || 'Arrivée'))})</span>
          <div class="efb-fuel-mode-toggle">
            <button type="button" class="${liveSt.fuelMode === 'auto' ? 'active' : ''}" data-efb-fuelmode="auto">TR0 actuel + ETE</button>
            <button type="button" class="${liveSt.fuelMode === 'direct' ? 'active' : ''}" data-efb-fuelmode="direct">Kéro direct</button>
          </div>
        </div>

        <div class="efb-steppers-grid">
          ${liveSt.fuelMode === 'auto' ? `
            <div class="efb-stepper">
              <div class="efb-stepper-top">
                <span class="efb-stepper-lbl">⛽ TR0 Actuel</span>
                <span class="efb-stepper-val">${fmtFuelDisp(bundle.nowFuelL, unit)}</span>
              </div>
              <div class="efb-stepper-btns">
                <button type="button" class="efb-step-btn step-big" data-efb-step="nowFuel" data-delta="-${fuelStepBig}">−${fuelStepBig}${unit}</button>
                <button type="button" class="efb-step-btn" data-efb-step="nowFuel" data-delta="-${fuelStepSm}">−${fuelStepSm}</button>
                <button type="button" class="efb-step-btn" data-efb-step="nowFuel" data-delta="${fuelStepSm}">+${fuelStepSm}</button>
                <button type="button" class="efb-step-btn step-big" data-efb-step="nowFuel" data-delta="${fuelStepBig}">+${fuelStepBig}${unit}</button>
              </div>
            </div>

            <div class="efb-stepper">
              <div class="efb-stepper-top">
                <span class="efb-stepper-lbl">⏱ ETE vers ${esc(navStage.arr || 'Arr.')}</span>
                <span class="efb-stepper-val">${bundle.eteMin} <span class="efb-stepper-sub">min</span></span>
              </div>
              <div class="efb-stepper-btns">
                <button type="button" class="efb-step-btn step-big" data-efb-step="eteMin" data-delta="-10">−10'</button>
                <button type="button" class="efb-step-btn" data-efb-step="eteMin" data-delta="-2">−2'</button>
                <button type="button" class="efb-step-btn" data-efb-step="eteMin" data-delta="2">+2'</button>
                <button type="button" class="efb-step-btn step-big" data-efb-step="eteMin" data-delta="10">+10'</button>
              </div>
              ${gnssEte ? `
                <button type="button" class="btn btn-sm btn-primary" style="width:100%;margin-top:6px;min-height:30px;font-size:11.5px;" data-efb-sync-gnss-ete="${gnssEte.min}">
                  📡 Appliquer ETE GNSS (${gnssEte.min}' · ${gnssEte.distNm} Nm @ ${gnssEte.spd} kt)
                </button>` : ''}
            </div>
          ` : `
            <div class="efb-stepper" style="grid-column:span 2;">
              <div class="efb-stepper-top">
                <span class="efb-stepper-lbl">⛽ Kéro Estimé ${phase === 'dgmt' ? 'Dégagement' : 'Arrivée'}</span>
                <span class="efb-stepper-val">${fmtFuelDisp(targetFuelL, unit)}</span>
              </div>
              <div class="efb-stepper-btns">
                <button type="button" class="efb-step-btn step-big" data-efb-step="${targetKey}.fuel" data-delta="-${fuelStepBig}">−${fuelStepBig}${unit}</button>
                <button type="button" class="efb-step-btn" data-efb-step="${targetKey}.fuel" data-delta="-${fuelStepSm}">−${fuelStepSm}</button>
                <button type="button" class="efb-step-btn" data-efb-step="${targetKey}.fuel" data-delta="${fuelStepSm}">+${fuelStepSm}</button>
                <button type="button" class="efb-step-btn step-big" data-efb-step="${targetKey}.fuel" data-delta="${fuelStepBig}">+${fuelStepBig}${unit}</button>
              </div>
            </div>
          `}

          <div class="efb-stepper">
            <div class="efb-stepper-top">
              <span class="efb-stepper-lbl">🌡 T° ATIS Réelle</span>
              <span class="efb-stepper-val">${curTarget.temp > 0 ? '+' : ''}${curTarget.temp}°C</span>
            </div>
            <div class="efb-stepper-btns">
              <button type="button" class="efb-step-btn step-big" data-efb-step="${targetKey}.temp" data-delta="-5">−5°</button>
              <button type="button" class="efb-step-btn" data-efb-step="${targetKey}.temp" data-delta="-1">−1°</button>
              <button type="button" class="efb-step-btn" data-efb-step="${targetKey}.temp" data-delta="1">+1°</button>
              <button type="button" class="efb-step-btn step-big" data-efb-step="${targetKey}.temp" data-delta="5">+5°</button>
            </div>
          </div>

          <div class="efb-stepper">
            <div class="efb-stepper-top">
              <span class="efb-stepper-lbl">🧭 QNH / Vent</span>
              <span class="efb-stepper-val">${curTarget.qnh} <span class="efb-stepper-sub">Zp ${activeCol.zp}ft · ${curTarget.wind}kt</span></span>
            </div>
            <div class="efb-stepper-btns">
              <button type="button" class="efb-step-btn" data-efb-step="${targetKey}.qnh" data-delta="-2">Q−2</button>
              <button type="button" class="efb-step-btn" data-efb-step="${targetKey}.qnh" data-delta="2">Q+2</button>
              <button type="button" class="efb-step-btn step-big" data-efb-step="${targetKey}.wind" data-delta="-5">V−5</button>
              <button type="button" class="efb-step-btn step-big" data-efb-step="${targetKey}.wind" data-delta="5">V+5</button>
            </div>
          </div>
        </div>

        ${liveSt.fuelMode === 'auto' ? `
          <div class="efb-proj-bar">
            <div class="efb-proj-item">
              <span>Conso vers Arr.</span>
              <strong>−${unit === 'L' ? Math.round((bundle.eteMin / 60) * (Number((stageNum === 1 ? state.fennec1 : state.fennec2).consoLH) || 190)) + ' L' : lToPct((bundle.eteMin / 60) * (Number((stageNum === 1 ? state.fennec1 : state.fennec2).consoLH) || 190)) + '%'}</strong>
            </div>
            <div class="efb-proj-item">
              <span>Arrivée estimée</span>
              <strong class="${arrFuelOk ? 'delta-up' : 'delta-down'}">${unit === 'L' ? bundle.arrFuelL + ' L' : lToPct(bundle.arrFuelL) + '%'} ${arrFuelOk ? '✓' : '⚠'}</strong>
            </div>
            <div class="efb-proj-item">
              <span>Dégagement estimé</span>
              <strong class="${dgmtFuelOk ? 'delta-up' : 'delta-down'}">${hasDgmt ? (unit === 'L' ? bundle.dgmtFuelL + ' L' : lToPct(bundle.dgmtFuelL) + '%') + (dgmtFuelOk ? ' ✓' : ' ⚠') : '—'}</strong>
            </div>
          </div>
        ` : ''}
      `;
    }

    return `
      <!-- Frozen Prep Guarantee + Reset Live Button -->
      <div class="efb-lock-banner">
        <span>🔒 <strong>Prépa figée</strong> • Étape ${stageNum} : <b>${esc(navStage.dep || '—')} → ${esc(navStage.arr || '—')}</b>${hasDgmt && navStage.dgmtCode ? ` (Dég. ${esc(navStage.dgmtCode)})` : ''}</span>
        <div class="flex-row" style="gap:6px;">
          ${liveSt.touched ? `<button type="button" class="btn btn-sm" style="min-height:30px;" data-efb-reset="1">↺ Valeurs Prépa</button>` : `<span class="pill pill-ok">Calé sur Prépa</span>`}
        </div>
      </div>

      <!-- 3 Phase Selector Tabs: En route | Arrivée | Dégagement -->
      <div class="efb-phase-tabs">
        <button type="button" class="efb-phase-btn ${phase === 'enroute' ? 'active' : ''} ${liveSt.touched && phase === 'enroute' ? 'is-modified' : ''}" data-efb-phase="enroute">
          <span class="ph-title">✈ En route</span>
          <span class="ph-sub">${typeof bundle.enrouteCol.altiStab === 'number' ? 'Stab ' + bundle.enrouteCol.altiStab + 'ft' : 'Instantané'}</span>
        </button>
        <button type="button" class="efb-phase-btn ${phase === 'arr' ? 'active' : ''} ${liveSt.touched ? 'is-modified' : ''}" data-efb-phase="arr">
          <span class="ph-title">🛬 ${esc(navStage.arr || 'Arrivée')}</span>
          <span class="ph-sub">${unit === 'L' ? bundle.arrFuelL + 'L' : lToPct(bundle.arrFuelL) + '%'} · ${liveSt.arr.temp}°C</span>
        </button>
        <button type="button" class="efb-phase-btn ${phase === 'dgmt' ? 'active' : ''}" data-efb-phase="dgmt" ${hasDgmt ? '' : 'disabled style="opacity:.45;"'}>
          <span class="ph-title">↪ ${esc(hasDgmt ? (navStage.dgmtCode || 'Dég.') : 'Aucun Dég.')}</span>
          <span class="ph-sub">${hasDgmt ? (unit === 'L' ? bundle.dgmtFuelL + 'L' : lToPct(bundle.dgmtFuelL) + '%') + ' · ' + liveSt.dgmt.temp + '°C' : '—'}</span>
        </button>
      </div>

      <!-- Tactile Cockpit Steppers -->
      <div class="efb-ctrl-card">
        ${controlsHtml}
      </div>

      <!-- 4 BIG HERO KPI CARDS (Readable at a glance on kneeboard!) -->
      <div class="efb-hero-grid">
        <div class="efb-kpi ${altiClass}">
          <span class="efb-kpi-lbl">⛰ ALTI STAB. N-1 (Rétablissement)</span>
          <span class="efb-kpi-val">${typeof activeCol.altiStab === 'number' ? activeCol.altiStab + ' ft' : esc(activeCol.altiStab || '—')}</span>
          <span class="efb-kpi-delta">${fmtDelta(activeCol.altiStab, prepCol.altiStab, ' ft', true)}</span>
        </div>

        <div class="efb-kpi ${massClass}">
          <span class="efb-kpi-lbl">⚖ Masse / Centrage (${esc(navStage.regime)})</span>
          <span class="efb-kpi-val">${activeCol.mass} kg <span style="font-size:14px;font-weight:700;">· ${activeCol.cg.toFixed(2)}m</span></span>
          <span class="efb-kpi-delta">${activeCol.massOk && activeCol.cgOk ? fmtDelta(activeCol.mass, prepCol.mass, ' kg', false) : '<span class="delta-down">⚠ HORS LIMITES MASSE/CG</span>'}</span>
        </div>

        <div class="efb-kpi ${vz1Class}">
          <span class="efb-kpi-lbl">📈 Vz à N-1 (65 kt) / Pente</span>
          <span class="efb-kpi-val">${typeof activeCol.vz1_65 === 'number' ? activeCol.vz1_65 + ' ft/m' : esc(activeCol.vz1_65 || '—')}${vz1Pente != null ? ' <span style="font-size:15px;">(' + vz1Pente + '%)</span>' : ''}</span>
          <span class="efb-kpi-delta">${fmtDelta(activeCol.vz1_65, prepCol.vz1_65, ' ft/m', true)}</span>
        </div>

        <div class="efb-kpi ${monoDesLive.ok ? 'kpi-ok' : 'kpi-warn'}">
          <span class="efb-kpi-lbl">🚁 Mono DES (N-1)</span>
          <span class="efb-kpi-val" style="font-size:18px;">${esc(monoDesLive.text)}</span>
          <span class="efb-kpi-delta">Prépa : ${esc(monoDesPrep.text)}</span>
        </div>
      </div>

      <!-- COMPLETE LIVE CARTON IFR TABLE (Portrait, Side-by-Side Live vs Prépa) -->
      <div class="card">
        <div class="card-header navy-hdr">
          <span>⚡ CARTON IFR ACTUALISÉ — ${esc(phaseTitle)}</span>
          <span class="mono" style="font-size:11.5px;">FENNEC ${esc(fPrep.tailObj?.num || '')}</span>
        </div>
        <div class="card-body" style="padding:0;">
          <table class="efb-carton-table">
            <thead>
              <tr>
                <th>Paramètre Carton IFR</th>
                <th style="text-align:right;">Actualisé (LIVE)</th>
                <th style="text-align:right;">Prépa figée</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td class="lbl">Masse / Centrage / Tr0</td>
                <td class="val-live ${activeCol.cgOk && activeCol.massOk ? '' : 'text-danger'}">${activeCol.mass} kg · ${activeCol.cg.toFixed(2)} · ${activeCol.totalFuelPct}% (${activeCol.totalFuelL}L)</td>
                <td class="val-prep">${prepCol.mass} kg · ${prepCol.totalFuelPct}%</td>
              </tr>
              <tr>
                <td class="lbl">T° / Zp</td>
                <td class="val-live">${activeCol.temp} °C / ${activeCol.zp} ft</td>
                <td class="val-prep">${prepCol.temp}°C / ${prepCol.zp}ft</td>
              </tr>
              <tr>
                <td class="lbl">Mono DES</td>
                <td class="val-live ${monoDesLive.ok ? 'text-ok' : 'text-danger'}">${esc(monoDesLive.text)}</td>
                <td class="val-prep">${esc(monoDesPrep.text)}</td>
              </tr>
              <tr>
                <td class="lbl">Vz à N / pente %</td>
                <td class="val-live">${typeof activeCol.vz2_65 === 'number' ? `${activeCol.vz2_65} ft/min (${vz2Pente}%)` : esc(activeCol.vz2_65 || '—')}</td>
                <td class="val-prep">${typeof prepCol.vz2_65 === 'number' ? `${prepCol.vz2_65} (${prepVz2Pente}%)` : '—'}</td>
              </tr>
              <tr>
                <td class="lbl">Vz à N-1 / pente %</td>
                <td class="val-live">${typeof activeCol.vz1_65 === 'number' ? `${activeCol.vz1_65} ft/min (${vz1Pente}%)` : esc(activeCol.vz1_65 || '—')}</td>
                <td class="val-prep">${typeof prepCol.vz1_65 === 'number' ? `${prepCol.vz1_65} (${prepVz1Pente}%)` : '—'}</td>
              </tr>
              <tr>
                <td class="lbl">D.A.A ou Tc</td>
                <td class="val-live">${typeof activeCol.daa === 'number' ? activeCol.daa + ' m' : esc(activeCol.daa || '—')}</td>
                <td class="val-prep">${typeof prepCol.daa === 'number' ? prepCol.daa + ' m' : '—'}</td>
              </tr>
              <tr>
                <td class="lbl">Dist. arrêt DA50</td>
                <td class="val-live">${typeof activeCol.da50 === 'number' ? activeCol.da50 + ' m' : esc(activeCol.da50 || '—')}</td>
                <td class="val-prep">${typeof prepCol.da50 === 'number' ? prepCol.da50 + ' m' : '—'}</td>
              </tr>
              <tr style="background:rgba(14,165,233,0.08);">
                <td class="lbl">ALTI STAB. N-1</td>
                <td class="val-live" style="font-size:16px;">${typeof activeCol.altiStab === 'number' ? activeCol.altiStab + ' ft' : esc(activeCol.altiStab || '—')}</td>
                <td class="val-prep">${typeof prepCol.altiStab === 'number' ? prepCol.altiStab + ' ft' : '—'}</td>
              </tr>
              <tr>
                <td class="lbl">Masse max ZP dégagée / École</td>
                <td class="val-live">${typeof activeCol.maxDeg === 'number' ? activeCol.maxDeg + ' kg' : esc(activeCol.maxDeg)} <span style="font-weight:600;color:var(--text-muted);">/ ${typeof activeCol.maxDegEco === 'number' ? activeCol.maxDegEco + ' kg' : esc(activeCol.maxDegEco)}</span></td>
                <td class="val-prep">${typeof prepCol.maxDeg === 'number' ? prepCol.maxDeg + ' kg' : '—'}</td>
              </tr>
            </tbody>
          </table>

          ${phase !== 'enroute' ? `
            <div style="padding:10px;">
              <div class="efb-notes-grid">
                <div class="efb-note-box">
                  <strong>Minima MTO (Prépa)</strong>
                  Visi : ${esc(nVisi || '—')} · Plaf : ${esc(nPlaf || '—')}
                </div>
                <div class="efb-note-box">
                  <strong>Compatibilité D/L · API</strong>
                  D/L : ${esc(nCompDl || '—')} · API : ${esc(nCompApi || '—')}
                </div>
                <div class="efb-note-box">
                  <strong>Accessibilité / Procédure</strong>
                  ${esc(nAcc || '—')}
                </div>
                <div class="efb-note-box">
                  <strong>Panne D/L (TdP / API)</strong>
                  ${esc(nPanne || '—')}
                </div>
              </div>
            </div>
          ` : ''}
        </div>
      </div>
    `;
  }

  // =========================================================================
  // VIEW 2 : 📑 FICHES DU VOL & LOG THÉORIQUE FIGÉ (100 % Lecture Seule)
  // =========================================================================
  function renderDocsAndFrozenLogView(stageNum, state, navAll, fPrep) {
    const stageKey = stageNum === 1 ? 'etape1' : 'etape2';
    const nav = navAll[stageKey];
    const unit = navAll.unit;
    const activeProcs = global.ProcPlate ? global.ProcPlate.collectActiveProcedures(navAll) : [];

    // Also find any local MIAC 2 PDFs for DEP / ARR / DGMT!
    const relevantIcaos = Array.from(new Set([nav.dep, nav.arr, nav.dgmtCode].filter(Boolean)));
    const localPdfs = [];
    if (global.Miac2Manager) {
      relevantIcaos.forEach(c => {
        global.Miac2Manager.getPdfsForIcao(c).forEach(pf => {
          if (!localPdfs.some(x => x.id === pf.id)) localPdfs.push(pf);
        });
      });
    }

    const fmtFuel = v => v == null ? '—' : (unit === '%' ? `${Math.round(v)}%` : `${Math.round(v)} ${unit}`);

    // Build compact portrait frozen Log rows
    let logRows = '';
    const pts = nav.main.points || [];
    const segs = nav.main.segments || [];
    pts.forEach((pt, i) => {
      if (!pt || !pt.code) return;
      const prevu = nav.mainTr0Prevu[i];
      const mini = nav.mainTr0Mini[i];
      logRows += `
        <div class="efb-frozen-log-row">
          <div>
            <strong class="mono" style="font-size:14px;">${esc(pt.code)}</strong>
            ${pt.navaidFreq ? `<span class="mono" style="font-size:11px;color:var(--accent);margin-left:5px;">${esc(pt.navaidFreq)}</span>` : ''}
          </div>
          <div class="mono center" style="font-weight:800;">${fmtFuel(prevu)}</div>
          <div class="mono center text-danger" style="font-weight:800;">${fmtFuel(mini)}</div>
          <div class="mono center" style="font-size:11px;color:var(--text-muted);">${pt.found ? '' : '⚠'}</div>
          <div style="text-align:right;">
            ${pt.found ? `<button type="button" class="btn btn-sm btn-danger" style="min-height:28px;padding:2px 8px;font-size:11px;" data-action="efb-goto-and-map" data-code="${esc(pt.code)}" data-lat="${pt.lat}" data-lon="${pt.lon}">D→</button>` : ''}
          </div>
        </div>`;

      if (i < segs.length && segs[i] && segs[i].valid) {
        const s = segs[i];
        const stLeg = state[stageKey].legs[i] || {};
        logRows += `
          <div class="efb-frozen-log-row is-leg">
            <div>Rm <b>${String(Math.round(s.rmDisp)).padStart(3, '0')}°</b> · Cm <b>${String(Math.round(s.cmDisp)).padStart(3, '0')}°</b></div>
            <div class="center"><b>${Math.round(s.distTotal)} Nm</b>${s.distSupp ? ' <span style="font-size:10px;">(+' + s.distSupp + ')</span>' : ''}</div>
            <div class="center"><b>${Math.round(s.tc)}'</b></div>
            <div class="center">−${fmtFuel(s.tr0)}</div>
            <div style="text-align:right;font-size:11px;">${esc(stLeg.altPrev || '')}${stLeg.altMini ? ' / <span class="text-danger">' + esc(stLeg.altMini) + '</span>' : ''}</div>
          </div>`;
      }
    });

    return `
      <!-- 1. POCHETTE FICHES PROCÉDURES & PDF MIAC 2 -->
      <div class="card">
        <div class="card-header navy-hdr">
          <span>📑 Fiches de Procédures &amp; PDF MIAC 2 du Vol (100 % Hors-ligne)</span>
          <span class="mono" style="font-size:11.5px;">${relevantIcaos.join(' · ') || '—'}</span>
        </div>
        <div class="card-body">
          ${activeProcs.length ? `
            <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:8px;margin-bottom:${localPdfs.length ? '10px' : '0'};">
              ${activeProcs.map(it => `
                <button type="button" class="btn" style="justify-content:flex-start;min-height:46px;border-left:4px solid ${it.col};text-align:left;"
                  data-action="open-proc-plate" data-key="${esc(it.key)}">
                  <div>
                    <div style="font-size:12.5px;font-weight:800;">${it.icon} ${esc(it.obj.icao)} — ${esc(it.obj.proc.n)}</div>
                    <div style="font-size:10.5px;color:var(--text-muted);">${esc(it.stLabel)} · ${it.obj.procNm} Nm (+${it.obj.extraNm} Nm) ${it.obj.proc.source === 'MIAC2' ? '· 🎖 MIAC 2' : '· SIA'}</div>
                  </div>
                </button>
              `).join('')}
            </div>
          ` : `<div style="font-size:12.5px;color:var(--text-muted);margin-bottom:${localPdfs.length ? '10px' : '0'};">Aucune procédure SID / STAR / Percée insérée sur cette étape.</div>`}

          ${localPdfs.length ? `
            <div style="border-top:1px solid var(--border);padding-top:8px;">
              <div style="font-size:11px;font-weight:800;text-transform:uppercase;color:var(--text-muted);margin-bottom:6px;">🎖 Fiches PDF MIAC 2 locales (${relevantIcaos.join(', ')})</div>
              <div class="flex-row" style="gap:6px;flex-wrap:wrap;">
                ${localPdfs.map(pf => `
                  <button type="button" class="btn btn-sm" style="background:#b45309;color:#fff;border-color:#b45309;min-height:38px;" data-action="miac2-open-pdf" data-pdf-id="${esc(pf.id)}">
                    📑 ${esc(pf.icao)} · ${esc(pf.name)}
                  </button>
                `).join('')}
              </div>
            </div>
          ` : ''}
        </div>
      </div>

      <!-- 2. LOG THÉORIQUE FIGÉ (READ-ONLY) -->
      <div class="card">
        <div class="card-header">
          <span>🔒 Log Théorique Figé — Étape ${stageNum} (${esc(nav.dep || '—')} → ${esc(nav.arr || '—')})</span>
          <span class="mono" style="font-size:12px;">${Math.round(nav.main.totals.dist)} Nm · ${Math.round(nav.main.totals.tc)}' · Vp ${state[stageKey].vp}kt</span>
        </div>
        <div class="card-body" style="padding:0;">
          <div class="efb-frozen-log-row" style="background:var(--surface-alt);font-size:10.5px;font-weight:800;text-transform:uppercase;color:var(--text-muted);">
            <div>Point / Branche</div>
            <div class="center">TR0 Prév / Dist</div>
            <div class="center">TR0 Mini / Tc</div>
            <div class="center">Conso</div>
            <div style="text-align:right;">Direct / Alt</div>
          </div>
          ${logRows || '<div style="padding:14px;text-align:center;color:var(--text-muted);">Aucun point préparé sur cette étape.</div>'}
        </div>
      </div>

      <!-- 3. RÉFÉRENCE RAPIDE CARTON VFR -->
      <details class="card" style="padding:0;">
        <summary class="card-header" style="cursor:pointer;list-style:none;">
          <span>🌤 Carton Perfo VFR — Étape ${stageNum} (touchez pour déplier)</span>
          <span style="font-size:12px;">▾</span>
        </summary>
        <div class="card-body" style="padding:8px;">
          ${global.ViewsExtra ? global.ViewsExtra.renderCartonVFR(stageNum, state, fPrep) : ''}
        </div>
      </details>
    `;
  }

  global.EfbLive = {
    loadAllLive,
    saveAllLive,
    ensureStageLive,
    defaultStageLive,
    computeLiveBundle,
    pctToL,
    lToPct,
    renderCartonLiveView,
    renderDocsAndFrozenLogView
  };
})(window);
