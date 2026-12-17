#!/usr/bin/env python3
"""
update_sia_plates.py — Catalogue & Téléchargeur officiel de TOUTES les cartes
eAIP France SIA (122 terrains IFR : Airport/Sol, Departure/SID, Arrival/STAR,
Approach/IAC, Other/ATCSMAC/VFR) pour QuasiForeFlight.

Classifie chaque carte exactement comme ForeFlight :
  - airport   : ADC, APDC, GMC, PATC, AOC, VAC (cartes sol / parking / obstacles)
  - departure : SID (départs IFR)
  - arrival   : STAR (arrivées IFR)
  - approach  : IAC (RNP, ILS, LOC, VOR, NDB, VPT, MVL)
  - other     : ATCSMAC, VFR, consignes, cartes complémentaires

Usage :
  python scripts/update_sia_plates.py --index-only   # Génère data/sia_plates_index.json/.js (~10 s)
  python scripts/update_sia_plates.py                # Index + télécharge tous les PDF dans data/sia_plates/
"""

import argparse
import concurrent.futures
import json
import math
import os
import re
import sys
import urllib.request
from datetime import datetime, timedelta, timezone

try:
    import pymupdf
except ImportError:
    pymupdf = None

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(ROOT, 'data')
PLATES_DIR = os.path.join(DATA_DIR, 'sia_plates')

# ============================================================================
# AUTOMATIC GEOREFERENCING OF OFFICIAL SIA FRANCE PDF CHARTS
# Decodes SIA Type1 /Encoding /Differences (/MT<ASCII>) graticule coordinates
# directly from PDF vector streams + snaps to exact vector tick marks & neatline
# ============================================================================
WIN1252_EXTRA = {
    145: 0x0027, 146: 0x0027,  # single quotes -> ' (minutes)
    147: 0x0022, 148: 0x0022,  # double quotes -> " (seconds)
    150: 0x002D, 151: 0x002D,  # dashes
    176: 0x00B0, 186: 0x00B0,  # degree °
}

RE_DEG = re.compile(r"^(\d{1,3})°([NSEW]?)$")
RE_MIN = re.compile(r"^(\d{1,2})'([NSEW]?)$")
RE_SEC_INT = re.compile(r'^(\d{1,2})"([NSEW]?)$')


def _inject_mt_tounicode(doc):
    for xref in range(1, doc.xref_length()):
        if doc.xref_get_key(xref, "Type")[1] != "/Font":
            continue
        if doc.xref_get_key(xref, "ToUnicode")[0] != "null":
            continue
        enc_t, enc_v = doc.xref_get_key(xref, "Encoding")
        if enc_t == "xref":
            enc_obj = doc.xref_object(int(enc_v.split()[0]))
        elif enc_t == "dict":
            enc_obj = enc_v
        else:
            continue
        m = re.search(r"/Differences\s*\[(.*?)\]", enc_obj, re.S)
        if not m:
            continue
        code = 0
        mapping = {}
        for tok in m.group(1).split():
            if tok.startswith("/"):
                name = tok[1:]
                mm = re.match(r"MT(\d+)$", name)
                if mm:
                    val = int(mm.group(1))
                    if val in WIN1252_EXTRA:
                        mapping[code] = WIN1252_EXTRA[val]
                    elif 32 <= val <= 255:
                        mapping[code] = val
                elif name == "degree":
                    mapping[code] = 0x00B0
                elif name in ("quotesingle", "quoteright", "minute"):
                    mapping[code] = 0x0027
                elif name in ("quotedbl", "quotedblright", "second"):
                    mapping[code] = 0x0022
                code += 1
            else:
                try:
                    code = int(tok)
                except ValueError:
                    pass
        if not mapping:
            continue
        items = sorted(mapping.items())
        lines = [
            "/CIDInit /ProcSet findresource begin",
            "12 dict begin begincmap",
            "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def",
            "/CMapName /Adobe-Identity-UCS def /CMapType 2 def",
            "1 begincodespacerange <00> <FF> endcodespacerange"
        ]
        for i in range(0, len(items), 100):
            chunk = items[i:i + 100]
            lines.append(f"{len(chunk)} beginbfchar")
            for c, u in chunk:
                lines.append(f"<{c:02X}> <{u:04X}>")
            lines.append("endbfchar")
        lines.append("endcmap CMapName currentdict /CMap defineresource pop end end")
        new_xref = doc.get_new_xref()
        doc.update_object(new_xref, "<< >>")
        doc.update_stream(new_xref, "\n".join(lines).encode("ascii"))
        doc.xref_set_key(xref, "ToUnicode", f"{new_xref} 0 R")


