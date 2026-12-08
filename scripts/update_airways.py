#!/usr/bin/env python3
"""
update_airways.py — Extracteur gratuit et officiel des Routes ATS / Airways IFR France (eAIP SIA ENR 3.2)
Extrait automatiquement le graphe complet des airways françaises (basses & hautes) :
  - Désignateur de route (A3, G39, L176, T14, Y26, UY30...)
  - Séquence de waypoints & balises avec coordonnées exactes
  - Longueur officielle (Nm), niveau plancher (MEA en ft/FL) et plafond (FL)
  - Sens de circulation (bi-directionnel / aller seul / retour seul)

Génère (100 % hors-ligne pour le Générateur de Route IFR/VFR) :
  - data/airways.json
  - data/airways.js
"""

import json
import math
import os
import re
import urllib.request
from datetime import datetime, timedelta, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(ROOT, 'data')
MONTHS_EN = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']

def discover_enr32():
    now = datetime.now(timezone.utc)
    ref = datetime(2025, 1, 23, tzinfo=timezone.utc)
    n = (now - ref).days // 28
    for k in (n, n - 1, n + 1):
        start = ref + timedelta(days=k * 28)
        dd = f"{start.day:02d}"
        mmm = MONTHS_EN[start.month - 1]
        yyyy = f"{start.year}"
        iso = start.strftime('%Y-%m-%d')
        jan1 = datetime(start.year, 1, 1, tzinfo=timezone.utc)
        first_of_yr = start - timedelta(days=((start - jan1).days // 28) * 28)
        seq = ((start - first_of_yr).days // 28) + 1
        cid = f"{str(start.year)[-2:]}{seq:02d}"
        url = f"https://www.sia.aviation-civile.gouv.fr/media/dvd/eAIP_{dd}_{mmm}_{yyyy}/FRANCE/AIRAC-{iso}/html/eAIP/FR-ENR-3.2-fr-FR.html"
        try:
            req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0 (LogPerfos-Airways)'})
            html = urllib.request.urlopen(req, timeout=25).read().decode('utf-8', errors='ignore')
            if 'RTE.TXT_DESIG' in html:
                print(f"Fetched SIA ENR 3.2 AIRAC {cid} ({len(html)/1024:.0f} KB)")
                return cid, iso, html
        except Exception as e:
            print(f"Probe {cid} failed: {e}")
    raise RuntimeError("Could not fetch SIA ENR 3.2 HTML")

def parse_dms(text, hemi='NSEW'):
    if not text:
        return None
    s = str(text).strip().upper().replace(',', '.')
    m = re.search(r'(\d{2,3})\s*[°º]\s*(\d{2})\s*[\']\s*(\d{2}(?:\.\d+)?)\s*"?\s*([' + hemi + r'])', s)
    if not m:
        return None
    v = int(m.group(1)) + int(m.group(2)) / 60.0 + float(m.group(3)) / 3600.0
    if m.group(4) in ('S', 'W'):
        v = -v
    return round(v, 5)

def fl_to_ft(uom, val):
    if not val:
        return None
    try:
        num = int(round(float(val)))
    except ValueError:
        return None
    u = (uom or '').upper()
    if u == 'FL':
        return num * 100
    return num

def haversine_nm(lat1, lon1, lat2, lon2):
    r = 3440.065
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return round(2 * r * math.asin(min(1.0, math.sqrt(a))), 1)

def parse_enr32_html(html, global_pts):
    """
    Parse every Table-row-type-1 (airway designator),
    Table-row-type-2 (waypoint + coords), and Table-row-type-3 (segment length, FL lower/upper, dir)
    in document order!
    """
    # Split by top-level Table-row-type-1/2/3 boundaries (nested UpperAndLower tables contain inner </tr>!)
    row_re = re.compile(r'<tr\s+class="(Table-row-type-[123])[^"]*"[^>]*>', re.S)
    span_re = re.compile(r'id="gaixm--[^"]*--([A-Z0-9_.]+)"[^>]*>([^<]*)<', re.S)

    routes = {}     # airway -> list of edges [u, v, distNm, lowFt, highFt, dir]
    extra_pts = {}  # waypoint -> [lat, lon] if not in global_pts

    cur_airway = None
    prev_wp = None
    pending_seg = None  # segment between prev_wp and next_wp

    matches = list(row_re.finditer(html))
    for idx_m, m in enumerate(matches):
        rtype = m.group(1)
        end_pos = matches[idx_m + 1].start() if idx_m + 1 < len(matches) else len(html)
        body = html[m.end():end_pos]
        fields = {}
        for sm in span_re.finditer(body):
            key = sm.group(1)
            val = re.sub(r'\s+', ' ', sm.group(2)).strip()
            if val:
                fields[key] = val

        if rtype == 'Table-row-type-1':
            desig = fields.get('RTE.TXT_DESIG')
            if desig:
                cur_airway = desig.strip().upper()
                prev_wp = None
                pending_seg = None
        elif rtype == 'Table-row-type-2' and cur_airway:
            wp = (
                fields.get('DESIGNATED_POINT.CODE_IDENT')
                or fields.get('VOR.CODE_ID')
                or fields.get('NDB.CODE_ID')
                or fields.get('DME.CODE_ID')
                or fields.get('TACAN.CODE_ID')
            )
            if not wp:
                continue
            wp = wp.strip().upper()
            lat = parse_dms(
                fields.get('DESIGNATED_POINT.GEO_LAT') or fields.get('VOR.GEO_LAT')
                or fields.get('NDB.GEO_LAT') or fields.get('DME.GEO_LAT') or fields.get('TACAN.GEO_LAT'),
                'NS'
            )
            lon = parse_dms(
                fields.get('DESIGNATED_POINT.GEO_LONG') or fields.get('VOR.GEO_LONG')
                or fields.get('NDB.GEO_LONG') or fields.get('DME.GEO_LONG') or fields.get('TACAN.GEO_LONG'),
                'EW'
            )
            if lat is not None and lon is not None:
                if wp not in global_pts:
                    extra_pts[wp] = [lat, lon]
                wp_ll = (lat, lon)
            else:
                wp_ll = global_pts.get(wp)

            if prev_wp and pending_seg is not None and prev_wp != wp:
                dist = pending_seg['dist']
                if dist is None:
                    p1 = global_pts.get(prev_wp) or (tuple(extra_pts[prev_wp]) if prev_wp in extra_pts else None)
                    if p1 and wp_ll:
                        dist = haversine_nm(p1[0], p1[1], wp_ll[0], wp_ll[1])
                if dist is not None and 0.5 <= dist <= 250:
                    routes.setdefault(cur_airway, []).append([
                        prev_wp,
                        wp,
                        round(dist, 1),
                        pending_seg['lowFt'],
                        pending_seg['highFt'],
                        pending_seg['dir']
                    ])
            prev_wp = wp
            pending_seg = None
        elif rtype == 'Table-row-type-3' and cur_airway and prev_wp:
            dist_s = fields.get('RTE_SEG.VAL_LEN')
            dist = None
            if dist_s:
                try:
                    dist = float(dist_s.replace(',', '.'))
                except ValueError:
                    dist = None
            low_ft = fl_to_ft(fields.get('RTE_SEG.UOM_DIST_VER_LOWER'), fields.get('RTE_SEG.VAL_DIST_VER_LOWER'))
            high_ft = fl_to_ft(fields.get('RTE_SEG.UOM_DIST_VER_UPPER'), fields.get('RTE_SEG.VAL_DIST_VER_UPPER'))

            # Directionality: check downward/upward arrows or Odd/Even clues
            has_down = '⇓' in body or '↓' in body
            has_up = '⇑' in body or '↑' in body
            if has_down and not has_up:
                direction = 1   # forward only (prev -> next)
            elif has_up and not has_down:
                direction = -1  # backward only (next -> prev)
            else:
                direction = 0   # bidirectional

            pending_seg = {
                'dist': dist,
                'lowFt': low_ft if low_ft is not None else 0,
                'highFt': high_ft if high_ft is not None else 66000,
                'dir': direction
            }

    return routes, extra_pts

def main():
    pts_arr = json.load(open(os.path.join(DATA_DIR, 'airac_points.json'), encoding='utf-8'))
    global_pts = {}
    for p in pts_arr:
        if p and p[0] and isinstance(p[3], (int, float)) and isinstance(p[4], (int, float)):
            global_pts[str(p[0]).upper()] = (p[3], p[4])

    cid, iso, html = discover_enr32()
    routes, extra_pts = parse_enr32_html(html, global_pts)

    # Flatten compact edge list: [airway, u, v, distNm, lowFt, highFt, dir]
    edges = []
    seen = set()
    for awy in sorted(routes.keys()):
        for u, v, d, lo, hi, dr in routes[awy]:
            key = (awy, u, v)
            if key in seen:
                continue
            seen.add(key)
            edges.append([awy, u, v, d, lo, hi, dr])

    payload = {
        'meta': {
            'cycle': cid,
            'validFrom': iso,
            'updatedAt': datetime.now(timezone.utc).strftime('%Y-%m-%d'),
            'airways': len(routes),
            'segments': len(edges),
            'extraPts': len(extra_pts),
            'source': f'eAIP France SIA ENR 3.2 (AIRAC {cid})'
        },
        'pts': dict(sorted(extra_pts.items())),
        'edges': edges
    }

    j_path = os.path.join(DATA_DIR, 'airways.json')
    js_path = os.path.join(DATA_DIR, 'airways.js')
    with open(j_path, 'w', encoding='utf-8') as f:
        json.dump(payload, f, ensure_ascii=False, separators=(',', ':'))
    with open(js_path, 'w', encoding='utf-8') as f:
        f.write('window.APP_AIRWAYS = ')
        json.dump(payload, f, ensure_ascii=False, separators=(',', ':'))
        f.write(';\n')

    print(f"DONE! {len(routes)} airways, {len(edges)} segments, {len(extra_pts)} new ENR fixes ({os.path.getsize(j_path)/1024:.1f} KB)")

if __name__ == '__main__':
    main()
