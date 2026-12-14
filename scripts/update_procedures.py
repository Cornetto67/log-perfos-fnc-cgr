#!/usr/bin/env python3
"""
update_procedures.py — Extracteur gratuit et officiel des procédures IFR France (eAIP SIA)
Extrait automatiquement pour tous les terrains IFR français (AD 2) :
  - SID RNAV (départs IFR)
  - STAR RNAV (arrivées IFR)
  - Percées RNP (IAF -> IF -> FAF -> RWY/MAPt + remise de gaz)
  - Coordonnées exactes des waypoints terminaux (AD 2 DATA) + seuils de piste (AD 2.12)

Génère (100 % hors-ligne pour iPad mini) :
  - data/procedures.json  (chargé lors de Sync AIRAC)
  - data/procedures.js    (embarqué hors-ligne dans l'application + Service Worker)
"""

import concurrent.futures
import json
import math
import os
import re
import urllib.request
from datetime import datetime, timedelta, timezone

import pymupdf

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(ROOT, 'data')

MONTHS_EN = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']
VALID_PATHS = {'IF', 'TF', 'DF', 'CF', 'RF', 'CA', 'FA', 'VA', 'VI', 'VM', 'FM', 'CI', 'CR', 'VR', 'VD', 'CD', 'FC', 'FD', 'HA', 'HF', 'HM', 'PI'}

def current_airac_dates(now=None):
    if now is None:
        now = datetime.now(timezone.utc)
    ref = datetime(2025, 1, 23, tzinfo=timezone.utc)
    n = (now - ref).days // 28
    # Try current cycle, previous cycle, and next cycle in case SIA just switched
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
    req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0 (LogPerfos-eAIP-Extractor)'})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()

def discover_eaip_base():
    """Find the active SIA France eAIP base URL for the current AIRAC cycle."""
    for cid, start, end in current_airac_dates():
        dd = f"{start.day:02d}"
        mmm = MONTHS_EN[start.month - 1]
        yyyy = f"{start.year}"
        iso = start.strftime('%Y-%m-%d')
        base = f"https://www.sia.aviation-civile.gouv.fr/media/dvd/eAIP_{dd}_{mmm}_{yyyy}/FRANCE/AIRAC-{iso}/html/eAIP/"
        menu_url = base + "FR-menu-fr-FR.html"
        try:
            menu_html = fetch_bytes(menu_url, timeout=20).decode('utf-8', errors='ignore')
            if 'FR-AD-2.' in menu_html:
                print(f"Found live SIA eAIP: AIRAC {cid} ({iso}) -> {base}")
                return cid, iso, end.strftime('%Y-%m-%d'), base, menu_html
        except Exception as e:
            print(f"Probe {cid} ({iso}) failed: {e}")
    raise RuntimeError("Could not locate active SIA France eAIP URL")

def parse_dms(text, hemi='NSEW'):
    """Parse DMS strings like 43°59'52.7'' N or 004°52'38.4\" E or 435952.7N, filtered by hemisphere."""
    if not text:
        return None
    s = str(text).strip().upper().replace(',', '.').replace('′', "'").replace('″', '"').replace("''", '"')
    hc = f'[{hemi}]'
    m = re.search(r'(\d{2,3})\s*[°º]\s*(\d{2})\s*[\']\s*(\d{2}(?:\.\d+)?)\s*"?\s*(' + hc + r')', s)
    if m:
        val = int(m.group(1)) + int(m.group(2)) / 60.0 + float(m.group(3)) / 3600.0
        if m.group(4) in ('S', 'W'):
            val = -val
        return round(val, 5)
    m = re.search(r'(' + hc + r')\s*(\d{2,3})\s*[°º]\s*(\d{2})\s*[\']\s*(\d{2}(?:\.\d+)?)', s)
    if m:
        val = int(m.group(2)) + int(m.group(3)) / 60.0 + float(m.group(4)) / 3600.0
        if m.group(1) in ('S', 'W'):
            val = -val
        return round(val, 5)
    m = re.search(r'\b(\d{2,3})(\d{2})(\d{2}(?:\.\d+)?)(' + hc + r')\b', s)
    if m:
        val = int(m.group(1)) + int(m.group(2)) / 60.0 + float(m.group(3)) / 3600.0
        if m.group(4) in ('S', 'W'):
            val = -val
        return round(val, 5)
    return None