def _fit_line(pts, sign_req=0):
    n = len(pts)
    if n < 2:
        return None
    best = None
    for i in range(n):
        for j in range(i + 1, n):
            p1, v1 = pts[i]
            p2, v2 = pts[j]
            if abs(p2 - p1) < 15 or abs(v2 - v1) < 1e-5:
                continue
            slope = (v2 - v1) / (p2 - p1)
            if sign_req < 0 and slope >= 0:
                continue
            if sign_req > 0 and slope <= 0:
                continue
            intercept = v1 - slope * p1
            inliers = []
            for p, v in pts:
                pred_p = (v - intercept) / slope
                if abs(pred_p - p) <= 3.2:
                    inliers.append((p, v))
            if len(inliers) >= 2:
                mx = sum(p for p, _ in inliers) / len(inliers)
                mv = sum(v for _, v in inliers) / len(inliers)
                num = sum((p - mx) * (v - mv) for p, v in inliers)
                den = sum((p - mx) ** 2 for p, _ in inliers)
                if den < 1e-6:
                    continue
                s = num / den
                if sign_req < 0 and s >= 0:
                    continue
                if sign_req > 0 and s <= 0:
                    continue
                b = mv - s * mx
                errs = [abs((v - b) / s - p) for p, v in inliers]
                max_err = max(errs)
                span_p = abs(max(p for p, _ in inliers) - min(p for p, _ in inliers))
                score = (len(inliers), -round(max_err, 2), span_p)
                if best is None or score > best[0]:
                    best = (score, s, b, max_err, inliers)
    return best


def _resolve_lon_signs(raw_lons, ad_lon, expected_lon_s):
    if len(raw_lons) < 2:
        return None
    raw_lons = sorted(raw_lons, key=lambda t: t[0])
    dedup = []
    for item in raw_lons:
        if dedup and abs(item[0] - dedup[-1][0]) < 5 and abs(item[1] - dedup[-1][1]) < 1e-5:
            continue
        dedup.append(item)
    if len(dedup) < 2:
        return None

    cands = [
        [(x, +v) for x, v, h in dedup if h != 'W'],
        [(x, -v) for x, v, h in dedup if h != 'E'],
    ]
    if abs(ad_lon) < 2.8:
        for k in range(1, len(dedup)):
            arr = []
            ok = True
            for idx, (x, v, h) in enumerate(dedup):
                if idx < k:
                    if h == 'E':
                        ok = False
                        break
                    arr.append((x, -v))
                else:
                    if h == 'W':
                        ok = False
                        break
                    arr.append((x, +v))
            if ok:
                cands.append(arr)

    best_fit = None
    for arr in cands:
        if len(arr) < 2:
            continue
        fit = _fit_line(arr, sign_req=+1)
        if not fit:
            continue
        _, slope, intercept, max_err, inliers = fit
        aspect = expected_lon_s / slope
        if not (0.90 <= aspect <= 1.10):
            continue
        mid_lon = sum(v for _, v in inliers) / len(inliers)
        if abs(mid_lon - ad_lon) > 3.5:
            continue
        rank = (len(inliers), -abs(aspect - 1.0), -max_err, -abs(mid_lon - ad_lon))
        if best_fit is None or rank > best_fit[0]:
            best_fit = (rank, slope, intercept, max_err, inliers, aspect)
    return best_fit


