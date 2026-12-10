"""Vertical versions of a CTV job (after build_ctv.py has filled <work>/dist): the brand's TV ad on top, a generated
background clip (Google Flow, 9:16) behind, the official packshot, tagline, pack card and a tap button below.
Sizes: 1080x1920 vertical video, 300x600 half-page 2-in-1 (drawn at 2x), 320x480 mobile interstitial / in-image (2x).
usage: python build_vertical.py <work> [bg_vertical.mp4]"""
import json, pathlib, shutil, subprocess, sys

PIPE = pathlib.Path(__file__).resolve().parent.parent
work = pathlib.Path(sys.argv[1]).resolve(); dist = work / 'dist'
C = json.load(open(work / 'ctv.json', encoding='utf-8'))
info = json.loads((work / 'build.json').read_text(encoding='utf-8')) if (work / 'build.json').exists() else {}

bgdir = 'bg'
if len(sys.argv) > 2 and pathlib.Path(sys.argv[2]).exists():
    bgdir = 'bgv'
    if (dist / bgdir).exists(): shutil.rmtree(dist / bgdir)
    (dist / bgdir).mkdir()
    subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-i', sys.argv[2], '-vf',
                    'fps=25,scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,eq=brightness=-0.06:saturation=1.05',
                    '-q:v', '3', str(dist / bgdir / '%03d.jpg')], check=True)
bgn = len(list((dist / bgdir).glob('*.jpg')))
adn = len(list((dist / 'ad').glob('*.jpg')))
assert adn and bgn, 'run build_ctv.py with a bgVideo first'

LAYOUTS = {
    'vertical-1080x1920': dict(W=1080, H=1920, layout=dict(
        logo=[40, 60, 250, 110], adtag=[950, 92, 90, 46], vid=[40, 210, 1000, 563], rad=28, rim=6,
        glow=[-80, 780, 720, 720], pack=[70, 830, 370, 840], tag=[470, 870, 570, 300], card=[540, 1210, 400, 358],
        cta=[90, 1690, 900, 130], url=[90, 1846, 900, 46], urlAlign='center')),
    'halfpage-300x600': dict(W=600, H=1200, layout=dict(
        logo=[20, 358, 150, 64], adtag=[516, 374, 64, 32], vid=[0, 0, 600, 338], rad=0, rim=0,
        glow=[-70, 420, 420, 420], pack=[24, 440, 210, 480], tag=[250, 446, 330, 200], card=[300, 668, 240, 215],
        cta=[30, 1010, 540, 96], url=[30, 1128, 540, 34], urlAlign='center')),
    'mobile-320x480': dict(W=640, H=960, layout=dict(
        logo=[24, 20, 150, 60], adtag=[500, 35, 56, 28], close=[578, 28, 44, 44], vid=[20, 98, 600, 338], rad=18, rim=4,
        glow=[-50, 440, 380, 380], pack=[30, 456, 180, 410], tag=[236, 466, 384, 170], card=[310, 652, 200, 180],
        cta=[30, 852, 580, 70], url=[30, 930, 580, 24], urlAlign='center')),
}
cols = info.get('colours') or {'c1': '#dc141c', 'c2': '#470a0c', 'accent': '#fabc38'}
tpl = open(PIPE / 'template' / 'vertical.html', encoding='utf-8').read()
logo = next(p.name for p in dist.glob('b_*'))
for name, L in LAYOUTS.items():
    cfg = dict(L, logo=logo, pack='p1.png', card='p2.png', tagline=C.get('tagline') or '', url=C.get('url') or '',
               cta=C.get('ctaMobile') or 'SHOP NOW', colors=cols, ad={'frames': adn}, bg={'n': bgn, 'dir': bgdir})
    (dist / f'{name}.html').write_text(tpl.replace('/*CFG*/{}', json.dumps(cfg)), encoding='utf-8')
    print('built', dist / f'{name}.html')