def haversine_nm(lat1, lon1, lat2, lon2):
    r = 3440.065
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return round(2 * r * math.asin(min(1.0, math.sqrt(a))), 1)

def clean_cell(c):
    if c is None:
        return ''
    return re.sub(r'\s+', ' ', str(c)).strip()

def normalize_table(rows):
    """Detect whether header is in a row or in a column (landscape 90deg SIA tables), and return row-oriented rows."""
    if not rows or len(rows) < 2:
        return []
    # Check if 'Waypoint' or 'Path Terminator' is in a row
    for ri in range(min(5, len(rows))):
        joined = ' '.join(clean_cell(c).lower() for c in rows[ri])
        if ('waypoint' in joined or 'ident' in joined) and ('path' in joined or 'terminator' in joined or 'distance' in joined):
            return rows

    # Check if it's column-oriented (rotated SIA RNP table)
    for ci in range(min(4, len(rows[0]))):
        col_txt = ' '.join(clean_cell(r[ci]).lower() for r in rows if ci < len(r))
        if ('waypoint' in col_txt or 'path' in col_txt) and 'distance' in col_txt:
            # Transpose: each column >= ci becomes a row, reversed vertically so header keys map cleanly
            ncols = len(rows[0])
            transposed = []
            for c_idx in range(ci, ncols):
                t_row = [clean_cell(rows[r_idx][c_idx]) if c_idx < len(rows[r_idx]) else '' for r_idx in range(len(rows) - 1, -1, -1)]
                transposed.append(t_row)
            return transposed
    return rows

def find_col_indices(header_row):
    idx = {}
    for i, raw in enumerate(header_row):
        h = clean_cell(raw).lower()
        if not h:
            continue
        if ('procedure' in h or 'leg seq' in h or 'sequence' in h) and 'proc' not in idx:
            idx['proc'] = i
        elif 'path' in h or 'terminator' in h:
            idx['path'] = i
        elif 'waypoint' in h or ('ident' in h and 'proc' not in h):
            idx['wp'] = i
        elif 'fly' in h:
            idx['fly'] = i
        elif 'mag' in h and 'dir' in h:
            idx['mag'] = i
        elif 'true' in h and 'dir' in h:
            idx['true'] = i
        elif 'dist' in h:
            idx['dist'] = i
        elif 'turn' in h:
            idx['turn'] = i
        elif ('mnm' in h or 'min' in h) and 'alt' in h:
            idx['alt_min'] = i
        elif 'max' in h and 'alt' in h:
            idx['alt_max'] = i
        elif 'ias' in h or 'speed' in h:
            idx['ias'] = i
        elif 'vert' in h or 'angle' in h or 'tch' in h:
            idx['vert'] = i
    return idx

def parse_float(s):
    if not s:
        return None
    m = re.search(r'-?\d+(?:[.,]\d+)?', s)
    if not m:
        return None
    try:
        return float(m.group(0).replace(',', '.'))
    except ValueError:
        return None

def parse_data_coords_pdf(pdf_bytes):
    """Extract local terminal waypoint coordinates from AD_2_LFxx_DATA_01/02.pdf."""
    coords = {}
    try:
        doc = pymupdf.open(stream=pdf_bytes, filetype='pdf')
    except Exception:
        return coords
    for page in doc:
        # 1. Table-based extraction
        try:
            tabs = page.find_tables()
            for tab in tabs.tables:
                for row in tab.extract():
                    cells = [clean_cell(c) for c in row]
                    if not cells or not cells[0]:
                        continue
                    code = cells[0].upper().split()[0]
                    if not re.match(r'^[A-Z0-9]{2,6}$', code):
                        continue
                    lat = lon = None
                    for c in cells[1:]:
                        if lat is None:
                            lat = parse_dms(c, 'NS')
                        if lon is None:
                            lon = parse_dms(c, 'EW')
                    if lat is not None and lon is not None:
                        coords[code] = (lat, lon)
        except Exception:
            pass
        # 2. Fallback regex on raw text
        txt = page.get_text('text')
        for m in re.finditer(
            r'\b([A-Z0-9]{3,6})\b[^\n]{0,12}(\d{2}[°º]\d{2}\'\d{2}(?:\.\d+)?(?:\'\'|")?\s*[NS])[^\n]{0,12}(\d{2,3}[°º]\d{2}\'\d{2}(?:\.\d+)?(?:\'\'|")?\s*[EW])',
            txt
        ):
            code = m.group(1).upper()
            lat = parse_dms(m.group(2), 'NS')
            lon = parse_dms(m.group(3), 'EW')
            if lat is not None and lon is not None and code not in coords:
                coords[code] = (lat, lon)
    return coords