def extract_sia_georef(pdf_path, ad_lat, ad_lon):
    """Extract exact WGS84 bounds + plan-view crop from an official SIA France PDF chart."""
    if pymupdf is None or not os.path.exists(pdf_path):
        return None
    try:
        doc = pymupdf.open(pdf_path)
    except Exception:
        return None
    try:
        if len(doc) == 0:
            return None
        _inject_mt_tounicode(doc)
        pg = doc[0]
        W, H = pg.rect.width, pg.rect.height
        words = pg.get_text("words")
        if not words:
            return None

        drawings = pg.get_drawings()
        hticks = []
        vticks = []
        big_h = []
        big_rects = []
        for d in drawings:
            dr = d.get("rect")
            if dr and dr.width > W * 0.55 and dr.height > H * 0.25 and dr.y0 >= 70:
                big_rects.append((dr.x0, dr.y0, dr.x1, dr.y1))
                big_h.append((dr.y0, dr.x0, dr.x1))
                big_h.append((dr.y1, dr.x0, dr.x1))
            for item in d["items"]:
                if item[0] == "l":
                    p1, p2 = item[1], item[2]
                    dx, dy = abs(p1.x - p2.x), abs(p1.y - p2.y)
                    if dy < 0.8:
                        y = (p1.y + p2.y) / 2.0
                        x0, x1 = min(p1.x, p2.x), max(p1.x, p2.x)
                        if 4.0 <= dx <= 24.0:
                            hticks.append((y, x0, x1))
                        elif dx > W * 0.45:
                            big_h.append((y, x0, x1))
                    elif dx < 0.8:
                        x = (p1.x + p2.x) / 2.0
                        y0, y1 = min(p1.y, p2.y), max(p1.y, p2.y)
                        if 4.0 <= dy <= 24.0:
                            vticks.append((x, y0, y1))
                elif item[0] == "re":
                    r = item[1]
                    if r.width > W * 0.45 and r.height > H * 0.20:
                        big_rects.append((r.x0, r.y0, r.x1, r.y1))
                        big_h.append((r.y0, r.x0, r.x1))
                        big_h.append((r.y1, r.x0, r.x1))

        deg_w = []
        min_w = []
        sec_w = []
        for wd in words:
            x0, y0, x1, y1, txt = wd[0], wd[1], wd[2], wd[3], wd[4].strip()
            fh = y1 - y0
            if fh < 4.0 or fh > 11.5:
                continue
            m = RE_DEG.match(txt)
            if m:
                deg_w.append((x0, y0, x1, y1, int(m.group(1)), m.group(2)))
                continue
            m = RE_MIN.match(txt)
            if m:
                mins = int(m.group(1))
                if mins < 60:
                    min_w.append((x0, y0, x1, y1, mins, m.group(2)))
                continue
            m = RE_SEC_INT.match(txt)
            if m:
                secs = int(m.group(1))
                if secs < 60:
                    sec_w.append((x0, y0, x1, y1, secs, m.group(2)))

        lat_pts = []
        lon_raw = []

        for dx0, dy0, dx1, dy1, dval, dhemi in deg_w:
            # 1) Vertical stacked deg / min (/ sec) -> Latitude graticule (anywhere in plan view!)
            if abs(dval - abs(ad_lat)) <= 2.5:
                best_m = None
                for mx0, my0, mx1, my1, mval, mhemi in min_w:
                    if abs(mx0 - dx0) <= 5.0 and 0.0 <= (my0 - dy1) <= 6.5:
                        best_m = (mx0, my0, mx1, my1, mval, mhemi)
                        break
                if best_m:
                    mx0, my0, mx1, my1, mval, mhemi = best_m
                    sval = 0
                    # Check optional integer seconds directly below minutes (e.g. 50° / 31' / 30" on ADC charts)
                    for sx0, sy0, sx1, sy1, sv, shemi in sec_w:
                        if abs(sx0 - mx0) <= 5.0 and 0.0 <= (sy0 - my1) <= 6.0:
                            sval = sv
                            break
                    val = dval + mval / 60.0 + sval / 3600.0
                    if ad_lat < 0:
                        val = -val
                    y_mid = (dy1 + my0) / 2.0
                    near_ht = [
                        ht for ht in hticks
                        if ht[1] <= dx0 + 4 and ht[2] >= dx0 - 4 and abs(ht[0] - y_mid) <= 10.5
                    ]
                    if near_ht:
                        near_ht.sort(key=lambda ht: (-(ht[2] - ht[1] >= 6.5), abs(ht[0] - y_mid)))
                        y_exact = near_ht[0][0]
                    else:
                        y_exact = y_mid
                    lat_pts.append((y_exact, val, dx0))

            # 2) Horizontal deg + min (+ optional integer sec) -> Longitude graticule
            if abs(dval - abs(ad_lon)) <= 3.5:
                best_m = None
                for mx0, my0, mx1, my1, mval, mhemi in min_w:
                    if abs(my0 - dy0) <= 2.5 and 0.5 <= (mx0 - dx1) <= 10.5:
                        # Reject coordinate tables with decimal seconds (e.g. 06.00")
                        has_dec_sec = any(
                            abs(w[1] - my0) <= 2.5 and 0 <= (w[0] - mx1) <= 8.0 and '"' in w[4] and '.' in w[4]
                            for w in words
                        )
                        if not has_dec_sec:
                            best_m = (mx0, my0, mx1, my1, mval, mhemi)
                            break
                if best_m:
                    mx0, my0, mx1, my1, mval, mhemi = best_m
                    sval = 0
                    for sx0, sy0, sx1, sy1, sv, shemi in sec_w:
                        if abs(sy0 - my0) <= 2.5 and 0.0 <= (sx0 - mx1) <= 7.0:
                            sval = sv
                            break
                    val = dval + mval / 60.0 + sval / 3600.0
                    x_mid = (dx1 + mx0) / 2.0
                    near_vt = [
                        vt for vt in vticks
                        if vt[1] <= dy1 + 10 and vt[2] >= dy0 - 10 and abs(vt[0] - x_mid) <= 5.5
                    ]
                    if near_vt:
                        near_vt.sort(key=lambda vt: (-(vt[2] - vt[1] >= 6.5), abs(vt[0] - x_mid)))
                        x_exact = near_vt[0][0]
                    else:
                        x_exact = x_mid
                    hemi = dhemi or mhemi
                    lon_raw.append((x_exact, val, hemi, dy0))

        # Deduplicate lat_pts
        lat_pts_clean = []
        for y, v, _ in sorted(lat_pts):
            if lat_pts_clean and abs(y - lat_pts_clean[-1][0]) < 4 and abs(v - lat_pts_clean[-1][1]) < 1e-5:
                continue
            lat_pts_clean.append((y, v))

        if len(lat_pts_clean) < 2:
            return None
        lat_fit = _fit_line(lat_pts_clean, sign_req=-1)
        if not lat_fit:
            return None
        _, lat_s, lat_b, lat_err, lat_in = lat_fit

        cos_lat = math.cos(math.radians(ad_lat))
        expected_lon_s = abs(lat_s) / cos_lat
        lon_fit = _resolve_lon_signs([(x, v, h) for x, v, h, _ in lon_raw], ad_lon, expected_lon_s)
        if not lon_fit:
            return None
        _, lon_s, lon_b, lon_err, lon_in, aspect = lon_fit

        # Determine exact plan-view neatline [left, top, right, bottom]
        if big_rects:
            x_left = min(r[0] for r in big_rects)
            x_right = max(r[2] for r in big_rects)
        else:
            x_left = 56.7
            x_right = W - 28.0

        lat_ys = [y for y, _ in lat_in]
        lon_ys = [y0 for _, _, _, y0 in lon_raw]
        y_min_tick = min(lat_ys)
        y_max_tick = max(lat_ys + lon_ys) if lon_ys else max(lat_ys)

        wide_h = sorted(set(round(y, 2) for y, x0, x1 in big_h if (x1 - x0) > W * 0.55))
        top_cands = [y for y in wide_h if 75 <= y <= y_min_tick + 4]
        bot_cands = [y for y in wide_h if y >= y_max_tick - 4 and y <= H - 25]
        y_top = max(top_cands) if top_cands else max(85.0, y_min_tick - 20.0)
        y_bot = min(bot_cands) if bot_cands else min(H - 45.0, y_max_tick + 15.0)
        if y_bot - y_top < H * 0.20:
            return None

        lat_N = lat_s * y_top + lat_b
        lat_S = lat_s * y_bot + lat_b
        lon_W = lon_s * x_left + lon_b
        lon_E = lon_s * x_right + lon_b

        lat_span = lat_N - lat_S
        lon_span = lon_E - lon_W
        if lat_span <= 0.002 or lat_span > 15 or lon_span <= 0.002 or lon_span > 20:
            return None
        if not (lat_S - lat_span * 0.65 <= ad_lat <= lat_N + lat_span * 0.65 and
                lon_W - lon_span * 0.65 <= ad_lon <= lon_E + lon_span * 0.65):
            return None

        return {
            'b': [[round(lat_S, 6), round(lon_W, 6)], [round(lat_N, 6), round(lon_E, 6)]],
            'c': [round(x_left / W, 4), round(y_top / H, 4), round(x_right / W, 4), round(y_bot / H, 4)]
        }
    except Exception:
        return None
    finally:
        doc.close()


