#!/usr/bin/env python3
"""
build_bundle.py — Génère les livrables de téléchargement direct iPad :
  1. Log-Perfos-FENNEC-iPad.html : application 100 % autonome en 1 seul fichier HTML
  2. Log-Perfos-FENNEC-v1.4.zip  : archive complète prête pour GitHub Pages / Fichiers
"""

import os
import re
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

def read_text(rel_path):
    with open(os.path.join(ROOT, rel_path), 'r', encoding='utf-8') as f:
        return f.read()

def build_standalone_html():
    html = read_text('index.html')

    # Inline CSS stylesheets
    def inline_css(m):
        href = m.group(1)
        if href.startswith('http'):
            return m.group(0)
        css = read_text(href)
        return f'<style>\n/* === {href} === */\n{css}\n</style>'

    html = re.sub(r'<link\s+rel="stylesheet"\s+href="([^"]+)"\s*/?>', inline_css, html)

    # Inline JS scripts
    def inline_js(m):
        src = m.group(1)
        if src.startswith('http'):
            return m.group(0)
        js = read_text(src).replace('</script>', '<\\/script>')
        return f'<script>\n/* === {src} === */\n{js}\n</script>'

    html = re.sub(r'<script\s+src="([^"]+)"></script>', inline_js, html)

    # Remove service worker registration inside standalone file:// HTML (avoids benign console warning)
    html = re.sub(r'<script>\s*if\s*\(\'serviceWorker\'[\s\S]*?</script>', '', html)

    out_path = os.path.join(ROOT, 'Log-Perfos-FENNEC-iPad.html')
    with open(out_path, 'w', encoding='utf-8') as f:
        f.write(html)
    size_kb = os.path.getsize(out_path) / 1024.0
    print(f'Created {out_path} ({size_kb:.1f} KB)')
    return out_path

def build_zip():
    out_path = os.path.join(ROOT, 'Log-Perfos-FENNEC-v1.4.zip')
    include_files = [
        'index.html',
        'manifest.json',
        'sw.js',
        'README.md',
        'css/styles.css',
        'lib/leaflet.css',
        'lib/leaflet.js',
        'lib/html2canvas.min.js',
        'lib/jspdf.umd.min.js',
        'data/points.js',
        'data/procedures.js',
        'data/airways.js',
        'data/airac_points.json',
        'data/airac_meta.json',
        'data/routes.js',
        'data/aircraft.js',
        'data/fennec_curves.js',
        'data/fpl_logos.js',
        'js/wmm.js',
        'js/airac.js',
        'js/sync.js',
        'js/procedures.js',
        'js/miac2.js',
        'js/pdf_export.js',
        'js/nav.js',
        'js/fennec.js',
        'js/gnss.js',
        'js/proc_plate.js',
        'js/map.js',
        'js/views_core.js',
        'js/views_extra.js',
        'js/app.js',
        'scripts/update_airac.py',
        '.github/workflows/update-airac.yml',
    ]
    with zipfile.ZipFile(out_path, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        for rel in include_files:
            full = os.path.join(ROOT, rel)
            if os.path.exists(full):
                zf.write(full, arcname=os.path.join('Log-Perfos-FENNEC', rel))
    size_kb = os.path.getsize(out_path) / 1024.0
    print(f'Created {out_path} ({size_kb:.1f} KB)')
    return out_path

if __name__ == '__main__':
    build_standalone_html()
    build_zip()
