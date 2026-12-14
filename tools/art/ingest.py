#!/usr/bin/env python3
"""
Intègre au jeu les images produites dans ChatGPT (téléchargées sous le nom reflux_*.png).

  python3 tools/art/ingest.py <dossier des téléchargements>

reflux_<terrain>_a|b|c.png -> img/tiles/<terrain>_1|2|3.png (carré 256 px)
reflux_unit_<type>.png     -> img/units/<type>_0.png (détouré) + <type>_1.png (version ocre)
reflux_base.png            -> img/base_0.png + base_1.png
reflux_gisement.png        -> img/gisement.png
"""
import os, re, sys
from PIL import Image
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from generate import OUT, as_sprite, as_tile, recolor

src = sys.argv[1]
done = []
os.makedirs(OUT, exist_ok=True)
for name in sorted(os.listdir(src)):
    path = os.path.join(src, name)
    m = re.fullmatch(r'reflux_(plaine|marais|recif|crete|mer|hautfond)_([abc])\.png', name)
    if m:
        dest = os.path.join(OUT, 'tiles', f'{m[1]}_{"abc".index(m[2]) + 1}.png')
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        as_tile(Image.open(path)).save(dest, optimize=True)
        done.append(dest)
        continue
    m = re.fullmatch(r'reflux_unit_(foreuse|rodeur|mortier|barge|vedette)\.png', name)
    if m:
        os.makedirs(os.path.join(OUT, 'units'), exist_ok=True)
        sp = as_sprite(Image.open(path))
        sp.save(os.path.join(OUT, 'units', f'{m[1]}_0.png'), optimize=True)
        recolor(sp).save(os.path.join(OUT, 'units', f'{m[1]}_1.png'), optimize=True)
        done.append(m[1])
        continue
    if name == 'reflux_base.png':
        sp = as_sprite(Image.open(path))
        sp.save(os.path.join(OUT, 'base_0.png'), optimize=True)
        recolor(sp).save(os.path.join(OUT, 'base_1.png'), optimize=True)
        done.append('base')
    elif name == 'reflux_gisement.png':
        as_sprite(Image.open(path)).save(os.path.join(OUT, 'gisement.png'), optimize=True)
        done.append('gisement')
print('\n'.join(done))