def _georef_worker(args):
    icao, idx_i, pdf_path, ad_lat, ad_lon = args
    g = extract_sia_georef(pdf_path, ad_lat, ad_lon)
    return icao, idx_i, g


def load_aerodrome_coords():
    coords = {}
    ap_path = os.path.join(DATA_DIR, 'airac_points.json')
    if os.path.exists(ap_path):
        with open(ap_path, encoding='utf-8') as f:
            arr = json.load(f)
        for row in arr:
            if isinstance(row, list) and len(row) >= 5 and isinstance(row[0], str) and len(row[0]) == 4:
                coords[row[0].upper()] = (float(row[3]), float(row[4]))
    return coords


def run_georef_on_ads(ads, workers=8):
    if pymupdf is None:
        print("pymupdf not installed — skipping automatic georeferencing")
        return 0
    ad_coords = load_aerodrome_coords()
    tasks = []
    for icao, charts in ads.items():
        coord = ad_coords.get(icao)
        if not coord:
            continue
        for i, ch in enumerate(charts):
            pdf_path = os.path.join(PLATES_DIR, icao, ch['f'])
            if os.path.exists(pdf_path):
                tasks.append((icao, i, pdf_path, coord[0], coord[1]))

    if not tasks:
        return 0
    print(f"Auto-georeferencing {len(tasks)} SIA PDFs across {workers} CPU cores...")
    ok = 0
    with concurrent.futures.ProcessPoolExecutor(max_workers=workers) as ex:
        for icao, i, g in ex.map(_georef_worker, tasks, chunksize=16):
            if g:
                ads[icao][i]['g'] = g
                ok += 1
            elif 'g' in ads[icao][i]:
                del ads[icao][i]['g']
    print(f"Auto-georeferenced {ok}/{len(tasks)} official SIA charts ({100*ok/max(1,len(tasks)):.1f}%)!")
    return ok

