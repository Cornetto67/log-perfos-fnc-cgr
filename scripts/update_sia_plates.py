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
import os
import re
import sys
import urllib.request
from datetime import datetime, timedelta, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(ROOT, 'data')
PLATES_DIR = os.path.join(DATA_DIR, 'sia_plates')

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

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--index-only', action='store_true', help='Only build catalog index without downloading PDFs')
    ap.add_argument('--workers', type=int, default=16)
    args = ap.parse_args()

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

    payload = {
        'meta': {
            'cycle': cid,
            'validFrom': valid_from,
            'validUntil': valid_until,
            'updatedAt': datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'),
            'aerodromes': len(ads),
            'totalCharts': total_charts,
            'downloaded': downloaded,
            'totalMB': round(total_bytes / (1024 * 1024), 1),
            'categories': cat_counts,
            'localHosted': not args.index_only
        },
        'names': {k: names[k] for k in sorted(names)},
        'ads': {k: ads[k] for k in sorted(ads)}
    }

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

if __name__ == '__main__':
    main()
