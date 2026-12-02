# 听觉通路的图（2026-10-30 旋律第一期）。src/auditory.js 的 renderAuditoryImage 调它：stdin 一段 JSON（plotData 的结果 + out + width），
# 画一张 PNG。用系统 Python 的 Pillow + numpy（本机没有 matplotlib，按老大的规矩不新装包）。
# 图上只有标注，不写评价：上面音高（按半音、标简谱，标出重复段、最大跳跃、意外点），中间耳蜗图和响度 / 亮度，下面和弦和紧张度色带。
import json
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFont

FONT = 'C:/Windows/Fonts/msyh.ttc'
FONT_BOLD = 'C:/Windows/Fonts/msyhbd.ttc'


def font(size, bold=False):
    try:
        return ImageFont.truetype(FONT_BOLD if bold else FONT, size)
    except OSError:
        return ImageFont.load_default()


def clock(s):
    s = max(0, int(s))
    return f'{s // 60}:{s % 60:02d}'


def tension_color(v):
    if v is None:
        return (225, 228, 232, 255)
    stops = [(0.0, (76, 175, 80)), (0.5, (242, 199, 68)), (1.0, (224, 82, 63))]
    v = max(0.0, min(1.0, float(v)))
    for (a, ca), (b, cb) in zip(stops, stops[1:]):
        if v <= b:
            k = (v - a) / (b - a)
            return tuple(int(ca[i] + (cb[i] - ca[i]) * k) for i in range(3)) + (255,)
    return stops[-1][1] + (255,)


def colormap(x):
    # 0..255 → 深蓝 → 紫 → 橙 → 浅黄（近似 magma，自己插值，不依赖 matplotlib）
    stops = np.array([[12, 14, 40], [80, 30, 110], [180, 55, 100], [245, 130, 60], [252, 230, 160]], dtype=float)
    pos = np.linspace(0, 255, len(stops))
    out = np.zeros(x.shape + (3,), dtype=float)
    for c in range(3):
        out[..., c] = np.interp(x, pos, stops[:, c])
    return out.astype(np.uint8)