MONTHS_EN = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']

def current_airac_dates(now=None):
    if now is None:
        now = datetime.now(timezone.utc)
    ref = datetime(2025, 1, 23, tzinfo=timezone.utc)
    n = (now - ref).days // 28
    out = []
    for k in (n, n - 1, n + 1):
        start = ref + timedelta(days=k * 28)
        end = start + timedelta(days=27)
        jan1 = datetime(start.year, 1, 1, tzinfo=timezone.utc)
        first_of_yr = start - timedelta(days=((start - jan1).days // 28) * 28)
        seq = ((start - first_of_yr).days // 28) + 1
        cid = f"{str(start.year)[-2:]}{seq:02d}"
        out.append((cid, start, end))
    return out

def fetch_bytes(url, timeout=20):
    req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0 (QuasiForeFlight-SIA-Sync)'})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()

def discover_eaip_base():
    for cid, start, end in current_airac_dates():
        dd = f"{start.day:02d}"
        mmm = MONTHS_EN[start.month - 1]
        yyyy = f"{start.year}"
        iso = start.strftime('%Y-%m-%d')
        base = f"https://www.sia.aviation-civile.gouv.fr/media/dvd/eAIP_{dd}_{mmm}_{yyyy}/FRANCE/AIRAC-{iso}/html/eAIP/"
        try:
            menu_html = fetch_bytes(base + "FR-menu-fr-FR.html", timeout=20).decode('utf-8', errors='ignore')
            if 'FR-AD-2.' in menu_html:
                print(f"Live SIA eAIP: AIRAC {cid} ({iso} -> {end.strftime('%Y-%m-%d')})")
                return cid, iso, end.strftime('%Y-%m-%d'), base, menu_html
        except Exception as e:
            print(f"Probe {cid} failed: {e}")
    raise RuntimeError("Could not locate active SIA France eAIP URL")

def classify_chart(filename):
    """Classify SIA PDF filename into ForeFlight's 5 categories + clean human label."""
    stem = re.sub(r'\.pdf$', '', filename, flags=re.I)
    up = stem.upper()

    # Skip pure machine-coding DATA tables & FASDB tables (already parsed into procedures.js)
    if '_DATA_' in up or up.endswith('_DATA') or '_FASDB' in up or '_CODE' in up:
        return None, None

    # Strip AD_2_LFXX_ prefix
    clean = re.sub(r'^AD_2_[A-Z0-9]{4}_', '', up)
    # Build clean human label
    label = clean.replace('_', ' ').strip()

    if re.search(r'\b(ADC|APDC|GMC|PATC|AOC|VAC|AD)\b', label) or clean.startswith(('ADC', 'APDC', 'GMC', 'PATC', 'AOC', 'VAC')):
        cat = 'airport'
    elif clean.startswith('SID') or ' SID ' in f' {label} ' or clean.startswith('DEP'):
        cat = 'departure'
    elif clean.startswith('STAR') or ' STAR ' in f' {label} ' or clean.startswith('ARR'):
        cat = 'arrival'
    elif clean.startswith('IAC') or re.search(r'\b(IAC|RNP|ILS|LOC|VOR|NDB|VPT|MVL|FNA|INA|RNAV_APP)\b', label):
        cat = 'approach'
    else:
        cat = 'other'

    # Make label super readable like ForeFlight
    label = re.sub(r'^IAC\s+', '', label) if cat == 'approach' else label
    label = re.sub(r'\s+', ' ', label).strip()
    return cat, label

def scan_aerodrome(icao, base_url):
    url = f"{base_url}FR-AD-2.{icao}-fr-FR.html"
    try:
        html = fetch_bytes(url, timeout=20).decode('utf-8', errors='ignore')
    except Exception:
        return icao, '', []

    # Extract aerodrome title
    ad_name = ''
    m_title = re.search(r'<title>([^<]+)</title>', html, re.I)
    if m_title:
        ad_name = re.sub(r'^.*?LF[A-Z]{2}\s*[-–—]?\s*', '', m_title.group(1)).strip()
    if not ad_name:
        m_h = re.search(r'AD\s+2\.' + re.escape(icao) + r'\s*[-–—]\s*([^<\n]+)', html)
        if m_h:
            ad_name = m_h.group(1).strip()

    rel_pdfs = sorted(set(re.findall(r'Cartes/' + re.escape(icao) + r'/[^"\'>\s]+\.pdf', html, re.I)))
    charts = []
    for rel in rel_pdfs:
        fname = rel.split('/')[-1]
        cat, label = classify_chart(fname)
        if not cat:
            continue
        charts.append({
            'id': f"{icao}_{re.sub(r'[^A-Za-z0-9]+', '_', re.sub(r'.pdf$', '', fname, flags=re.I)).strip('_')}",
            'c': cat,              # 'airport' | 'departure' | 'arrival' | 'approach' | 'other'
            'n': label,            # Human-readable ForeFlight label
            'f': fname,            # Filename
            'l': f"data/sia_plates/{icao}/{fname}",  # Local GitHub Pages path (zero XFO/CORS!)
            'u': base_url + rel    # Official SIA fallback URL
        })
    return icao, ad_name, charts

def download_one(item, local_root):
    icao, chart = item
    out_dir = os.path.join(local_root, icao)
    os.makedirs(out_dir, exist_ok=True)
    out_path = os.path.join(out_dir, chart['f'])
    try:
        data = fetch_bytes(chart['u'], timeout=25)
        if data[:4] != b'%PDF':
            return False, 0
        with open(out_path, 'wb') as f:
            f.write(data)
        return True, len(data)
    except Exception:
        return False, 0

def write_index_files(payload):
    os.makedirs(DATA_DIR, exist_ok=True)
    json_path = os.path.join(DATA_DIR, 'sia_plates_index.json')
    js_path = os.path.join(DATA_DIR, 'sia_plates_index.js')
    with open(json_path, 'w', encoding='utf-8') as f:
        json.dump(payload, f, ensure_ascii=False, separators=(',', ':'))
    with open(js_path, 'w', encoding='utf-8') as f:
        f.write('// Auto-generated by scripts/update_sia_plates.py (SIA France eAIP)\nwindow.APP_SIA_PLATES = ')
        json.dump(payload, f, ensure_ascii=False, separators=(',', ':'))
        f.write(';\n')
    print(f"Wrote {json_path} ({os.path.getsize(json_path)/1024:.1f} KB) and {js_path}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--index-only', action='store_true', help='Only build catalog index without downloading PDFs')
    ap.add_argument('--georef-local', action='store_true', help='Auto-georeference already downloaded local PDFs and rewrite index')
    ap.add_argument('--workers', type=int, default=16)
    ap.add_argument('--geo-workers', type=int, default=min(8, os.cpu_count() or 4))
    args = ap.parse_args()

    if args.georef_local:
        json_path = os.path.join(DATA_DIR, 'sia_plates_index.json')
        with open(json_path, encoding='utf-8') as f:
            payload = json.load(f)
        geo_ok = run_georef_on_ads(payload['ads'], workers=args.geo_workers)
        payload['meta']['georeferenced'] = geo_ok
        payload['meta']['georefUpdatedAt'] = datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
        write_index_files(payload)
        return

    cid, valid_from, valid_until, base_url, menu_html = discover_eaip_base()
    icaos = sorted(set(re.findall(r'FR-AD-2\.(LF[A-Z]{2})-fr-FR\.html', menu_html)))
    print(f"Scanning {len(icaos)} French IFR aerodromes for ALL official SIA charts...")

    ads = {}
    names = {}
    cat_counts = {'airport': 0, 'departure': 0, 'arrival': 0, 'approach': 0, 'other': 0}
    all_tasks = []

    with concurrent.futures.ThreadPoolExecutor(max_workers=args.workers) as ex:
        futs = [ex.submit(scan_aerodrome, ic, base_url) for ic in icaos]
        for fut in concurrent.futures.as_completed(futs):
            ic, ad_name, charts = fut.result()
            if charts:
                ads[ic] = charts
                if ad_name:
                    names[ic] = ad_name
                for ch in charts:
                    cat_counts[ch['c']] = cat_counts.get(ch['c'], 0) + 1
                    all_tasks.append((ic, ch))

    total_charts = len(all_tasks)
    print(f"Indexed {len(ads)} aerodromes, {total_charts} official SIA charts: {cat_counts}")

    downloaded = 0
    total_bytes = 0
    geo_ok = 0
    if not args.index_only:
        # Clean stale plates from previous AIRAC cycle before fresh download
        if os.path.exists(PLATES_DIR):
            for root_d, _, files in os.walk(PLATES_DIR):
                for fn in files:
                    if fn.lower().endswith('.pdf'):
                        try:
                            os.remove(os.path.join(root_d, fn))
                        except Exception:
                            pass
        os.makedirs(PLATES_DIR, exist_ok=True)
        print(f"Downloading {total_charts} official SIA PDFs to {PLATES_DIR} ...")
        with concurrent.futures.ThreadPoolExecutor(max_workers=args.workers) as ex:
            futs = {ex.submit(download_one, t, PLATES_DIR): t for t in all_tasks}
            for i, fut in enumerate(concurrent.futures.as_completed(futs), 1):
                ok, sz = fut.result()
                if ok:
                    downloaded += 1
                    total_bytes += sz
                    futs[fut][1]['sz'] = round(sz / 1024, 1)
                if i % 200 == 0 or i == total_charts:
                    print(f"  Progress: {i}/{total_charts} ({downloaded} OK, {total_bytes / (1024*1024):.1f} MB)")

        # Automatically geo-reference all downloaded SIA charts for instant ForeFlight Plate-on-Map!
        geo_ok = run_georef_on_ads(ads, workers=args.geo_workers)

    payload = {
        'meta': {
            'cycle': cid,
            'validFrom': valid_from,
            'validUntil': valid_until,
            'updatedAt': datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'),
            'aerodromes': len(ads),
            'totalCharts': total_charts,
            'downloaded': downloaded,
            'georeferenced': geo_ok,
            'totalMB': round(total_bytes / (1024 * 1024), 1),
            'categories': cat_counts,
            'localHosted': not args.index_only
        },
        'names': {k: names[k] for k in sorted(names)},
        'ads': {k: ads[k] for k in sorted(ads)}
    }

    write_index_files(payload)

if __name__ == '__main__':
    main()
