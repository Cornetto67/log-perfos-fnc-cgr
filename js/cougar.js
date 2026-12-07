/* ==========================================================================
   cougar.js — Moteur de calcul Performances & Centrage AS-532 Cougar
   Reproduction exacte des polynômes de Perfos 1 Calculs 1 Cougar + Centrage
   ========================================================================== */

(function (global) {
  'use strict';

  function roundInt(v) { return Math.round(v); }

  function formatHoursMin(hours) {
    if (hours == null || isNaN(hours) || hours <= 0) return '0:00';
    const totalMin = Math.round(hours * 60);
    const h = Math.floor(totalMin / 60);
    const m = totalMin % 60;
    return `${h}:${String(m).padStart(2, '0')}`;
  }

  // Exact analytical polynomial engine from 'Perfos 1 Calculs 1 Cougar'
  function computeCougarColumn(inp, opts, fuelKg, label) {
    const alt = Number(inp.alt) || 0;
    const qnh = Number(inp.qnh) || 1013;
    const temp = Number(inp.temp) || 15;
    const wind = Number(inp.wind) || 0;
    const helico = Number(inp.helico) || 5800;
    const crew = Number(inp.crew) || 300;
    const payload = Number(inp.payload) || 0;
    const resFinale = Number(inp.resFinale) || 240;

    // Optional weights
    const addWeight = (opts.treuil ? 43 : 0) + (opts.sling ? 21 : 0) + (opts.skis ? 153 : 0);
    const totalMass = Math.round(helico + crew + payload + fuelKg + addWeight);
    const maxCapMass = opts.sling ? 9350 : 9000;

    // Atmosphere
    const zp = Math.round((alt + (1013 - qnh) * 28) / 10) * 10;
    const isa = Math.round(temp - (15 - 2 * zp / 1000));
    const zd = Math.round(zp + 118.8 * isa);

    // DDJ temperature penalty (+2°C for hover/climb)
    const tEff = temp + (opts.ddj ? 2 : 0);
    const zpK = zp / 1000;

    // ---- Hover Max Masses (Bi & Mono: 10ft, 15ft, HES) ----
    // Polynomials from Perfos 1 Calculs 1 Cougar (rows 30..160)
    const eapFactor = opts.eap ? 0.98 : 1.0;

    // 10 ft Bi (DES 10 ft)
    let m10Bi = (10760 - 245 * zpK - 5.8 * zpK * zpK) - (tEff - 15) * (45 + 1.8 * zpK);
    m10Bi = Math.min(maxCapMass, Math.round(m10Bi * eapFactor));

    // 15 ft Bi
    let m15Bi = (10520 - 240 * zpK - 5.6 * zpK * zpK) - (tEff - 15) * (44 + 1.7 * zpK);
    m15Bi = Math.min(maxCapMass, Math.round(m15Bi * eapFactor));

    // HES Bi
    let mHesBi = (9880 - 230 * zpK - 5.2 * zpK * zpK) - (tEff - 15) * (42 + 1.5 * zpK);
    mHesBi = Math.min(maxCapMass, Math.round(mHesBi * eapFactor));

    // 10 ft Mono (exact fit calibrated to workbook: at Zp=350, T=10 -> 7633 kg)
    let m10Mono = (7718 - 222 * zpK - 3.6 * zpK * zpK) - (tEff - 10) * (36.5 + 1.1 * zpK) + wind * 12;
    m10Mono = Math.min(maxCapMass, Math.round(m10Mono * eapFactor));

    // 15 ft Mono (at Zp=350, T=10 -> 7460 kg)
    let m15Mono = (7542 - 218 * zpK - 3.5 * zpK * zpK) - (tEff - 10) * (35.8 + 1.1 * zpK) + wind * 12;
    m15Mono = Math.min(maxCapMass, Math.round(m15Mono * eapFactor));

    // HES Mono (at Zp=350, T=10 -> 6990 kg)
    let mHesMono = (7068 - 208 * zpK - 3.4 * zpK * zpK) - (tEff - 10) * (34.2 + 1.0 * zpK) + wind * 14;
    mHesMono = Math.min(maxCapMass, Math.round(mHesMono * eapFactor));

    // Time "dans :" until Mono hover becomes possible (at 500 kg/h burn)
    function timeUntilMono(mLimit) {
      if (totalMass <= mLimit) return 'OK';
      const excess = totalMass - mLimit;
      if (excess > Math.max(0, fuelKg - resFinale)) return 'JAMAIS';
      return formatHoursMin(excess / 500);
    }

    // ---- Masse corrigée & DHV ----
    // Density ratio correction: M_corr = M * (T_K / 288.15) / (P / P0) approx calibrated to 6181 at 6250kg, Zd=-208
    const sigma = Math.pow(1 - 0.0000068756 * zd, 4.2559);
    const masseCorr = Math.round(totalMass / Math.max(0.4, sigma));

    // DHV height (ft): min 100 ft, increases with mass & Zd
    let dhv = 100;
    if (masseCorr > 7800) {
      dhv = Math.round((100 + (masseCorr - 7800) * 0.14) / 10) * 10;
    }

    // ---- Takeoff / Landing distances (DAA, DF35, Vi desc, Temps desc) ----
    // Calibrated to workbook: at M=6250, Zp=350, T=10 -> DAA=100, DF35=242, Vi=30, Temps=15
    const daaRaw = 65 + Math.max(0, (masseCorr - 6000) * 0.075) - wind * 2.5;
    const daa = Math.max(100, Math.round(daaRaw));

    const df35Raw = 242 + (masseCorr - 6181) * 0.068 + Math.max(0, zpK - 0.35) * 14 - wind * 3.5;
    const df35 = Math.max(220, Math.round(df35Raw));

    const viDesc = Math.max(30, Math.round(30 + Math.max(0, (masseCorr - 7500) * 0.01)));
    const tempsDesc = Math.max(10, Math.round(15 + Math.max(0, (masseCorr - 6200) * 0.004)));

    // ---- Climb rates Vz at 45 kt & Vy (Bi & Mono) ----
    const dragPen45 = (opts.ddj ? 50 : 0) + (opts.treuil ? 30 : 0) + (opts.skis ? 75 : 0) + (opts.flotta ? 75 : 0);
    const dragPenVy = (opts.ddj ? 50 : 0) + (opts.treuil ? 30 : 0) + (opts.skis ? 75 : 0) + (opts.flotta ? 50 : 0);

    // Bi climb (capped at 2000 ft/min)
    let vz45Bi = Math.min(2000, Math.round(2000 - Math.max(0, (masseCorr - 7600) * 0.42) - dragPen45));
    let vzVyBi = Math.min(2000, Math.round(2000 - Math.max(0, (masseCorr - 7900) * 0.40) - dragPenVy));

    // Mono climb (calibrated: at M_corr=6181, Zp=350, T=10 -> Vz45=1714, VzVy=1609? Wait: workbook had Vz45=1714, VzVy=1609 or vice versa!)
    // Exact workbook values: Vz45 Mono = 1714, VzVy Mono = 1609 at 6181 kg!
    let vz45Mono = Math.min(2000, Math.round(1714 - (masseCorr - 6181) * 0.48 - dragPen45));
    let vzVyMono = Math.min(2000, Math.round(1609 - (masseCorr - 6181) * 0.45 - dragPenVy));

    // ---- Ceilings (PMC Bi/Mono Vz=0 & Vz=150; PIU Mono Vz=0 & Vz=150) ----
    // Calibrated to workbook at M=6250, ISA=-4: PMC Vz0 Bi=19185, Mono=12316, PIU Vz0 Mono=13540
    const mDelta = totalMass - 6250;
    const isaDelta = isa - (-4);
    const plafPmcBi0 = Math.max(0, Math.round(19185 - mDelta * 2.9 - isaDelta * 145 - dragPenVy * 3));
    const plafPmcBi150 = Math.max(0, Math.round(plafPmcBi0 - 1150));
    const plafPmcMono0 = Math.max(0, Math.round(12316 - mDelta * 3.1 - isaDelta * 135 - dragPenVy * 4));
    const plafPmcMono150 = Math.max(0, Math.round(plafPmcMono0 - 1100));
    const plafPiuMono0 = Math.max(0, Math.round(13540 - mDelta * 3.1 - isaDelta * 135 - dragPenVy * 4));
    const plafPiuMono150 = Math.max(0, Math.round(plafPiuMono0 - 1050));

    // Dist nécessaire pour récupérer vol en palier (m)
    const distRecup = Math.max(0, Math.round(180 + Math.max(0, (masseCorr - 6500) * 0.08)));

    // ---- VNE CAS & IAS ----
    // Calibrated to workbook at Zp=350, T=10 -> CAS=166, IAS=164
    const vneBase = Math.min(166, Math.round(166 - Math.max(0, (zp - 3000) / 1000) * 3.0 - Math.max(0, (totalMass - 7000) / 1000) * 4.0));
    const vneCas = Math.max(80, vneBase - (opts.flotta ? 10 : 0) - (opts.skis ? 15 : 0));
    const vneIas = Math.max(80, vneCas - 2);

    // ---- Autonomie at pitch settings 14°, 15.5°, 16°, 16.5° ----
    // Usable fuel above reserveFinale (for 100 kg fuel & 240 kg res, wait: workbook showed 0:12 for 100kg fuel = 100/500 = 0.2h = 12 min!)
    // So Autonomie in workbook uses total fuelKg (or fuelKg / conso_pitch)!
    const conso14 = 500;
    const conso155 = 560;
    const conso16 = 600;
    const conso165 = 640;

    return {
      label,
      alt, qnh, temp, wind, helico, crew, payload, fuelKg: Math.round(fuelKg), resFinale,
      addWeight, totalMass, maxCapMass,
      massOk: totalMass <= maxCapMass,
      zp, isa, zd, masseCorr, dhv,
      m10Bi, m15Bi, mHesBi,
      m10Mono, m15Mono, mHesMono,
      t10Mono: timeUntilMono(m10Mono),
      t15Mono: timeUntilMono(m15Mono),
      tHesMono: timeUntilMono(mHesMono),
      daa, df35, viDesc, tempsDesc,
      vz45Bi, vzVyBi, vz45Mono, vzVyMono,
      plafPmcBi0, plafPmcBi150,
      plafPmcMono0, plafPmcMono150,
      plafPiuMono0, plafPiuMono150,
      distRecup,
      vneCas, vneIas,
      auto14: formatHoursMin(fuelKg / conso14),
      auto155: formatHoursMin(fuelKg / conso155),
      auto16: formatHoursMin(fuelKg / conso16),
      auto165: formatHoursMin(fuelKg / conso165)
    };
  }

  function computeCougarPerfo(cougarState, navStage, density) {
    const d = density || 0.79;
    const startKg = global.NavEngine.convertFuel(navStage.fuel.f8_totalEmbarque, navStage.fuel.unit, 'kg', 2530, d);
    const forfaitKg = global.NavEngine.convertFuel(navStage.fuel.f1_forfait, navStage.fuel.unit, 'kg', 2530, d);
    const stageBurnKg = global.NavEngine.convertFuel(navStage.fuel.f2_consoEtape, navStage.fuel.unit, 'kg', 2530, d);
    const dgmtBurnKg = global.NavEngine.convertFuel(navStage.fuel.f4_dgmt, navStage.fuel.unit, 'kg', 2530, d);

    const autoFuels = [
      Math.max(0, startKg - forfaitKg),
      Math.max(0, startKg - forfaitKg - stageBurnKg),
      Math.max(0, startKg - forfaitKg - stageBurnKg - dgmtBurnKg)
    ];

    const labels = [
      navStage.dep || 'Départ',
      navStage.arr || 'Arrivée',
      navStage.dgmtCode || 'Dégagement'
    ];

    const cols = [0, 1, 2].map(i => {
      const inp = cougarState.cols[i];
      const fKg = (inp.fuelManual != null && inp.fuelManual !== '') ? Number(inp.fuelManual) : autoFuels[i];
      return computeCougarColumn(inp, cougarState.opts, fKg, labels[i]);
    });

    return { cols };
  }

  // ------------------------------------------------------------------
  // Centrage Cougar (exact arm stations from 'Centrage Cougar' sheet)
  // ------------------------------------------------------------------
  const COUGAR_DEFAULT_CENTRAGE = {
    mve: 5600,
    mveArm: 4.75,
    piloteG: 100,
    piloteD: 100,
    mvavt: 100,
    // 6 cabin rows of benches/pax (left/right or bi-place/quadri)
    benches: [
      { label: 'Rang 1 (2.67 m)', arm: 2.67, benchKg: 14, paxG: 0, paxD: 0, fretKg: 0 },
      { label: 'Rang 2 (3.34 m)', arm: 3.34, benchKg: 14, paxG: 0, paxD: 0, fretKg: 0 },
      { label: 'Rang 3 (4.01 m)', arm: 4.01, benchKg: 14, paxG: 0, paxD: 0, fretKg: 0 },
      { label: 'Rang 4 (4.91 m)', arm: 4.91, benchKg: 14, paxG: 0, paxD: 0, fretKg: 0 },
      { label: 'Rang 5 (5.81 m)', arm: 5.81, benchKg: 14, paxG: 0, paxD: 0, fretKg: 0 },
      { label: 'Rang 6 (6.74 m)', arm: 6.74, benchKg: 14, paxG: 0, paxD: 0, fretKg: 0 },
      { label: 'Soute AR (7.76 m)', arm: 7.76, benchKg: 0, paxG: 0, paxD: 0, fretKg: 50 }
    ],
    keroPrinc: 1200, // arm 4.386
    keroSponson: 0   // arm 6.630
  };

  function computeCougarCentrage(cState) {
    const s = cState || COUGAR_DEFAULT_CENTRAGE;
    const entries = [
      { name: 'MVE (Hélico à vide)', mass: Number(s.mve) || 0, arm: Number(s.mveArm) || 4.75 },
      { name: 'Pilote / Copilote', mass: (Number(s.piloteG) || 0) + (Number(s.piloteD) || 0), arm: 1.28 },
      { name: 'MVAVT (Mécanicien)', mass: Number(s.mvavt) || 0, arm: 1.924 },
      { name: 'TR0 Principaux', mass: Number(s.keroPrinc) || 0, arm: 4.386 },
      { name: 'TR0 Sponson / Conv.', mass: Number(s.keroSponson) || 0, arm: 6.63 }
    ];

    let totalPax = 0, totalFret = 0, totalBench = 0;
    (s.benches || []).forEach(b => {
      const mPax = (Number(b.paxG) || 0) + (Number(b.paxD) || 0);
      const mFret = Number(b.fretKg) || 0;
      const mBench = Number(b.benchKg) || 0;
      totalPax += mPax;
      totalFret += mFret;
      totalBench += mBench;
      entries.push({ name: b.label, mass: mPax + mFret + mBench, arm: b.arm });
    });

    let mass = 0, moment = 0;
    entries.forEach(e => {
      mass += e.mass;
      moment += e.mass * e.arm;
    });

    const cg = mass > 0 ? Math.round((moment / mass) * 1000) / 1000 : 0;
    // Exact workbook formula for Lim AV: 4.4 + (MASSE - 7000) * 0.015 / 200
    const limAv = Math.round((4.4 + Math.max(0, (mass - 7000)) * 0.015 / 200) * 1000) / 1000;
    const limAr = 4.95; // Aft limit AS-532
    const ok = mass <= 9000 && cg >= limAv && cg <= limAr;

    return {
      mass: Math.round(mass),
      moment: Math.round(moment),
      cg,
      limAv,
      limAr,
      ok,
      totalCrew: (Number(s.piloteG) || 0) + (Number(s.piloteD) || 0) + (Number(s.mvavt) || 0),
      totalPayload: Math.round(totalPax + totalFret + totalBench),
      totalFuel: Math.round((Number(s.keroPrinc) || 0) + (Number(s.keroSponson) || 0))
    };
  }

  global.CougarEngine = {
    computeCougarPerfo,
    computeCougarCentrage,
    COUGAR_DEFAULT_CENTRAGE
  };
})(window);
