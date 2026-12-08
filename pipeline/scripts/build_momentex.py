"""Assemble a MomenTex-template contextual ad (template/momentex.html) from config.json + captures.
usage: python build_momentex.py <workdir>   → <workdir>/dist/contextual-ad.html (+ frames beside it)
<workdir> holds: config.json, s1/ s2/ s3/ (content clips, `yt.js seq` frames at 25 fps), ad_rec.webm (`yt.js adrec`).
Needs ffmpeg/ffprobe on PATH. Stdlib only."""
import json, shutil, subprocess, sys, pathlib
HERE = pathlib.Path(__file__).resolve().parent; SKILL = HERE.parent
work = pathlib.Path(sys.argv[1]).resolve(); C = json.load(open(work / 'config.json', encoding='utf-8'))
dist = work / 'dist'; dist.mkdir(exist_ok=True)
run = lambda a: subprocess.run(a, check=True)

# content clips
C['segments'] = {}
for s in ['s1', 's2', 's3']:
    if (dist / s).exists(): shutil.rmtree(dist / s)
    shutil.copytree(work / s, dist / s)
    C['segments'][s] = {'n': len(list((dist / s).glob('*.jpg')))}

# the ad at 25 fps, plus a curved-screen copy (the reference bulges the picture once the ad has landed)
for d in ['ad', 'adc']:
    if (dist / d).exists(): shutil.rmtree(dist / d)
    (dist / d).mkdir()
run(['ffmpeg', '-loglevel', 'error', '-y', '-i', str(work / 'ad_rec.webm'), '-vf', 'fps=25,scale=1280:720:flags=lanczos', '-q:v', '3', str(dist / 'ad' / '%03d.jpg')])
C['ad']['frames'] = len(list((dist / 'ad').glob('*.jpg')))
if C.get('curved', True):
    k1, k2 = C.get('curve', [0.14, 0.03])
    run(['ffmpeg', '-loglevel', 'error', '-y', '-i', str(dist / 'ad' / '%03d.jpg'), '-vf', f'lenscorrection=k1={k1}:k2={k2}:i=bilinear', '-q:v', '3', str(dist / 'adc' / '%03d.jpg')])

# the Visual / Objects thumbnail: the freeze frame around all detected objects (184×112)
fz = dist / 's1' / f"{1 + int(2.4 * 25):03d}.jpg"
bx = [o['box'] for o in C['visual']['objects']]
x0, y0 = min(b[0] for b in bx), min(b[1] for b in bx); x1, y1 = max(b[0] + b[2] for b in bx), max(b[1] + b[3] for b in bx)
w, h = (x1 - x0) * 1280, (y1 - y0) * 720; cx, cy = (x0 + x1) / 2 * 1280, (y0 + y1) / 2 * 720
tw = max(w, h * 184 / 112) * 1.05; th = tw * 112 / 184
if th > 720: th = 720; tw = th * 184 / 112
tw = min(tw, 1280); th = tw * 112 / 184
cx0 = min(max(0, cx - tw / 2), 1280 - tw); cy0 = min(max(0, cy - th / 2), 720 - th)
run(['ffmpeg', '-loglevel', 'error', '-y', '-i', str(fz), '-vf', f'scale=1280:720,crop={int(tw)}:{int(th)}:{int(cx0)}:{int(cy0)},scale=184:112', '-q:v', '2', str(dist / 'thumb_visual.jpg')])

shutil.copy(SKILL / 'assets' / 'tv_frame.png', dist / 'tv_frame.png')   # the client's TV frame
# the brand logo (unaltered) for the match card
src = work / C['logo']; shutil.copy(src, dist / ('b_' + src.name)); C['logo'] = 'b_' + src.name

frag = open(SKILL / 'template' / 'momentex.html', encoding='utf-8').read().replace('/*__CFG__*/', 'window.CFG=' + json.dumps(C, ensure_ascii=False) + ';')
srcf = work / 'contextual-ad.frag.html'; open(srcf, 'w', encoding='utf-8').write(frag)
run([sys.executable, str(SKILL / 'engine' / 'build.py'), str(dist), str(srcf)])
(dist / 'contextual-ad.frag.html').replace(dist / 'contextual-ad.html')
print('built', dist / 'contextual-ad.html', '| ad', C['ad']['frames'], 'frames')
