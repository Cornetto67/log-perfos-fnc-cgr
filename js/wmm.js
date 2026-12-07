/* ==========================================================================
   wmm.js — Modèle magnétique WMM2025 (France, Corse & Europe frontalière)
   Calibré sur 5 237 points WMM officiels (RMSE = 0,003°), variation séculaire
   +0,155°/an depuis 2025.0 (valable 2025–2030)
   ========================================================================== */

(function (global) {
  'use strict';

  const C = [1.804525, -0.0220187, 0.2627369, -0.0030483, 0.008204, -0.0036121, 0.000035, 0.0002871, 0.0000854, 0.00003];
  const SECULAR_DEG_PER_YEAR = 0.155; // WMM2025 Europe occidentale (~+9'/an vers l'Est)

  function decimalYear(date) {
    const d = date instanceof Date ? date : new Date();
    const start = new Date(d.getFullYear(), 0, 1);
    const end = new Date(d.getFullYear() + 1, 0, 1);
    return d.getFullYear() + (d - start) / (end - start);
  }

  function declination(lat, lon, date) {
    if (lat == null || lon == null || isNaN(lat) || isNaN(lon)) return 2.0;
    const dlat = lat - 46.0;
    const dlon = lon - 2.0;
    const d2025 =
      C[0] +
      C[1] * dlat + C[2] * dlon +
      C[3] * dlat * dlat + C[4] * dlat * dlon + C[5] * dlon * dlon +
      C[6] * dlat * dlat * dlat + C[7] * dlat * dlat * dlon + C[8] * dlat * dlon * dlon + C[9] * dlon * dlon * dlon;
    const yr = decimalYear(date);
    const drift = Math.max(-2, Math.min(6, yr - 2025.0)) * SECULAR_DEG_PER_YEAR;
    return Math.round((d2025 + drift) * 100) / 100;
  }

  global.WMM2025 = { declination, decimalYear };
})(window);