def parse_runway_thresholds_html(html):
    """Extract runway threshold coordinates (e.g. RW17, RW30R) from AD 2.12 in the eAIP HTML."""
    rwy_coords = {}
    # Look for patterns near AD 2.12: runway designator like 17, 35, 12L, 30R followed within 350 chars by lat/lon
    for m in re.finditer(r'>(\d{2}[LRC]?)\s*<', html):
        desig = m.group(1)
        snippet = html[m.end():m.end() + 450]
        # Strip tags
        plain = re.sub(r'<[^>]+>', ' ', snippet)
        lat_m = re.search(r'(\d{2}\s*[°º]\s*\d{2}\s*\'\s*\d{2}(?:[.,]\d+)?\s*(?:\'\'|")?\s*[NS]|\d{6}(?:\.\d+)?[NS])', plain)
        lon_m = re.search(r'(\d{3}\s*[°º]\s*\d{2}\s*\'\s*\d{2}(?:[.,]\d+)?\s*(?:\'\'|")?\s*[EW]|\d{7}(?:\.\d+)?[EW])', plain)
        if lat_m and lon_m:
            lat = parse_dms(lat_m.group(1), 'NS')
            lon = parse_dms(lon_m.group(1), 'EW')
            if lat is not None and lon is not None and f'RW{desig}' not in rwy_coords:
                rwy_coords[f'RW{desig}'] = (lat, lon)
    return rwy_coords

