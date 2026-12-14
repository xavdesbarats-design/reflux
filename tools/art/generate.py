#!/usr/bin/env python3
"""
Génère les visuels du jeu avec l'API d'images d'OpenAI (ChatGPT), d'après assets.json.

  OPENAI_API_KEY=… python3 tools/art/generate.py            # ce qui manque
  python3 tools/art/generate.py --only plaine --force        # régénère les plaines
  python3 tools/art/generate.py --recolor-only              # refait les versions ocre

Les tuiles sont recadrées au carré et réduites à 256 px. Les sprites sont générés sur
fond vert pur, détourés (transparence), recentrés et réduits à 256 px. Les unités ocre
sont dérivées des unités vermillon par rotation de teinte : les deux camps restent identiques.
Sorties : app/src/main/assets/www/img/. Originaux 1024 px : tools/art/raw/ (non versionnés).
Dépendance : Pillow (outil de développement seulement, le jeu n'en dépend pas).
"""
import argparse, base64, colorsys, io, json, os, sys, urllib.request, urllib.error
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))
OUT = os.path.join(ROOT, 'app', 'src', 'main', 'assets', 'www', 'img')
RAW = os.path.join(HERE, 'raw')
SIZE = 256
API = 'https://api.openai.com/v1'


def api(path, payload=None):
    key = os.environ.get('OPENAI_API_KEY')
    if not key:
        sys.exit('OPENAI_API_KEY manquante.')
    req = urllib.request.Request(API + path, data=json.dumps(payload).encode() if payload else None,
                                 headers={'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(req, timeout=300) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        sys.exit(f'Erreur API {e.code} : {e.read().decode()[:500]}')


def pick_model():
    """Modèle choisi : OPENAI_IMAGE_MODEL, sinon le plus récent « gpt-image » disponible."""
    if os.environ.get('OPENAI_IMAGE_MODEL'):
        return os.environ['OPENAI_IMAGE_MODEL']
    ids = sorted(m['id'] for m in api('/models')['data'] if m['id'].startswith('gpt-image'))
    if not ids:
        sys.exit('Aucun modèle gpt-image accessible avec cette clé.')
    # Le plus récent : numéro de version le plus haut, sans suffixe de date de préférence.
    ids.sort(key=lambda i: ([int(x) if x.isdigit() else 0 for x in i.replace('gpt-image-', '').replace('-', '.').split('.')], -len(i)))
    return ids[-1]


def generate(model, prompt):
    payload = {'model': model, 'prompt': prompt, 'size': '1024x1024', 'n': 1}
    if os.environ.get('OPENAI_IMAGE_QUALITY'):
        payload['quality'] = os.environ['OPENAI_IMAGE_QUALITY']
    data = api('/images/generations', payload)['data'][0]
    if 'b64_json' in data:
        return Image.open(io.BytesIO(base64.b64decode(data['b64_json']))).convert('RGBA')
    with urllib.request.urlopen(data['url'], timeout=120) as r:
        return Image.open(io.BytesIO(r.read())).convert('RGBA')


def as_tile(img):
    w, h = img.size
    s = min(w, h)
    img = img.crop(((w - s) // 2, (h - s) // 2, (w + s) // 2, (h + s) // 2))
    return img.convert('RGB').resize((SIZE, SIZE), Image.LANCZOS)


def as_sprite(img):
    """Détourage du fond vert, recadrage sur le sujet, carré transparent."""
    img = img.convert('RGBA')
    px = img.load()
    w, h = img.size
    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            # Distance au vert pur : fond retiré, bord adouci, débordement vert neutralisé.
            greenness = g - max(r, b)
            if greenness > 90:
                px[x, y] = (r, g, b, 0)
            elif greenness > 40:
                k = (greenness - 40) / 50
                px[x, y] = (r, max(r, b), b, int(a * (1 - k)))
    box = img.getbbox()
    if box:
        img = img.crop(box)
    side = int(max(img.size) * 1.08)
    canvas = Image.new('RGBA', (side, side), (0, 0, 0, 0))
    canvas.paste(img, ((side - img.size[0]) // 2, (side - img.size[1]) // 2), img)
    return canvas.resize((SIZE, SIZE), Image.LANCZOS)


def recolor(img):
    """Vermillon -> ocre : on fait tourner la teinte des rouges saturés."""
    img = img.convert('RGBA')
    px = img.load()
    for y in range(img.size[1]):
        for x in range(img.size[0]):
            r, g, b, a = px[x, y]
            if a == 0:
                continue
            h, s, v = colorsys.rgb_to_hsv(r / 255, g / 255, b / 255)
            if s > 0.35 and (h < 0.06 or h > 0.94):
                h = 0.105
                v = min(1.0, v * 1.08)
                r2, g2, b2 = colorsys.hsv_to_rgb(h, s, v)
                px[x, y] = (int(r2 * 255), int(g2 * 255), int(b2 * 255), a)
    return img


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--only', help='ne traiter que les sorties contenant ce texte')
    ap.add_argument('--force', action='store_true', help='régénérer même si le fichier existe')
    ap.add_argument('--recolor-only', action='store_true')
    args = ap.parse_args()
    spec = json.load(open(os.path.join(HERE, 'assets.json'), encoding='utf-8'))
    os.makedirs(RAW, exist_ok=True)
    if not args.recolor_only:
        model = None
        for a in spec['assets']:
            if args.only and args.only not in a['out']:
                continue
            dest = os.path.join(OUT, a['out'])
            if os.path.exists(dest) and not args.force:
                continue
            model = model or pick_model()
            rule = spec['tile_rule'] if a['type'] == 'tile' else spec['sprite_rule']
            prompt = f"{spec['style']} {rule} Subject: {a['prompt']}"
            print(f'[{model}] {a["out"]} …', flush=True)
            img = generate(model, prompt)
            raw = os.path.join(RAW, a['out'].replace('/', '__'))
            img.save(raw)
            os.makedirs(os.path.dirname(dest), exist_ok=True)
            (as_tile(img) if a['type'] == 'tile' else as_sprite(img)).save(dest, optimize=True)
    for rc in spec['recolor']:
        src = os.path.join(OUT, rc['from'])
        if os.path.exists(src) and (not args.only or args.only in rc['out']):
            recolor(Image.open(src)).save(os.path.join(OUT, rc['out']), optimize=True)
            print('recolor', rc['out'])


if __name__ == '__main__':
    main()