def main():
    d = json.loads(sys.stdin.read())
    W = int(d.get('width') or 1200)
    L, R = 78, 24
    H = 770
    dur = max(1.0, float(d.get('duration') or 1))
    off = float(d.get('offset') or 0)
    pw = W - L - R

    def X(t):
        return L + (float(t) / dur) * pw

    img = Image.new('RGBA', (W, H), (255, 255, 255, 255))
    over = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    dr = ImageDraw.Draw(img)
    ov = ImageDraw.Draw(over)
    f11, f12, f13, f14, f18 = font(11), font(12), font(13), font(14), font(18, True)

    dr.text((L, 10), d.get('title') or '旋律画成的图', fill=(30, 34, 40), font=f18)

    # ── 上：音高 ──
    top, h = 50, 380
    ticks = d.get('ticks') or []
    lo = min((t['midi'] for t in ticks), default=55)
    hi = max((t['midi'] for t in ticks), default=76)
    rows = hi - lo + 1

    def Y(m):
        return top + (hi + 0.5 - float(m)) / rows * h

    for t in d.get('downbeats') or []:
        if 0 <= t <= dur:
            dr.line([(X(t), top), (X(t), top + h)], fill=(236, 239, 243), width=1)
    for t in ticks:
        y = Y(t['midi'])
        col = (196, 210, 232) if t.get('tonic') else (217, 221, 227) if t.get('diatonic') else (241, 243, 246)
        dr.line([(L, y), (W - R, y)], fill=col, width=1)
        if t.get('diatonic'):
            dr.text((L - 10, y), t['label'], fill=(70, 76, 86) if not t.get('tonic') else (40, 80, 160), font=f13, anchor='rm')
    dr.text((L + 4, top + 2), '音高（按半音，左边标简谱；蓝条是量到的音，灰线是原始音高）', fill=(120, 126, 136), font=f12)

    label_end = -1
    for r in d.get('repeats') or []:
        x0, x1 = X(r['t0']), X(r['t1'])
        ov.rectangle([x0, top + 18, x1, top + h], fill=(120, 170, 255, 46))
        ov.rectangle([x0, top + 18, x1, top + 20], fill=(70, 120, 220, 160))
        # 挨得太近的标签错开一行，免得叠在一起
        ly = top + 22 if x0 > label_end else top + 38
        tag = f"重复{'①②③④⑤⑥⑦⑧⑨⑩'[r['n'] - 1] if r['n'] <= 10 else r['n']}"
        dr.text((x0 + 2, ly), tag, fill=(50, 100, 200), font=f12)
        if ly == top + 22:
            label_end = x0 + 2 + dr.textlength(tag, font=f12) + 4

    curve = d.get('curve') or []
    seg = []
    for i, (t, m) in enumerate(curve):
        if seg and t - curve[i - 1][0] > 0.1:
            if len(seg) > 1:
                dr.line(seg, fill=(160, 166, 174), width=1)
            seg = []
        if lo - 0.5 <= m <= hi + 0.5:
            seg.append((X(t), Y(m)))
    if len(seg) > 1:
        dr.line(seg, fill=(160, 166, 174), width=1)

    bar = max(4, h / rows * 0.55)
    for n in d.get('notes') or []:
        x0, x1, y = X(n['t0']), max(X(n['t0']) + 2, X(n['t1'])), Y(n['midi'])
        dr.rounded_rectangle([x0, y - bar / 2, x1, y + bar / 2], radius=2, fill=(47, 111, 208))
        if x1 - x0 >= 16:
            dr.text(((x0 + x1) / 2, y - bar / 2 - 1), n['label'], fill=(30, 60, 120), font=f11, anchor='mb')

    lp = d.get('leap')
    if lp:
        a = (X(lp['t0']) + 2, Y(lp['m0']))
        b = (X(lp['t1']) - 2, Y(lp['m1']))
        notes = d.get('notes') or []
        nxt = [n for n in notes if abs(n['t1'] - lp['t1']) < 1e-6]
        if nxt:
            b = (X(nxt[0]['t0']), Y(lp['m1']))
        prev = [n for n in notes if abs(n['t0'] - lp['t0']) < 1e-6]
        if prev:
            a = (X(prev[0]['t1']), Y(lp['m0']))
        dr.line([a, b], fill=(224, 138, 0), width=3)
        dr.ellipse([b[0] - 4, b[1] - 4, b[0] + 4, b[1] + 4], fill=(224, 138, 0))
        # 标签放在跳跃线中段的右边，不跟音符上的「意外」叠在一起
        dr.text((max(a[0], b[0]) + 6, (a[1] + b[1]) / 2), lp.get('label') or '最大跳跃', fill=(190, 110, 0), font=f12, anchor='lm')

    for s in d.get('surprises') or []:
        x, y = X(s['t']), Y(s['midi'])
        dr.ellipse([x - 8, y - 8, x + 8, y + 8], outline=(211, 51, 51), width=2)
        dr.text((x, y + 11), s.get('label') or '意外', fill=(200, 40, 40), font=f12, anchor='mt')

    # ── 中：耳蜗图 + 响度 / 亮度 ──
    ctop, ch = 448, 92
    co = d.get('cochlea')
    if co and co.get('grid'):
        g = np.array(co['grid'], dtype=float).T[::-1]
        rgb = colormap(g)
        tile = Image.fromarray(rgb, 'RGB')
        cw = int(round(min(pw, X(len(co['grid']) * co['dt']) - L)))
        tile = tile.resize((max(1, cw), ch), Image.BILINEAR)
        img.paste(tile, (L, ctop))
        dr.rectangle([L + 3, ctop + 3, L + 236, ctop + 20], fill=(255, 255, 255))
        dr.text((L + 6, ctop + 4), '耳蜗：各频段的能量（下面低音，上面高音）', fill=(60, 64, 72), font=f11)
    else:
        dr.rectangle([L, ctop, W - R, ctop + ch], outline=(220, 223, 228))
        dr.text((L + 6, ctop + 4), '耳蜗：这次没量到', fill=(120, 126, 136), font=f12)

    ltop, lh = 556, 78
    dr.rectangle([L, ltop, W - R, ltop + lh], outline=(225, 228, 232))
    if co and co.get('loudness'):
        dt = float(co['dt'])
        loud = co['loudness']
        pts = [(X(i * dt), ltop + lh - (v or 0) * (lh - 6)) for i, v in enumerate(loud)]
        if len(pts) > 1:
            ov.polygon([(pts[0][0], ltop + lh)] + pts + [(pts[-1][0], ltop + lh)], fill=(76, 139, 245, 70))
            dr.line(pts, fill=(56, 110, 220), width=2)
        br = [v for v in co.get('brightness') or [] if v is not None]
        if len(br) > 1:
            bmin, bmax = min(br), max(br)
            span = max(1.0, bmax - bmin)
            seg = []
            for i, v in enumerate(co['brightness']):
                if v is None:
                    if len(seg) > 1:
                        dr.line(seg, fill=(240, 140, 46), width=2)
                    seg = []
                    continue
                seg.append((X(i * dt), ltop + lh - 3 - (v - bmin) / span * (lh - 10)))
            if len(seg) > 1:
                dr.line(seg, fill=(240, 140, 46), width=2)
    dr.text((L + 6, ltop + 3), '响度（蓝）', fill=(56, 110, 220), font=f12)
    dr.text((L + 76, ltop + 3), '亮度：高频多少（橙）', fill=(210, 110, 20), font=f12)

    # ── 下：和弦 + 紧张度色带 ──
    ktop = 650
    dr.text((L + 4, ktop - 2), '和弦', fill=(120, 126, 136), font=f12)
    band_top, band_h = ktop + 24, 30
    for c in d.get('chords') or []:
        x0, x1 = X(c['t0']), X(c['t1'])
        if x1 <= x0:
            continue
        dr.rectangle([x0, band_top, x1, band_top + band_h], fill=tension_color(c.get('v')))
        if x1 - x0 >= 28 and c.get('label'):
            dr.text(((x0 + x1) / 2, ktop + 20), c['label'], fill=(50, 54, 62), font=f12, anchor='mb')
    dr.rectangle([L, band_top, W - R, band_top + band_h], outline=(200, 204, 210))
    dr.text((L - 10, band_top + band_h / 2), '紧张', fill=(120, 126, 136), font=f12, anchor='rm')

    # 时间轴
    atop = band_top + band_h + 6
    step = 5 if dur <= 60 else 10
    t = 0.0
    while t <= dur + 1e-6:
        x = X(t)
        dr.line([(x, atop), (x, atop + 4)], fill=(150, 156, 164))
        dr.text((x, atop + 6), clock(off + t), fill=(100, 106, 116), font=f12, anchor='mt')
        for y0, y1 in ((top, top + h), (ltop, ltop + lh)):
            dr.line([(x, y1), (x, y1 + 3)], fill=(200, 204, 210))
        t += step

    dr.text((L, H - 24), '紧张度色带：绿是主和弦附近（稳），越往红离主和弦越远。这张图是机器从声音里量出来画成的，不是声音本身。',
            fill=(130, 136, 146), font=f12)

    out = Image.alpha_composite(img, over).convert('RGB')
    out.save(d['out'], 'PNG', optimize=True)
    print(json.dumps({'ok': True, 'out': d['out'], 'width': W, 'height': H}))


if __name__ == '__main__':
    main()