def parse_code_pdf(pdf_bytes, kind, rwy_hint, pdf_url):
    """Parse an official SIA SID / STAR / RNP coding table PDF into structured procedure list."""
    procs = []
    try:
        doc = pymupdf.open(stream=pdf_bytes, filetype='pdf')
    except Exception:
        return procs

    for page in doc:
        page_txt = page.get_text('text')
        try:
            tabs = page.find_tables()
        except Exception:
            continue
        for tab in tabs.tables:
            raw_rows = tab.extract()
            rows = normalize_table(raw_rows)
            if not rows:
                continue

            # Locate header row
            hdr_i = -1
            cols = {}
            for ri, r in enumerate(rows[:6]):
                c_map = find_col_indices(r)
                if 'wp' in c_map and ('path' in c_map or 'dist' in c_map):
                    hdr_i = ri
                    cols = c_map
                    break
            if hdr_i == -1:
                continue

            # For Approach tables (RNP / ILS / LOC / VOR / NDB): usually 1 approach (possibly with multiple IAFs + APCH + Missed)
            if kind in ('RNP', 'ILS', 'VOR', 'NDB'):
                # Extract title like RNP Z RWY 17, ILS Z LOC Z RWY 31R, VOR RWY 30R
                title_m = re.search(r'((?:RNP|ILS|LOC|VOR|NDB)(?:\s+[A-Z](?:\s*/\s*LOC\s+[A-Z])?)?\s*RWY\s*\d{2}[LRC]?)', page_txt, re.I)
                base_name = re.sub(r'\s+', ' ', title_m.group(1).upper()) if title_m else (f'{kind} {rwy_hint}'.strip())

                # Collect legs grouped by IF (each IF starts a new branch/initial or final segment)
                # Note: SIA RNP tables list: [HLDG rows with path='-'], then IF (IAF) -> TF... -> IF (IF) -> TF (FAF) -> TF (RWxx) -> TF/DF (Missed)
                raw_legs = []
                for r in rows[hdr_i + 1:]:
                    path = clean_cell(r[cols['path']]).upper() if 'path' in cols and cols['path'] < len(r) else ''
                    wp_raw = clean_cell(r[cols['wp']]).upper() if 'wp' in cols and cols['wp'] < len(r) else ''
                    wp = wp_raw.split()[0] if wp_raw else ''
                    if path not in VALID_PATHS or not wp or wp == '-':
                        continue
                    mag = parse_float(clean_cell(r[cols['mag']])) if 'mag' in cols and cols['mag'] < len(r) else None
                    dist = parse_float(clean_cell(r[cols['dist']])) if 'dist' in cols and cols['dist'] < len(r) else None
                    alt_min = clean_cell(r[cols['alt_min']]) if 'alt_min' in cols and cols['alt_min'] < len(r) else ''
                    alt_max = clean_cell(r[cols['alt_max']]) if 'alt_max' in cols and cols['alt_max'] < len(r) else ''
                    vert = clean_cell(r[cols['vert']]) if 'vert' in cols and cols['vert'] < len(r) else ''
                    if alt_min in ('-', '‐', '–', '—'): alt_min = ''
                    if alt_max in ('-', '‐', '–', '—'): alt_max = ''
                    if vert in ('-', '‐', '–', '—'): vert = ''
                    raw_legs.append({
                        'path': path, 'wp': wp,
                        'mag': int(round(mag)) if mag is not None else None,
                        'dist': round(dist, 1) if dist is not None else None,
                        'altMin': alt_min, 'altMax': alt_max, 'vert': vert
                    })

                if not raw_legs:
                    continue

                # Split into segments starting at each 'IF'
                segs = []
                cur = []
                for lg in raw_legs:
                    if lg['path'] == 'IF' and cur:
                        segs.append(cur)
                        cur = [lg]
                    else:
                        cur.append(lg)
                if cur:
                    segs.append(cur)

                # Identify the final+missed segment (the one containing RWxx or vertical angle -3.0)
                final_idx = -1
                for si, s in enumerate(segs):
                    if any(l['wp'].startswith('RW') or l['vert'] for l in s):
                        final_idx = si
                        break
                if final_idx == -1:
                    final_idx = len(segs) - 1

                final_seg = segs[final_idx]
                # Split final_seg into approach (up to RWxx / MAPt) and missed approach (after RWxx)
                rwy_pos = -1
                for li, l in enumerate(final_seg):
                    if l['wp'].startswith('RW') or l['vert']:
                        rwy_pos = li
                apch_tail = final_seg[:rwy_pos + 1] if rwy_pos != -1 else final_seg
                missed = final_seg[rwy_pos + 1:] if rwy_pos != -1 else []

                # Initial transitions are segments before final_idx that feed into final_seg[0]['wp']
                if_wp = apch_tail[0]['wp'] if apch_tail else ''
                transitions = [s for si, s in enumerate(segs) if si != final_idx and len(s) >= 2]

                if transitions:
                    for tr in transitions:
                        iaf_name = tr[0]['wp']
                        # Merge transition + apch_tail without duplicating the IF waypoint
                        if tr[-1]['wp'] == if_wp:
                            merged_legs = tr + apch_tail[1:]
                        else:
                            merged_legs = tr + apch_tail
                        procs.append({
                            'name': f"{base_name} (via {iaf_name})",
                            'type': kind,
                            'rwy': rwy_hint,
                            'legs': merged_legs,
                            'missed': missed,
                            'pdf': pdf_url
                        })
                else:
                    procs.append({
                        'name': base_name,
                        'type': kind,
                        'rwy': rwy_hint,
                        'legs': apch_tail,
                        'missed': missed,
                        'pdf': pdf_url
                    })
            else:
                # SID or STAR table (multiple named procedures per page)
                # Note: SIA sometimes puts procedure names on the left or as header rows; track blocks
                current_name = None
                current_legs = []
                in_hldg = False
                seq_counter = 1

                def flush_proc():
                    nonlocal current_name, current_legs, seq_counter
                    if current_legs:
                        nm = current_name or f"{kind} {rwy_hint} #{seq_counter}".strip()
                        seq_counter += 1
                        # Make name informative if unnamed or just a runway label: use exit/entry waypoint
                        if (nm.startswith(kind + ' ') and '#' in nm) or re.match(r'^RWY\s*\d{2}[LRC]?$', nm, re.I):
                            anchor = current_legs[-1]['wp'] if kind == 'SID' else current_legs[0]['wp']
                            rwy_lbl = nm if re.match(r'^RWY', nm, re.I) else rwy_hint
                            nm = f"{kind} {anchor} ({rwy_lbl})" if rwy_lbl else f"{kind} {anchor}"
                        procs.append({
                            'name': nm,
                            'type': kind,
                            'rwy': rwy_hint,
                            'legs': current_legs,
                            'missed': [],
                            'pdf': pdf_url
                        })
                    current_legs = []

                for r in rows[hdr_i + 1:]:
                    p_cell = clean_cell(r[cols['proc']]) if 'proc' in cols and cols['proc'] < len(r) else ''
                    path = clean_cell(r[cols['path']]).upper() if 'path' in cols and cols['path'] < len(r) else ''
                    wp_raw = clean_cell(r[cols['wp']]).upper() if 'wp' in cols and cols['wp'] < len(r) else ''
                    wp = wp_raw.split()[0] if wp_raw else ''

                    if p_cell.upper() == 'HLDG':
                        flush_proc()
                        in_hldg = True
                        current_name = None
                        continue

                    # New named procedure row (e.g., "NG 8S", "LACAZ 8M", "NG 7V")
                    if p_cell and p_cell not in ('-', '—', 'RMK') and not p_cell.upper().startswith('GNSS') and path not in VALID_PATHS:
                        # Skip holding fix entries inside HLDG block
                        if in_hldg and wp and wp == p_cell.upper():
                            continue
                        flush_proc()
                        in_hldg = False
                        current_name = p_cell
                        continue

                    if path not in VALID_PATHS or not wp or wp == '-':
                        # Blank separator row can separate unnamed procedures
                        if not path and not wp and current_legs:
                            flush_proc()
                            current_name = None
                        continue

                    # If path is CF (for SID) or IF (for STAR) and we already have legs, start a new procedure!
                    if current_legs and ((kind == 'SID' and path in ('CF', 'CA', 'FA', 'VA', 'DF') and p_cell not in ('', '-')) or
                                         (kind == 'SID' and path == 'CF' and len(current_legs) >= 2 and current_legs[-1]['path'] == 'TF') or
                                         (kind == 'STAR' and path == 'IF')):
                        flush_proc()
                        current_name = p_cell if (p_cell and p_cell != '-') else None

                    in_hldg = False
                    if p_cell and p_cell not in ('-', '—') and not current_name:
                        current_name = p_cell

                    mag = parse_float(clean_cell(r[cols['mag']])) if 'mag' in cols and cols['mag'] < len(r) else None
                    dist = parse_float(clean_cell(r[cols['dist']])) if 'dist' in cols and cols['dist'] < len(r) else None
                    alt_min = clean_cell(r[cols['alt_min']]) if 'alt_min' in cols and cols['alt_min'] < len(r) else ''
                    alt_max = clean_cell(r[cols['alt_max']]) if 'alt_max' in cols and cols['alt_max'] < len(r) else ''
                    if alt_min in ('-', '‐', '–', '—'): alt_min = ''
                    if alt_max in ('-', '‐', '–', '—'): alt_max = ''

                    current_legs.append({
                        'path': path, 'wp': wp,
                        'mag': int(round(mag)) if mag is not None else None,
                        'dist': round(dist, 1) if dist is not None else None,
                        'altMin': alt_min, 'altMax': alt_max, 'vert': ''
                    })

                flush_proc()
    return procs

