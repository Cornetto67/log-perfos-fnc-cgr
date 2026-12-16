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

    const targetIcao = phase === 'dgmt' ? (navStage.dgmtCode || '') : (phase === 'arr' ? (navStage.arr || '') : (navStage.dep || ''));
    const curMetar = (targetIcao && global.EfbWeather) ? global.EfbWeather.getMetar(targetIcao) : null;
    const metarCatCol = curMetar && global.EfbWeather && global.EfbWeather.CAT_COLORS[curMetar.category]
      ? global.EfbWeather.CAT_COLORS[curMetar.category].bg : '#475569';

    return `
      <!-- Frozen Prep Guarantee + METAR Quick Sync + Reset Live Button -->
      <div class="efb-lock-banner">
        <span>🔒 <strong>Prépa figée</strong> • Étape ${stageNum} : <b>${esc(navStage.dep || '—')} → ${esc(navStage.arr || '—')}</b>${hasDgmt && navStage.dgmtCode ? ` (Dég. ${esc(navStage.dgmtCode)})` : ''}</span>
        <div class="flex-row" style="gap:6px;flex-wrap:wrap;">
          ${targetIcao && phase !== 'enroute' ? `
            <button type="button" class="btn btn-sm" style="min-height:30px;background:${metarCatCol};color:#fff;border-color:${metarCatCol};"
              data-action="qff-sync-metar-carton" data-icao="${esc(targetIcao)}" data-target="${phase}">
              🌤 ${curMetar ? `${esc(curMetar.category)} ${curMetar.tempC != null ? curMetar.tempC + '°' : ''} Q${curMetar.qnhHpa || '—'} → Injecter` : `Charger METAR ${esc(targetIcao)}`}
            </button>` : ''}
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

      <!-- LIVE VERTICAL TERRAIN + ALTI STAB. N-1 PROFILE (En route mode!) -->
      ${phase === 'enroute' ? `
        <div class="card" style="background:#0b192c;border-color:#0ea5e9;padding:8px 10px;margin-bottom:10px;">
          <div id="qff-carton-profile-slot" style="color:#7dd3fc;font-size:12px;text-align:center;padding:8px;">
            ⏳ Chargement du profil relief SRTM + ALTI STAB. N-1…
          </div>
        </div>
      ` : ''}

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
  // VIEW 2 : 📑 FOREFLIGHT PLATES BINDER (Inline SIA / MIAC 2 PDF + Apple Pencil + Log Figé)
  // =========================================================================
  function renderPlatesBinderView(stageNum, state, navAll, fPrep, activeBinderId) {
    const stageKey = stageNum === 1 ? 'etape1' : 'etape2';
    const nav = navAll[stageKey];
    const unit = navAll.unit;
    const activeProcs = global.ProcPlate ? global.ProcPlate.collectActiveProcedures(navAll) : [];

    // Collect local MIAC 2 PDFs for DEP / ARR / DGMT
    const relevantIcaos = Array.from(new Set([nav.dep, nav.arr, nav.dgmtCode].filter(Boolean)));
    const localPdfs = [];
    if (global.Miac2Manager) {
      relevantIcaos.forEach(c => {
        global.Miac2Manager.getPdfsForIcao(c).forEach(pf => {
          if (!localPdfs.some(x => x.id === pf.id)) localPdfs.push(pf);
        });
      });
    }

    // Build binder tabs list
    const tabs = [];
    activeProcs.forEach(it => {
      tabs.push({ id: 'proc:' + it.key, kind: 'proc', icon: it.icon, label: `${it.obj.icao} ${it.obj.proc.n}`, col: it.col, data: it });
    });
    localPdfs.forEach(pf => {
      tabs.push({ id: 'pdf:' + pf.id, kind: 'pdf', icon: '🎖', label: `${pf.icao || 'MIAC2'} ${pf.name.replace(/\.pdf$/i, '')}`, col: '#b45309', data: pf });
    });
    tabs.push({ id: 'log', kind: 'log', icon: '🔒', label: `Log Figé Ét.${stageNum}`, col: '#0a84ff' });
    tabs.push({ id: 'vfr', kind: 'vfr', icon: '🌤', label: `Carton VFR`, col: '#30d158' });

    const curTab = tabs.find(t => t.id === activeBinderId) || tabs[0];

    let stageHtml = '';
    if (curTab.kind === 'proc') {
      const it = curTab.data;
      const p = it.obj;
      const planSvg = global.ProcPlate.renderPlanViewSvg(p, it.col);
      const profSvg = global.ProcPlate.renderProfileSvg(p, it.col);
      const linkedPdf = (p.proc && p.proc.pdfId && global.Miac2Manager) ? global.Miac2Manager.getPdfMeta(p.proc.pdfId) : null;
      const pdfUrl = p.proc && p.proc.u ? p.proc.u : '';

      stageHtml = `
        <div class="qff-plate-stage" data-qff-binder-key="plate_${esc(p.icao + '_' + p.proc.n)}">
          <div class="qff-plate-stage-hdr">
            <div>
              <span class="plate-badge" style="background:${it.col};">${it.icon} ${esc(it.tag)} · ${esc(it.stLabel)}</span>
              <strong style="margin-left:6px;font-size:13.5px;color:#fff;">${esc(p.icao)} — ${esc(p.proc.n)}</strong>
              ${p.proc.r ? `<span class="plate-rwy" style="margin-left:4px;">${esc(p.proc.r)}</span>` : ''}
              <div style="font-size:11px;color:#94a3b8;margin-top:3px;">
                ${p.procNm} Nm (+${p.extraNm} Nm Log) · ${p.proc.source === 'MIAC2' ? '🎖 MIAC 2 / Couche Locale' : 'eAIP France SIA'}
              </div>
            </div>
            <div class="flex-row" style="gap:5px;flex-wrap:wrap;">
              ${linkedPdf ? `<button type="button" class="btn btn-sm" style="background:#b45309;color:#fff;border-color:#b45309;" data-action="miac2-open-pdf" data-pdf-id="${esc(linkedPdf.id)}">🎖 PDF MIAC 2</button>` : ''}
              ${pdfUrl ? `<a href="${esc(pdfUrl)}" target="_blank" rel="noopener" class="btn btn-sm btn-primary">📑 SIA PDF ↗</a>` : ''}
              <button type="button" class="btn btn-sm" data-action="open-proc-plate" data-key="${esc(it.key)}">⤢ Plein écran</button>
            </div>
          </div>
          <div id="qff-inline-annot-slot" class="qff-annot-slot"></div>
          <div id="qff-inline-annot-host" style="padding:10px;background:#f8fafc;color:#0f172a;position:relative;">
            ${planSvg}
            ${profSvg ? `<div style="margin-top:8px;">${profSvg}</div>` : ''}
            <div class="table-wrap" style="margin-top:10px;border:1px solid #cbd5e1;border-radius:8px;overflow:auto;">
              <table class="proc-legs-table">
                <thead>
                  <tr><th>#</th><th>Point</th><th>Leg</th><th>Rm</th><th>Dist</th><th>Altitude</th><th>Pente</th></tr>
                </thead>
                <tbody>
                  ${(p.legsDetail || []).map((lg, idx) => `
                    <tr>
                      <td class="center mono">${idx + 1}</td>
                      <td class="mono" style="font-weight:800;">${esc(lg.wp)}</td>
                      <td class="center mono" style="color:#64748b;">${esc(lg.path)}</td>
                      <td class="center mono">${lg.mag != null ? String(lg.mag).padStart(3, '0') + '°' : '—'}</td>
                      <td class="center mono">${lg.dist != null ? lg.dist + ' Nm' : '—'}</td>
                      <td class="center mono" style="font-weight:700;">${esc(lg.altStr || '—')}</td>
                      <td class="center mono" style="color:${it.col};font-weight:700;">${esc(lg.vert || '')}</td>
                    </tr>`).join('')}
                </tbody>
              </table>
            </div>
            ${p.missedLegs && p.missedLegs.length ? `
              <div class="plate-missed-box" style="margin-top:8px;">
                <strong style="color:#be185d;">↩ API :</strong>
                ${p.missedLegs.map(ml => `<b>${esc(ml.wp)}</b>${ml.altStr ? ' [' + esc(ml.altStr) + ']' : ''}`).join(' → ')}
              </div>` : ''}
          </div>
        </div>`;
    } else if (curTab.kind === 'pdf') {
      const pf = curTab.data;
      stageHtml = `
        <div class="qff-plate-stage" data-qff-binder-key="miac2pdf_${esc(pf.id)}">
          <div class="qff-plate-stage-hdr">
            <div>
              <span class="plate-badge" style="background:#b45309;">🎖 MIAC 2 LOCAL</span>
              <strong style="margin-left:6px;color:#fff;">${esc(pf.icao ? pf.icao + ' — ' : '')}${esc(pf.name)}</strong>
            </div>
            <div class="flex-row" style="gap:5px;">
              <button type="button" class="btn btn-sm btn-primary" data-action="miac2-open-pdf" data-pdf-id="${esc(pf.id)}">⤢ Plein écran / iPad</button>
            </div>
          </div>
          <div id="qff-inline-annot-slot" class="qff-annot-slot"></div>
          <div id="qff-inline-annot-host" style="position:relative;min-height:540px;background:#1e293b;">
            <div id="qff-inline-pdf-slot" data-pdf-id="${esc(pf.id)}" style="height:560px;display:flex;align-items:center;justify-content:center;color:#94a3b8;">
              Chargement du PDF MIAC 2 hors-ligne…
            </div>
          </div>
        </div>`;
    } else if (curTab.kind === 'vfr') {
      stageHtml = `
        <div class="qff-plate-stage" style="padding:10px;">
          ${global.ViewsExtra ? global.ViewsExtra.renderCartonVFR(stageNum, state, fPrep) : ''}
        </div>`;
    } else {
      // Frozen Read-Only Log
      const fmtFuel = v => v == null ? '—' : (unit === '%' ? `${Math.round(v)}%` : `${Math.round(v)} ${unit}`);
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
              <strong class="mono" style="font-size:14px;color:#fff;">${esc(pt.code)}</strong>
              ${pt.navaidFreq ? `<span class="mono" style="font-size:11px;color:#38bdf8;margin-left:5px;">${esc(pt.navaidFreq)}</span>` : ''}
            </div>
            <div class="mono center" style="font-weight:800;">${fmtFuel(prevu)}</div>
            <div class="mono center" style="font-weight:800;color:#ff453a;">${fmtFuel(mini)}</div>
            <div class="mono center" style="font-size:11px;color:#94a3b8;">${pt.found ? '' : '⚠'}</div>
            <div style="text-align:right;">
              ${pt.found && pt.info ? `<button type="button" class="btn btn-sm btn-danger" style="min-height:28px;padding:2px 8px;font-size:11px;" data-action="efb-goto-and-map" data-code="${esc(pt.code)}" data-lat="${pt.info.lat}" data-lon="${pt.info.lon}">D→</button>` : ''}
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
              <div style="text-align:right;font-size:11px;">${esc(stLeg.altPrev || '')}${stLeg.altMini ? ' / <span style="color:#ff453a;">' + esc(stLeg.altMini) + '</span>' : ''}</div>
            </div>`;
        }
      });

      stageHtml = `
        <div class="qff-plate-stage">
          <div class="qff-plate-stage-hdr">
            <strong style="color:#fff;">🔒 Log Théorique Figé — Étape ${stageNum} (${esc(nav.dep || '—')} → ${esc(nav.arr || '—')})</strong>
            <span class="mono" style="font-size:12px;color:#38bdf8;">${Math.round(nav.main.totals.dist)} Nm · ${Math.round(nav.main.totals.tc)}' · Vp ${state[stageKey].vp}kt</span>
          </div>
          <div class="efb-frozen-log-row" style="background:#101826;font-size:10px;font-weight:800;text-transform:uppercase;color:#94a3b8;">
            <div>Point / Branche</div>
            <div class="center">TR0 Prév / Dist</div>
            <div class="center">TR0 Mini / Tc</div>
            <div class="center">Conso</div>
            <div style="text-align:right;">Direct / Alt</div>
          </div>
          ${logRows || '<div style="padding:18px;text-align:center;color:#94a3b8;">Aucun point préparé sur cette étape.</div>'}
        </div>`;
    }

    return `
      <!-- ForeFlight Plates Binder Tab Strip -->
      <div class="flex-between" style="gap:6px;margin-bottom:6px;flex-wrap:wrap;">
        <div class="qff-binder-tabs" style="flex:1;padding-bottom:0;">
          ${tabs.map(t => `
            <button type="button" class="qff-binder-tab ${t.id === curTab.id ? 'active' : ''}" data-qff-binder-tab="${esc(t.id)}">
              <span>${t.icon}</span><span>${esc(t.label)}</span>
            </button>
          `).join('')}
        </div>
        <button type="button" class="btn btn-sm" style="background:#b45309;color:#fff;border-color:#b45309;min-height:34px;" data-action="miac2-import-pdfs">+ PDF MIAC 2</button>
      </div>
      ${stageHtml}
    `;
  }

  function renderDocsAndFrozenLogView(stageNum, state, navAll, fPrep) {
    return renderPlatesBinderView(stageNum, state, navAll, fPrep, null);
  }

  // =========================================================================
  // VIEW 3 : 📋 NAVLOG FIGÉ + MTO VOL + DÉGAGEMENT (ForeFlight NavLog Tab)
  // =========================================================================
  function renderNavLogView(stageNum, state, navAll, fPrep) {
    const stageKey = stageNum === 1 ? 'etape1' : 'etape2';
    const nav = navAll[stageKey];
    const unit = navAll.unit;
    const fmtFuel = v => v == null ? '—' : (unit === '%' ? `${Math.round(v)}%` : `${Math.round(v)} ${unit}`);
    const adCodes = Array.from(new Set([nav.dep, nav.arr, nav.dgmtCode].filter(Boolean)));

    const renderBlockRows = (pts, segs, tr0P, tr0M, legsArr) => {
      let html = '';
      (pts || []).forEach((pt, i) => {
        if (!pt || !pt.code) return;
        html += `
          <div class="efb-frozen-log-row">
            <div>
              <strong class="mono" style="font-size:14px;color:#fff;">${esc(pt.code)}</strong>
              ${pt.navaidFreq ? `<span class="mono" style="font-size:11px;color:#38bdf8;margin-left:5px;">${esc(pt.navaidFreq)}</span>` : ''}
            </div>
            <div class="mono center" style="font-weight:800;">${fmtFuel(tr0P[i])}</div>
            <div class="mono center" style="font-weight:800;color:#ff453a;">${fmtFuel(tr0M[i])}</div>
            <div class="mono center" style="font-size:11px;color:#94a3b8;">${pt.found ? '' : '⚠'}</div>
            <div style="text-align:right;">
              ${pt.found && pt.info ? `<button type="button" class="btn btn-sm btn-danger" style="min-height:28px;padding:2px 8px;font-size:11px;" data-action="efb-goto-and-map" data-code="${esc(pt.code)}" data-lat="${pt.info.lat}" data-lon="${pt.info.lon}">D→</button>` : ''}
            </div>
          </div>`;
        if (i < segs.length && segs[i] && segs[i].valid) {
          const s = segs[i];
          const stLeg = (legsArr && legsArr[i]) || {};
          html += `
            <div class="efb-frozen-log-row is-leg">
              <div>Rm <b>${String(Math.round(s.rmDisp)).padStart(3, '0')}°</b> · Cm <b>${String(Math.round(s.cmDisp)).padStart(3, '0')}°</b></div>
              <div class="center"><b>${Math.round(s.distTotal)} Nm</b>${s.distSupp ? ' <span style="font-size:10px;">(+' + s.distSupp + ')</span>' : ''}</div>
              <div class="center"><b>${Math.round(s.tc)}'</b></div>
              <div class="center">−${fmtFuel(s.tr0)}</div>
              <div style="text-align:right;font-size:11px;">${esc(stLeg.altPrev || '')}${stLeg.altMini ? ' / <span style="color:#ff453a;">' + esc(stLeg.altMini) + '</span>' : ''}</div>
            </div>`;
        }
      });
      return html;
    };

    const metarCards = adCodes.map(code => {
      const m = global.EfbWeather ? global.EfbWeather.getMetar(code) : null;
      const cat = m && global.EfbWeather.CAT_COLORS[m.category] ? global.EfbWeather.CAT_COLORS[m.category] : { bg: '#475569', label: '—' };
      return `
        <div class="efb-note-box" style="border-left:4px solid ${cat.bg};">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:3px;">
            <strong style="color:#fff;font-size:12px;margin:0;">${esc(code)}</strong>
            <span style="background:${cat.bg};color:#fff;font-size:9.5px;font-weight:800;padding:1px 6px;border-radius:8px;">${esc(cat.label)} ${m && m.timeZ ? m.timeZ : ''}</span>
          </div>
          <div class="mono" style="font-size:11px;color:#cbd5e1;word-break:break-word;">${m ? esc(m.raw) : 'Pas de METAR en cache'}</div>
        </div>`;
    }).join('');

    return `
      <!-- Briefing METAR du vol -->
      ${adCodes.length ? `
        <div class="card" style="margin-bottom:10px;">
          <div class="card-header">
            <span>🌤 Briefing METAR — ${adCodes.join(' · ')}</span>
            <button type="button" class="btn btn-sm btn-primary" data-action="qff-refresh-metars" style="min-height:28px;">🔄 Actualiser MTO</button>
          </div>
          <div class="card-body" style="padding:8px;display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:8px;">
            ${metarCards}
          </div>
        </div>` : ''}

      <!-- Log Théorique Figé -->
      <div class="qff-plate-stage" style="margin-bottom:10px;">
        <div class="qff-plate-stage-hdr">
          <strong style="color:#fff;">🔒 NavLog Figé — Étape ${stageNum} (${esc(nav.dep || '—')} → ${esc(nav.arr || '—')})</strong>
          <span class="mono" style="font-size:12px;color:#38bdf8;">${Math.round(nav.main.totals.dist)} Nm · ${Math.round(nav.main.totals.tc)}' · Vp ${state[stageKey].vp}kt</span>
        </div>
        <div class="efb-frozen-log-row" style="background:#101826;font-size:10px;font-weight:800;text-transform:uppercase;color:#94a3b8;">
          <div>Point / Branche</div>
          <div class="center">TR0 Prév / Dist</div>
          <div class="center">TR0 Mini / Tc</div>
          <div class="center">Conso</div>
          <div style="text-align:right;">Direct / Alt</div>
        </div>
        ${renderBlockRows(nav.main.points, nav.main.segments, nav.mainTr0Prevu, nav.mainTr0Mini, state[stageKey].legs) || '<div style="padding:18px;text-align:center;color:#94a3b8;">Aucun point préparé sur cette étape.</div>'}
      </div>

      <!-- Bloc Dégagement Figé -->
      ${nav.hasDgmt ? `
        <div class="qff-plate-stage" style="margin-bottom:10px;">
          <div class="qff-plate-stage-hdr">
            <strong style="color:#ff9f0a;">↪ Dégagement — ${esc(nav.arr || '—')} → ${esc(nav.dgmtCode || 'DGMT')}</strong>
            <span class="mono" style="font-size:12px;color:#ff9f0a;">${Math.round(nav.dgmt.totals.dist)} Nm · ${Math.round(nav.dgmt.totals.tc)}'</span>
          </div>
          ${renderBlockRows(nav.dgmt.points, nav.dgmt.segments, nav.dgmtTr0Prevu, nav.dgmtTr0Mini, state[stageKey].dgmtLegs)}
        </div>` : ''}

      <!-- Carton VFR repliable -->
      <details class="qff-plate-stage" style="padding:0;">
        <summary class="qff-plate-stage-hdr" style="cursor:pointer;list-style:none;">
          <strong style="color:#fff;">🌤 Carton Perfo VFR — Étape ${stageNum}</strong>
          <span style="color:#94a3b8;">▾</span>
        </summary>
        <div style="padding:10px;">
          ${global.ViewsExtra ? global.ViewsExtra.renderCartonVFR(stageNum, state, fPrep) : ''}
        </div>
      </details>
    `;
  }

  // =========================================================================
  // VIEW 4 : ⋯ MORE — LIAISON AUTOMATIQUE PRÉPA + MIAC 2 + AIRAC + SYNC
  // =========================================================================
  function renderMoreHubView(state, navAll, db, syncCfg, moreSub, ui, ptsIndex) {
    const sub = moreSub || 'link';
    const e1 = navAll.etape1, e2 = navAll.etape2;
    const hasTok = !!(syncCfg && syncCfg.token && syncCfg.token.length >= 10);
    const fmtDate = iso => iso ? String(iso).replace('T', ' ').slice(0, 16) + 'Z' : 'Jamais';

    let body = '';
    if (sub === 'miac2' && global.Miac2Manager) {
      body = global.Miac2Manager.renderManagerView(db.miac2Procs || [], ui, ptsIndex);
    } else if (sub === 'points' && global.ViewsExtra) {
      body = global.ViewsExtra.renderPointsManager(db.points, ui, {
        meta: db.airacMeta, airacCount: db.airacLayer.length, localCount: db.localLayer.length
      });
    } else {
      body = `
        <div class="qff-plate-stage" style="margin-bottom:10px;">
          <div class="qff-plate-stage-hdr">
            <strong style="color:#fff;">🔗 Liaison Automatique avec l'Appli Préparation</strong>
            <span class="pill pill-ok">Partage local temps réel actif</span>
          </div>
          <div style="padding:12px;">
            <div style="font-size:12.5px;color:#cbd5e1;line-height:1.5;margin-bottom:12px;">
              <b>QuasiForeFlight</b> est votre EFB pur cockpit (lecture seule sur la prépa). Il récupère automatiquement votre vol préparé dans l'application <b>Log + Perfos FENNEC</b> :
              <ul style="margin:6px 0 0;padding-left:18px;">
                <li><b>Sur le même appareil (iPad / PC) :</b> synchronisation <b>instantanée et automatique</b> dès que vous modifiez votre prépa.</li>
                <li><b>Depuis votre PC vers l'iPad :</b> récupération en 1 tap (et vérification automatique au lancement en Wi-Fi) via votre cloud privé <b>☁️ Sync</b>.</li>
              </ul>
            </div>

            <div class="efb-notes-grid" style="margin-bottom:12px;">
              <div class="efb-note-box">
                <strong>Vol Préparé Actif (Étape 1)</strong>
                <span class="mono" style="font-size:14px;font-weight:800;color:#38bdf8;">${esc(e1.dep || '—')} → ${esc(e1.arr || '—')}</span>
                <div style="font-size:11px;color:#94a3b8;margin-top:2px;">${Math.round(e1.main.totals.dist)} Nm · ${Math.round(e1.main.totals.tc)}' · ${esc(e1.regime)}${e1.hasDgmt ? ' · Dég. ' + esc(e1.dgmtCode) : ''}</div>
              </div>
              <div class="efb-note-box">
                <strong>Étape 2 &amp; Appareil</strong>
                <span class="mono" style="font-size:13px;font-weight:800;color:#fff;">${e2.hasRoute ? esc(e2.dep + ' → ' + e2.arr) : 'Aucune Étape 2'}</span>
                <div style="font-size:11px;color:#94a3b8;margin-top:2px;">${esc(state.aircraftType)} · Dernière sync vol : ${esc(fmtDate(syncCfg && syncCfg.lastFlightAt))}</div>
              </div>
            </div>

            <div class="flex-row" style="gap:8px;flex-wrap:wrap;">
              <button type="button" class="btn btn-primary" data-action="qff-pull-prepa-now" style="min-height:42px;">🔄 Récupérer ma Prépa maintenant (Local + Cloud PC)</button>
              <a href="../index.html" class="btn btn-success" style="min-height:42px;text-decoration:none;">📐 Ouvrir l'Appli Préparation (Log / Perfos / PDF) ↗</a>
              <button type="button" class="btn" id="btn-more-open-sync" style="min-height:42px;">☁️ Réglages Sync ${hasTok ? '(Connecté)' : '(Configurer clé)'}</button>
            </div>
          </div>
        </div>
      `;
    }

    return `
      <div class="qff-binder-tabs" style="margin-bottom:4px;">
        <button type="button" class="qff-binder-tab ${sub === 'link' ? 'active' : ''}" data-qff-more-sub="link">🔗 Liaison Prépa</button>
        <button type="button" class="qff-binder-tab ${sub === 'miac2' ? 'active' : ''}" data-qff-more-sub="miac2">🎖 MIAC 2 (${(db.miac2Procs || []).length})</button>
        <button type="button" class="qff-binder-tab ${sub === 'points' ? 'active' : ''}" data-qff-more-sub="points">📡 Base AIRAC / Points</button>
      </div>
      ${body}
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
    renderPlatesBinderView,
    renderNavLogView,
    renderMoreHubView,
    renderDocsAndFrozenLogView
  };
})(window);
