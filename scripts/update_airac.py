#!/usr/bin/env python3
"""
update_airac.py — Mise à jour automatique de la base aéronautique AIRAC
Sources :
  1. SIA France (DGAC) : export officiel XML_SIA / AIXM 4.5 (France + Corse + Outre-mer)
  2. OurAirports (domaine public) : complément pays frontaliers (BE, LU, DE, CH, IT, ES, AD, MC, GB)
  3. Préservation stricte des points de la base d'origine absents des flux civils (ex. militaires/locaux)

Génère :
  - data/airac_points.json  (chargé en 1 clic par l'app iPad sur GitHub Pages)
  - data/airac_meta.json    (cycle AIRAC, dates de validité, statistiques)
  - data/points.js          (bundle offline initial)
"""

import argparse
import csv
import io
import json
import math
import os
import re
import urllib.request
import xml.etree.ElementTree as ET
import zipfile
from datetime import datetime, timedelta, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(ROOT, 'data')

BORDER_COUNTRIES = {'FR', 'BE', 'LU', 'DE', 'CH', 'IT', 'ES', 'AD', 'MC', 'GB'}
# Bounding box covering France + Corse + bordering regions
BBOX = (39.5, 52.0, -5.5, 12.5)  # min_lat, max_lat, min_lon, max_lon

WMM_COEF = [1.804525, -0.0220187, 0.2627369, -0.0030483, 0.008204, -0.0036121, 3.5e-05, 0.0002871, 8.54e-05, 3e-05]
SECULAR = 0.155

def wmm2025(lat, lon, now=None):
    if now is None:
        now = datetime.now(timezone.utc)
    dlat = lat - 46.0
    dlon = lon - 2.0
    d25 = (
        WMM_COEF[0]
        + WMM_COEF[1] * dlat + WMM_COEF[2] * dlon
        + WMM_COEF[3] * dlat**2 + WMM_COEF[4] * dlat * dlon + WMM_COEF[5] * dlon**2
        + WMM_COEF[6] * dlat**3 + WMM_COEF[7] * dlat**2 * dlon + WMM_COEF[8] * dlat * dlon**2 + WMM_COEF[9] * dlon**3
    )
    yr = now.year + (now.timetuple().tm_yday - 1) / 365.25
    drift = max(-2.0, min(6.0, yr - 2025.0)) * SECULAR
    return round(d25 + drift, 2)