def process_aerodrome(icao, base_url, global_pts):
    ad_url = f"{base_url}FR-AD-2.{icao}-fr-FR.html"
    try:
        html = fetch_bytes(ad_url, timeout=18).decode('utf-8', errors='ignore')
    except Exception:
        return icao, [], {}

    # Find relevant PDF links
    all_pdfs = sorted(set(re.findall(r'Cartes/' + icao + r'/[^"\'\s]+\.pdf', html, re.I)))
    data_pdfs = [p for p in all_pdfs if re.search(r'_DATA_\d+\.pdf$', p, re.I)]
    sid_pdfs = [p for p in all_pdfs if re.search(r'_DATA_SID_.*_CODE.*\.pdf$', p, re.I)]
    star_pdfs = [p for p in all_pdfs if re.search(r'_DATA_STAR_.*_CODE.*\.pdf$', p, re.I)]
    rnp_pdfs = [p for p in all_pdfs if re.search(r'_DATA_.*RNP.*_CODE.*\.pdf$', p, re.I)]
    ils_pdfs = [p for p in all_pdfs if re.search(r'_DATA_.*(?:ILS|LOC).*_CODE.*\.pdf$', p, re.I) and p not in rnp_pdfs]
    vor_pdfs = [p for p in all_pdfs if re.search(r'_DATA_.*VOR.*_CODE.*\.pdf$', p, re.I) and p not in rnp_pdfs and p not in ils_pdfs]
    ndb_pdfs = [p for p in all_pdfs if re.search(r'_DATA_.*NDB.*_CODE.*\.pdf$', p, re.I) and p not in rnp_pdfs and p not in ils_pdfs and p not in vor_pdfs]

    if not (sid_pdfs or star_pdfs or rnp_pdfs or ils_pdfs or vor_pdfs or ndb_pdfs):
        return icao, [], {}

    # 1. Gather local coordinates (runway thresholds + DATA_01/02 terminal fixes)
    local_coords = parse_runway_thresholds_html(html)
    for rel in data_pdfs:
        try:
            c = parse_data_coords_pdf(fetch_bytes(base_url + rel, timeout=15))
            local_coords.update(c)
        except Exception:
            pass

    ad_coord = global_pts.get(icao)

    def resolve_wp(code):
        cand = None
        if code in local_coords:
            cand = local_coords[code]
        elif code in global_pts:
            cand = global_pts[code]
        elif code.startswith('RW') and ad_coord:
            cand = ad_coord
        if cand and ad_coord and haversine_nm(ad_coord[0], ad_coord[1], cand[0], cand[1]) > 220:
            return None
        return cand

    # Helper to find matching visual chart PDF for 1-tap open when online
    def find_chart_pdf(kind, rwy):
        for p in all_pdfs:
            if '_CODE' in p.upper() or '_FASDB' in p.upper() or '_DATA_' in p.upper():
                continue
            pu = p.upper()
            if kind in ('RNP', 'ILS', 'VOR', 'NDB') and 'IAC' in pu and kind in pu and (not rwy or rwy in pu):
                return base_url + p
            if kind == 'SID' and 'SID' in pu and (not rwy or rwy in pu):
                return base_url + p
            if kind == 'STAR' and 'STAR' in pu:
                return base_url + p
        return None

    # 2. Parse all procedure CODE PDFs
    raw_procs = []
    for kind, plist in (('SID', sid_pdfs), ('STAR', star_pdfs), ('RNP', rnp_pdfs), ('ILS', ils_pdfs), ('VOR', vor_pdfs), ('NDB', ndb_pdfs)):
        for rel in plist:
            rwy_m = re.search(r'RWY_?(\d{2}[LRC]?|ALL)', rel, re.I)
            rwy_hint = ('RWY ' + rwy_m.group(1).upper()) if rwy_m else ''
            chart_url = find_chart_pdf(kind, rwy_m.group(1).upper() if rwy_m and rwy_m.group(1).upper() != 'ALL' else '') or (base_url + rel)
            try:
                parsed = parse_code_pdf(fetch_bytes(base_url + rel, timeout=15), kind, rwy_hint, chart_url)
                raw_procs.extend(parsed)
            except Exception:
                pass

    # 3. Resolve coordinates, compute missing leg distances, deduplicate
    final_procs = []
    seen_keys = set()
    used_local_pts = {}

    for pr in raw_procs:
        legs_out = []
        prev_ll = ad_coord if pr['type'] == 'SID' else None
        total_dist = 0.0
        resolved_count = 0

        for lg in pr['legs']:
            ll = resolve_wp(lg['wp'])
            if ll:
                resolved_count += 1
                if lg['wp'] in local_coords:
                    pt_key = f"{icao}:{lg['wp']}" if lg['wp'].startswith('RW') else lg['wp']
                    used_local_pts[pt_key] = [round(ll[0], 5), round(ll[1], 5)]
            d = lg['dist']
            if d is None and prev_ll and ll:
                d = haversine_nm(prev_ll[0], prev_ll[1], ll[0], ll[1])
            if d is not None:
                total_dist += d
            if ll:
                prev_ll = ll
            legs_out.append([
                lg['wp'],
                lg['path'],
                lg['mag'],
                d,
                lg['altMin'],
                lg['altMax'],
                lg['vert']
            ])

        missed_out = []
        for lg in pr.get('missed', []):
            ll = resolve_wp(lg['wp'])
            if ll and lg['wp'] in local_coords:
                pt_key = f"{icao}:{lg['wp']}" if lg['wp'].startswith('RW') else lg['wp']
                used_local_pts[pt_key] = [round(ll[0], 5), round(ll[1], 5)]
            missed_out.append([lg['wp'], lg['path'], lg['mag'], lg['dist'], lg['altMin'], lg['altMax'], lg['vert']])

        # Keep only procedures with at least 2 resolved waypoints
        if resolved_count < 2 or not legs_out:
            continue

        # Deduplicate by (type, rwy, leg waypoint sequence)
        dedup_key = (pr['type'], pr['rwy'], tuple(l[0] for l in legs_out))
        if dedup_key in seen_keys:
            continue
        seen_keys.add(dedup_key)

        final_procs.append({
            'id': f"{icao}_{pr['type']}_{len(final_procs) + 1}",
            'n': pr['name'],
            't': pr['type'],
            'r': pr['rwy'],
            'd': round(total_dist, 1),
            'l': legs_out,
            'm': missed_out,
            'u': pr['pdf']
        })

    return icao, final_procs, used_local_pts

