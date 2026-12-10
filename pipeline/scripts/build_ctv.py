"""Assemble CTV ad pages (template/ctv.html) for one brand, one page per format.
usage: python build_ctv.py <workdir>
<workdir>/ctv.json: {brand, logo, packs:[files], tagline, cta, url, qr (file or null), colours:{primary,accent} or null,
                     chips:[...], formats:[lband|overlay|pause|screensaver], dur}
plus ad_rec.webm (the TV commercial, needed for lband / overlay).
Writes <workdir>/dist/ctv-<format>.html with the frames and pictures beside them, and prints JSON {formats, colours, packs}.
Pictures are used as supplied: products are only cut out from a plain background (never redrawn); logos are untouched."""
import json, shutil, subprocess, sys, pathlib, colorsys
from PIL import Image
HERE = pathlib.Path(__file__).resolve().parent; PIPE = HERE.parent
work = pathlib.Path(sys.argv[1]).resolve(); C = json.load(open(work / 'ctv.json', encoding='utf-8'))
dist = work / 'dist'; dist.mkdir(exist_ok=True)
run = lambda a: subprocess.run(a, check=True)

def hexs(rgb): return '#%02x%02x%02x' % tuple(max(0, min(255, int(round(v)))) for v in rgb)
def rgb(h): h = h.lstrip('#'); return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))
def dominant(path):
    """the most common saturated colour of a picture (transparent and near-white/black pixels ignored)"""
    im = Image.open(path).convert('RGBA'); im.thumbnail((160, 160))
    best = {}
    for r, g, b, a in (im.get_flattened_data() if hasattr(im, 'get_flattened_data') else im.getdata()):
        if a < 200: continue
        h, l, s = colorsys.rgb_to_hls(r / 255, g / 255, b / 255)
        if s < 0.35 or l < 0.12 or l > 0.88: continue
        k = (r // 24, g // 24, b // 24); best[k] = best.get(k, 0) + 1
    if not best: return None
    k = max(best, key=best.get); return (k[0] * 24 + 12, k[1] * 24 + 12, k[2] * 24 + 12)
def shade(c, l_to=None, s_mul=1.0):
    h, l, s = colorsys.rgb_to_hls(*(v / 255 for v in c))
    if l_to is not None: l = l_to
    r, g, b = colorsys.hls_to_rgb(h, l, min(1, s * s_mul)); return (r * 255, g * 255, b * 255)

# products: cut out from a plain background when possible, otherwise kept as a photo card
packs = []
for i, p in enumerate(C.get('packs') or []):
    src = work / p; out = dist / f'p{i + 1}.png'
    try:
        r = json.loads(subprocess.run([sys.executable, str(HERE / 'cutout.py'), 'product', str(src), str(out)], capture_output=True, text=True, check=True).stdout.strip().splitlines()[-1])
        kind = 'photo' if r.get('method') == 'photo' else 'cut'
    except Exception:
        Image.open(src).convert('RGBA').save(out); kind = 'photo'
    w, h = Image.open(out).size
    packs.append({'src': out.name, 'kind': kind, 'w': w, 'h': h})

# colours: the brand's own (brand knowledge) first, else the logo's, else the product's
prim = None
if C.get('colours') and C['colours'].get('primary'):
    c = rgb(C['colours']['primary']); h, l, s = colorsys.rgb_to_hls(*(v / 255 for v in c))
    if s >= 0.25 and 0.1 < l < 0.9: prim = c
if prim is None: prim = dominant(work / C['logo'])
if prim is None and packs: prim = dominant(dist / packs[0]['src'])
if prim is None: prim = (29, 59, 191)
h, l, s = colorsys.rgb_to_hls(*(v / 255 for v in prim))
c1 = shade(prim, l_to=min(max(l, 0.38), 0.52), s_mul=1.05); c2 = shade(prim, l_to=0.16, s_mul=0.95)
acc = rgb(C['colours']['accent']) if C.get('colours') and C['colours'].get('accent') and rgb(C['colours']['accent']) not in [(255, 255, 255), (0, 0, 0)] else None
if acc is None:   # a warm or cool complement that reads on the brand colour
    r_, g_, b_ = colorsys.hls_to_rgb((h + 0.12) % 1 if s > 0.2 else 0.12, 0.6, 0.95); acc = (r_ * 255, g_ * 255, b_ * 255)
colours = {'c1': hexs(c1), 'c2': hexs(c2), 'accent': hexs(acc), 'ink': hexs(shade(prim, l_to=0.2))}

# logo (unaltered) and QR
lg = work / C['logo']; shutil.copy(lg, dist / ('b_' + lg.name)); logo = 'b_' + lg.name
qr = None
if C.get('qr'): shutil.copy(work / C['qr'], dist / 'qr.png'); qr = 'qr.png'

# the commercial at 25 fps (lband / overlay)
fr = 0
if any(f in ('lband', 'overlay') for f in C['formats']):
    if (dist / 'ad').exists(): shutil.rmtree(dist / 'ad')
    (dist / 'ad').mkdir()
    run(['ffmpeg', '-loglevel', 'error', '-y', '-i', str(work / 'ad_rec.webm'), '-vf', 'fps=25,scale=1920:1080:flags=lanczos', '-q:v', '3', str(dist / 'ad' / '%03d.jpg')])
    fr = len(list((dist / 'ad').glob('*.jpg')))

# a generated background clip (Google Flow / Veo), if supplied: 25 fps frames, darkened slightly so text stays readable
bgn = 0
if C.get('bgVideo') and (work / C['bgVideo']).exists():
    if (dist / 'bg').exists(): shutil.rmtree(dist / 'bg')
    (dist / 'bg').mkdir()
    run(['ffmpeg', '-loglevel', 'error', '-y', '-i', str(work / C['bgVideo']), '-vf', 'fps=25,scale=1920:1080:force_original_aspect_ratio=increase,crop=1920:1080,eq=brightness=-0.06:saturation=1.05', '-q:v', '3', str(dist / 'bg' / '%03d.jpg')])
    bgn = len(list((dist / 'bg').glob('*.jpg')))
tpl = open(PIPE / 'template' / 'ctv.html', encoding='utf-8').read()
built = []
for f in C['formats']:
    cfg = {'format': f, 'brand': C['brand'], 'logo': logo, 'packs': packs, 'tagline': C.get('tagline') or '', 'cta': C.get('cta') or 'SCAN ME',
           'url': C.get('url') or '', 'qr': qr, 'colors': colours, 'chips': C.get('chips') or [], 'ad': {'frames': fr}, 'bgVid': {'n': bgn} if bgn else None, 'dur': C.get('dur') or (12 if f == 'pause' else 15)}
    frag = work / f'ctv-{f}.html'
    open(frag, 'w', encoding='utf-8').write(tpl.replace('/*__CFG__*/', 'window.CFG=' + json.dumps(cfg, ensure_ascii=False) + ';'))
    run([sys.executable, str(PIPE / 'engine' / 'build.py'), str(dist), str(frag)])
    built.append(f)
print(json.dumps({'formats': built, 'colours': colours, 'packs': packs, 'adFrames': fr}))