def current_airac_cycle(now=None):
    if now is None:
        now = datetime.now(timezone.utc)
    ref = datetime(2025, 1, 23, tzinfo=timezone.utc)
    delta_days = (now - ref).days
    n = delta_days // 28
    start = ref + timedelta(days=n * 28)
    end = start + timedelta(days=27)
    jan1 = datetime(start.year, 1, 1, tzinfo=timezone.utc)
    first_of_yr = start - timedelta(days=((start - jan1).days // 28) * 28)
    seq = ((start - first_of_yr).days // 28) + 1
    cid = f"{str(start.year)[-2:]}{seq:02d}"
    return cid, start.strftime('%Y-%m-%d'), end.strftime('%Y-%m-%d')

def fetch_bytes(url, timeout=25):
    req = urllib.request.Request(url, headers={'User-Agent': 'LogPerfos-AIRAC-Updater/1.0'})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()

def parse_coord(val):
    if val is None:
        return None
    s = str(val).strip().upper().replace(',', '.')
    if not s:
        return None
    try:
        return round(float(s), 5)
    except ValueError:
        pass
    m = re.match(r'^(\d{2,3})(\d{2})(\d{2}(?:\.\d+)?)([NSEW])$', s)
    if not m:
        return None
    v = int(m.group(1)) + int(m.group(2)) / 60.0 + float(m.group(3)) / 3600.0
    if m.group(4) in ('S', 'W'):
        v = -v
    return round(v, 5)

def discover_and_fetch_sia_xml():
    """Try discovering the latest official XML_SIA zip from SIA France website."""
    pages = [
        'https://www.sia.aviation-civile.gouv.fr/produits-numeriques-en-libre-disposition/export-xml-bd-sia.html',
        'https://www.sia.aviation-civile.gouv.fr/telechargement-xml-sia',
    ]
    for page_url in pages:
        try:
            html = fetch_bytes(page_url, timeout=15).decode('utf-8', errors='ignore')
            links = re.findall(r'href=["\']([^"\']*(?:XML_SIA|AIXM|export_xml)[^"\']*\.(?:zip|xml))["\']', html, re.I)
            for lk in links:
                if lk.startswith('/'):
                    lk = 'https://www.sia.aviation-civile.gouv.fr' + lk
                elif not lk.startswith('http'):
                    lk = 'https://www.sia.aviation-civile.gouv.fr/' + lk.lstrip('/')
                print(f'Trying SIA link: {lk}')
                raw = fetch_bytes(lk, timeout=45)
                if lk.lower().endswith('.zip'):
                    zf = zipfile.ZipFile(io.BytesIO(raw))
                    for nm in zf.namelist():
                        if nm.lower().endswith('.xml') and ('xml_sia' in nm.lower() or 'aixm' in nm.lower()):
                            print(f'Extracted {nm} from SIA zip')
                            return zf.read(nm)
                else:
                    return raw
        except Exception as e:
            print(f'SIA discovery note ({page_url}): {e}')
    return None

def parse_sia_xml(xml_bytes):
    root = ET.fromstring(xml_bytes)
    out = {}
    def add(code, desc, ptype, lat, lon, alt, dec, freq, dme, btype):
        if not code or lat is None or lon is None:
            return
        k = code.strip().upper()
        if not k:
            return
        d = round(dec, 2) if dec is not None else wmm2025(lat, lon)
        a = int(round(alt)) if alt is not None else None
        prev = out.get(k)
        if not prev or (prev[2] == 'RNAV' and ptype != 'RNAV'):
            out[k] = [k, desc or '', ptype, lat, lon, a, d, freq or '', dme or '', btype or '']

    def ct(el, tag):
        c = el.find(tag)
        return c.text.strip() if c is not None and c.text else ''

    # XML_SIA structure
    for el in root.iter('Aerodrome'):
        code = ct(el, 'AdCode')
        name = ct(el, 'AdNomComplet') or ct(el, 'AdNomCarto')
        stat = ct(el, 'AdStatut')
        lat = parse_coord(ct(el, 'ArpLat'))
        lon = parse_coord(ct(el, 'ArpLong'))
        try: alt = float(ct(el, 'AdRefAltFt'))
        except ValueError: alt = None
        try: dec = float(ct(el, 'AdMagVar'))
        except ValueError: dec = None
        add(code, name, 'HP' if 'HELI' in stat.upper() else 'AD', lat, lon, alt, dec, '', '', '')

    for el in root.iter('NavAid'):
        code = ct(el, 'Ident')
        name = ct(el, 'Nom') or ct(el, 'Station')
        btype = ct(el, 'Type') or 'VOR'
        lat = parse_coord(ct(el, 'Latitude'))
        lon = parse_coord(ct(el, 'Longitude'))
        try: alt = float(ct(el, 'AltitudeFt'))
        except ValueError: alt = None
        try: dec = float(ct(el, 'Declinaison'))
        except ValueError: dec = None
        freq = ct(el, 'Frequence')
        dme = ct(el, 'CanalDme') or ct(el, 'Canal')
        add(code, name, 'Balise', lat, lon, alt, dec, freq, dme, btype)

    for el in root.iter('NavFix'):
        add(ct(el, 'Ident'), ct(el, 'Nom'), 'RNAV', parse_coord(ct(el, 'Latitude')), parse_coord(ct(el, 'Longitude')), None, None, '', '', '')

    # AIXM 4.5 fallback
    if not out:
        for el in root.iter('Ahp'):
            code = ct(el, 'codeId')
            name = ct(el, 'txtName')
            tp = ct(el, 'codeType')
            lat = parse_coord(ct(el, 'geoLat'))
            lon = parse_coord(ct(el, 'geoLong'))
            try:
                elev = float(ct(el, 'valElev'))
                if ct(el, 'uomDistVer').upper() == 'M':
                    elev *= 3.28084
            except ValueError:
                elev = None
            try: dec = float(ct(el, 'valMagVar'))
            except ValueError: dec = None
            add(code, name, 'HP' if tp == 'HP' else 'AD', lat, lon, elev, dec, '', '', '')

        for tag, btype in (('Vor', 'VOR'), ('Dme', 'DME'), ('Ndb', 'NDB'), ('Tcn', 'TACAN')):
            for el in root.iter(tag):
                code = ct(el, 'codeId')
                lat = parse_coord(ct(el, 'geoLat'))
                lon = parse_coord(ct(el, 'geoLong'))
                add(code, ct(el, 'txtName'), 'Balise', lat, lon, None, None, ct(el, 'valFreq'), ct(el, 'codeChannel'), btype)

        for el in root.iter('Dpn'):
            add(ct(el, 'codeId'), ct(el, 'txtName'), 'RNAV', parse_coord(ct(el, 'geoLat')), parse_coord(ct(el, 'geoLong')), None, None, '', '', '')

    return out

def fetch_ourairports_border():
    """Fetch open-domain OurAirports airfields & navaids for bordering countries + FR fallback."""
    out = {}
    min_lat, max_lat, min_lon, max_lon = BBOX
    try:
        ap_csv = fetch_bytes('https://davidmegginson.github.io/ourairports-data/airports.csv', timeout=30).decode('utf-8', errors='ignore')
        for row in csv.DictReader(io.StringIO(ap_csv)):
            cc = (row.get('iso_country') or '').upper()
            if cc not in BORDER_COUNTRIES:
                continue
            atype = row.get('type') or ''
            if atype in ('closed', 'balloonport'):
                continue
            ident = (row.get('gps_code') or row.get('ident') or '').strip().upper()
            if len(ident) != 4 or not ident.isalpha():
                continue
            try:
                lat = round(float(row['latitude_deg']), 5)
                lon = round(float(row['longitude_deg']), 5)
            except (ValueError, KeyError):
                continue
            if not (min_lat <= lat <= max_lat and min_lon <= lon <= max_lon):
                continue
            try:
                alt = int(round(float(row['elevation_ft']))) if row.get('elevation_ft') else None
            except ValueError:
                alt = None
            ptype = 'HP' if atype == 'heliport' else 'AD'
            name = (row.get('name') or '').replace(' Airport', '').replace(' Airfield', '').strip()
            if cc != 'FR':
                name = f"{name} ({cc})"
            out[ident] = [ident, name, ptype, lat, lon, alt, wmm2025(lat, lon), '', '', '']
        print(f'OurAirports airfields (FR + borders): {len(out)}')
    except Exception as e:
        print(f'OurAirports airports.csv warning: {e}')

    nav_count = 0
    try:
        nav_csv = fetch_bytes('https://davidmegginson.github.io/ourairports-data/navaids.csv', timeout=30).decode('utf-8', errors='ignore')
        for row in csv.DictReader(io.StringIO(nav_csv)):
            cc = (row.get('iso_country') or '').upper()
            if cc not in BORDER_COUNTRIES:
                continue
            ident = (row.get('ident') or '').strip().upper()
            if not ident or len(ident) > 5:
                continue
            try:
                lat = round(float(row['latitude_deg']), 5)
                lon = round(float(row['longitude_deg']), 5)
            except (ValueError, KeyError):
                continue
            if not (min_lat <= lat <= max_lat and min_lon <= lon <= max_lon):
                continue
            btype = (row.get('type') or 'VOR').strip().upper()
            freq_khz = row.get('frequency_khz') or ''
            freq_str = ''
            if freq_khz:
                try:
                    fk = float(freq_khz)
                    if 'NDB' in btype:
                        freq_str = f"{fk:.0f}" if fk == int(fk) else f"{fk:.1f}"
                    else:
                        freq_str = f"{fk / 1000.0:.2f}".replace('.', ',')
                except ValueError:
                    freq_str = freq_khz
            try:
                alt = int(round(float(row['elevation_ft']))) if row.get('elevation_ft') else None
            except ValueError:
                alt = None
            name = (row.get('name') or '').strip()
            if cc != 'FR':
                name = f"{name} ({cc})"
            if ident not in out:
                out[ident] = [ident, name, 'Balise', lat, lon, alt, wmm2025(lat, lon), freq_str, '', btype]
                nav_count += 1
        print(f'OurAirports navaids added (FR + borders): {nav_count}')
    except Exception as e:
        print(f'OurAirports navaids.csv warning: {e}')

    return out

def load_existing_points():
    pjs = os.path.join(DATA_DIR, 'points.js')
    if not os.path.exists(pjs):
        return {}
    txt = open(pjs, encoding='utf-8').read()
    m = re.search(r'window\.APP_POINTS\s*=\s*(\[.*\]);', txt, re.S)
    if not m:
        return {}
    arr = json.loads(m.group(1))
    return {str(p[0]).upper(): p[:10] for p in arr if p and p[0]}

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--sia-xml', help='Optional local path to XML_SIA or AIXM 4.5 file')
    args = ap.parse_args()

    existing = load_existing_points()
    print(f'Existing base points: {len(existing)}')

    sia_pts = {}
    local_sia_drop = os.path.join(DATA_DIR, 'sia_import.xml')
    env_sia_url = os.environ.get('SIA_XML_URL', '').strip()
    if args.sia_xml and os.path.exists(args.sia_xml):
        print(f'Parsing local SIA XML: {args.sia_xml}')
        sia_pts = parse_sia_xml(open(args.sia_xml, 'rb').read())
    elif os.path.exists(local_sia_drop):
        print(f'Parsing dropped SIA XML: {local_sia_drop}')
        sia_pts = parse_sia_xml(open(local_sia_drop, 'rb').read())
    elif env_sia_url:
        print(f'Fetching SIA XML from SIA_XML_URL...')
        raw = fetch_bytes(env_sia_url, timeout=45)
        if env_sia_url.lower().endswith('.zip'):
            zf = zipfile.ZipFile(io.BytesIO(raw))
            for nm in zf.namelist():
                if nm.lower().endswith('.xml'):
                    raw = zf.read(nm)
                    break
        sia_pts = parse_sia_xml(raw)
    else:
        raw_sia = discover_and_fetch_sia_xml()
        if raw_sia:
            sia_pts = parse_sia_xml(raw_sia)
    print(f'SIA France parsed points: {len(sia_pts)}')

    border_pts = fetch_ourairports_border()

    # Merge priority:
    # 1. Start from existing France base (preserves all RNAV/VFR/military/local points from workbook)
    # 2. Overlay bordering countries (non-FR codes or new codes from OurAirports)
    # 3. Overlay official SIA France points (highest civil authority for France + Corse!)
    merged = dict(existing)
    added_border = 0
    for k, rec in border_pts.items():
        if k not in merged:
            merged[k] = rec
            added_border += 1
    for k, rec in sia_pts.items():
        merged[k] = rec

    # Refresh WMM2025 declination & drop corrupted Excel #VALUE! coordinate rows
    now = datetime.now(timezone.utc)
    final_list = []
    skipped_bad = 0
    for k in sorted(merged.keys()):
        rec = list(merged[k][:10])
        lat, lon = rec[3], rec[4]
        if not isinstance(lat, (int, float)) or not isinstance(lon, (int, float)) or not math.isfinite(lat) or not math.isfinite(lon):
            skipped_bad += 1
            continue
        if rec[6] is None or not isinstance(rec[6], (int, float)):
            rec[6] = wmm2025(lat, lon, now)
        final_list.append(rec)
    if skipped_bad:
        print(f'Skipped {skipped_bad} point(s) with invalid coordinates')

    cid, v_from, v_until = current_airac_cycle(now)
    sources = []
    if sia_pts:
        sources.append(f'SIA France ({len(sia_pts)} pts)')
    else:
        sources.append('Base France SIA/Excel')
    if border_pts:
        sources.append(f'Frontaliers BE/LU/DE/CH/IT/ES/GB (+{added_border} pts)')

    meta = {
        'cycle': cid,
        'validFrom': v_from,
        'validUntil': v_until,
        'updatedAt': now.strftime('%Y-%m-%d'),
        'count': len(final_list),
        'siaCount': len(sia_pts),
        'borderAdded': added_border,
        'countries': sorted(BORDER_COUNTRIES),
        'source': ' + '.join(sources)
    }

    os.makedirs(DATA_DIR, exist_ok=True)
    with open(os.path.join(DATA_DIR, 'airac_points.json'), 'w', encoding='utf-8') as f:
        json.dump(final_list, f, ensure_ascii=False, separators=(',', ':'))
    with open(os.path.join(DATA_DIR, 'airac_meta.json'), 'w', encoding='utf-8') as f:
        json.dump(meta, f, ensure_ascii=False, indent=2)
    with open(os.path.join(DATA_DIR, 'points.js'), 'w', encoding='utf-8') as f:
        f.write('window.APP_POINTS = ')
        json.dump(final_list, f, ensure_ascii=False, separators=(',', ':'))
        f.write(';\nwindow.APP_AIRAC_META = ')
        json.dump(meta, f, ensure_ascii=False, separators=(',', ':'))
        f.write(';\n')

    print(f'DONE! Total points: {len(final_list)} | Cycle AIRAC {cid} ({v_from} -> {v_until})')

if __name__ == '__main__':
    main()