def main():
    # Load existing global points (lat/lon lookup)
    pts_path = os.path.join(DATA_DIR, 'airac_points.json')
    pts_arr = json.load(open(pts_path, encoding='utf-8'))
    global_pts = {}
    for p in pts_arr:
        if p and p[0] and isinstance(p[3], (int, float)) and isinstance(p[4], (int, float)):
            global_pts[str(p[0]).upper()] = (p[3], p[4])
    print(f"Loaded {len(global_pts)} reference points for waypoint resolution")

    cid, v_from, v_until, base_url, menu_html = discover_eaip_base()
    icaos = sorted(set(re.findall(r'FR-AD-2\.(LF[A-Z]{2})-fr-FR\.html', menu_html)))
    print(f"Scanning {len(icaos)} French IFR aerodromes concurrently...")

    procs_by_ad = {}
    extra_pts = {}
    total_procs = 0
    counts = {'SID': 0, 'STAR': 0, 'RNP': 0, 'ILS': 0, 'VOR': 0, 'NDB': 0}

    with concurrent.futures.ThreadPoolExecutor(max_workers=10) as ex:
        futs = {ex.submit(process_aerodrome, icao, base_url, global_pts): icao for icao in icaos}
        for fut in concurrent.futures.as_completed(futs):
            icao, plist, lpts = fut.result()
            if plist:
                # Sort: SID, STAR, ILS, RNP, VOR, NDB
                order = {'SID': 0, 'STAR': 1, 'ILS': 2, 'RNP': 3, 'VOR': 4, 'NDB': 5}
                plist.sort(key=lambda x: (order.get(x['t'], 9), x['r'], x['n']))
                procs_by_ad[icao] = plist
                for pk, pval in lpts.items():
                    if ':' in pk:
                        extra_pts[pk] = pval
                    elif pk in extra_pts and haversine_nm(extra_pts[pk][0], extra_pts[pk][1], pval[0], pval[1]) > 1.0:
                        extra_pts[f"{icao}:{pk}"] = pval
                    else:
                        extra_pts[pk] = pval
                total_procs += len(plist)
                for p in plist:
                    counts[p['t']] = counts.get(p['t'], 0) + 1

    payload = {
        'meta': {
            'cycle': cid,
            'validFrom': v_from,
            'validUntil': v_until,
            'updatedAt': datetime.now(timezone.utc).strftime('%Y-%m-%d'),
            'aerodromes': len(procs_by_ad),
            'total': total_procs,
            'counts': counts,
            'source': f'eAIP France SIA (AIRAC {cid})'
        },
        'pts': dict(sorted(extra_pts.items())),
        'ads': dict(sorted(procs_by_ad.items()))
    }

    os.makedirs(DATA_DIR, exist_ok=True)
    json_path = os.path.join(DATA_DIR, 'procedures.json')
    js_path = os.path.join(DATA_DIR, 'procedures.js')

    with open(json_path, 'w', encoding='utf-8') as f:
        json.dump(payload, f, ensure_ascii=False, separators=(',', ':'))
    with open(js_path, 'w', encoding='utf-8') as f:
        f.write('window.APP_PROCEDURES = ')
        json.dump(payload, f, ensure_ascii=False, separators=(',', ':'))
        f.write(';\n')

    sz_kb = os.path.getsize(json_path) / 1024.0
    print(f"DONE! {total_procs} procedures across {len(procs_by_ad)} French IFR aerodromes ({counts}) + {len(extra_pts)} terminal fixes ({sz_kb:.1f} KB)")

if __name__ == '__main__':
    main()
