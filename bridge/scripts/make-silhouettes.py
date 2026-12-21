# 做「人体总览页」用的剪影（public/body/fish-silhouette.png、sister-silhouette.png、sanmei-silhouette.png）。
# 2026-10-30 老大：用她们设定图里的剪影做人体，大脑放头部，各器官放对应位置。
#
# 用法（在仓库根目录）：python -X utf8 scripts/make-silhouettes.py [--preview 预览目录]
# 只用 Pillow + numpy，不装别的包。以后换了设定图：改下面 SOURCES 里的路径和裁剪框，重跑即可。
#
# 做法：从设定图里裁出正面全身像 → 把跟纸色相近、并且从图边连得通的部分当背景去掉（身体里被轮廓圈住的白裙、白丝袜
# 不会被误去掉；头发丝之间被圈住的小缝会被填上，所以是实心的轮廓）→ 只留最大的一块（丢掉旁边的侧面图、文字、外框）
# → 轻轻圆润边缘 → 填上一层从上到下的柔和渐变色，背景透明。页面里还会把这张 PNG 当「形状」用，换上深浅色主题的颜色，
# 所以这里的渐变只是它单独打开时的样子。
# 小鲸鱼：设定图正面看不到尾巴，所以把背面图里露在裙子外面的那段尾巴并进来（认得出她是鲸鱼女孩）。
import argparse
import os
import sys

import numpy as np
from PIL import Image, ImageFilter

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
OUT = os.path.join(ROOT, 'public', 'body')

# box = 正面全身像在原图里的位置 (左, 上, 右, 下)；tol = 跟纸色差多少以内算背景
SOURCES = {
    'fish': dict(
        file=os.path.join(ROOT, '家', '小鲸鱼', '形象图', 'mature.png'),
        box=(0, 0, 388, 1086), tol=18, seed=(190, 400), color=((95, 170, 235), (40, 80, 170)),
        padLeft=10, padRight=130, feet=True,
        # 正面看不到尾巴：把背面图（第三张）里的尾巴按下面的框抠出来，平移 (dx, dy) 后接在正面右侧，尾鳍露在裙摆外面
        back=dict(box=(640, 0, 1100, 1086), axis=232, tail=(200, 600, 430, 760), stalk=(292, 334, 586), front_axis=190, dx=108, dy=100),
    ),
    'sister': dict(
        file=os.path.join(ROOT, 'sister', 'home', '人设', '设定图-全身三视图.jpg'),
        box=(262, 182, 642, 846), tol=14, seed=(190, 300), color=((255, 170, 100), (200, 90, 40)),
    ),
    # 2026-12-16 白珑（三妹）：三视图最左边的正面（带龙翼、龙尾），淡藤紫（控制台里她的颜色 #9d8fc4）
    'sanmei': dict(
        file=os.path.join(ROOT, 'sanmei', 'assets', 'three-view.webp'),
        box=(0, 0, 420, 592), tol=14, seed=(210, 250), color=((190, 178, 225), (125, 108, 180)),
    ),
}
SS = 2          # 超采样倍数，边缘更顺
CLOSE = 3       # 闭运算半径：填上头发丝之间的小缝
HEIGHT = 900    # 输出的高度（像素）
DETAIL_MIN = 0.32  # 原图里最白的地方（围裙、白袜）留多少不透明度


def grow(seed, allowed):
    """从 seed 出发，在 allowed 里 8 邻域扩张，直到不再变（连通区域）。"""
    cur = seed & allowed
    while True:
        p = np.pad(cur, 1)
        nxt = np.zeros_like(cur)
        h, w = cur.shape
        for dy in (0, 1, 2):
            for dx in (0, 1, 2):
                nxt |= p[dy:dy + h, dx:dx + w]
        nxt &= allowed
        if (nxt == cur).all():
            return cur
        cur = nxt


def foreground(img, tol):
    """去掉跟纸色相近、且从图边连得通的部分；返回 bool 的前景图。"""
    a = np.asarray(img.convert('RGB')).astype(int)
    h, w = a.shape[:2]
    border = np.concatenate([a[0], a[-1], a[:, 0], a[:, -1]])
    bg = np.median(border, axis=0)
    near = np.abs(a - bg).max(axis=2) <= tol
    edge = np.zeros_like(near)
    edge[0, :] = edge[-1, :] = edge[:, 0] = edge[:, -1] = True
    outside = grow(edge & near, near)
    return ~outside


def largest_near(fg, seed):
    """只留包含 seed（或离它最近的前景点）的那一块。"""
    x, y = seed
    if not fg[y, x]:
        ys, xs = np.nonzero(fg)
        i = np.argmin((xs - x) ** 2 + (ys - y) ** 2)
        x, y = int(xs[i]), int(ys[i])
    s = np.zeros_like(fg)
    s[y, x] = True
    return grow(s, fg)


def add_feet(main, fg, lum, min_area=300):
    """白丝袜跟纸一个颜色，会被当成背景去掉，鞋子就跟身体断开了。这里把裙摆下面、身体左右范围内的深色小块（鞋）找回来，
    再把裙摆下沿到鞋之间按鞋的宽度填成两条腿。"""
    ys, xs = np.nonzero(main)
    top, bottom, left, right = ys.min(), ys.max(), xs.min(), xs.max()
    zone = np.zeros_like(fg)
    zone[int(top + (bottom - top) * 0.55):, left:right + 1] = True
    rest = fg & ~main & zone & (lum < 150)     # 地上的淡紫色影子比鞋亮得多，不要
    out = main.copy()
    while True:
        ry, rx = np.nonzero(rest)
        if len(ry) == 0:
            break
        piece = grow(np.eye(1, rest.size, ry[0] * rest.shape[1] + rx[0], dtype=bool).reshape(rest.shape), rest)
        rest &= ~piece
        if piece.sum() < min_area:
            continue
        py, px = np.nonzero(piece)
        # 只要裙摆下面、身体中间一带的（鞋）；旁边侧面图的裙子也是深色的，不能算
        if py.min() < bottom - 5 or px.min() < left + (right - left) * 0.2 or px.max() > right - (right - left) * 0.2:
            continue
        for x in range(px.min(), px.max() + 1):
            col = np.nonzero(main[:, x])[0]
            if len(col):
                out[col.max():py.max() + 1, x] = True
        out |= piece
    return out


def to_mask(bool_arr):
    return Image.fromarray((bool_arr * 255).astype('uint8'), 'L')


def smooth_bin(arr, radius):
    k = radius * 2 + 1
    return to_mask(arr).filter(ImageFilter.MaxFilter(k)).filter(ImageFilter.MinFilter(k))


def smooth(mask, radius):
    k = radius * 2 + 1
    m = mask.filter(ImageFilter.MaxFilter(k)).filter(ImageFilter.MinFilter(k))   # 闭运算
    return m.filter(ImageFilter.GaussianBlur(1.2))


def tail_from_back(cfg, fg, rgb, src_img, pad):
    """把背面图里的尾巴并进正面轮廓。尾巴用颜色认（偏蓝、不太亮，跟白袜、白荷叶边分得开），只取尾鳍那一截，
    加一小段尾柄接到裙摆里；平移后只加在正面轮廓之外的地方。
    fg / rgb 是已经加过左右空白的正面图（pad 是左边加的像素）；返回新的 (fg, rgb)。"""
    b = cfg['back']
    back_img = src_img.crop(b['box'])
    a = np.asarray(back_img).astype(int)
    back_fg = largest_near(foreground(back_img, cfg['tol']), (b['axis'], 300))
    blue = (a[:, :, 2] - a[:, :, 0] > 35) & (a.mean(axis=2) < 225)
    x0, y0, x1, y1 = b['tail']
    tail = np.zeros_like(back_fg)
    tail[y0:y1, x0:x1] = (back_fg & blue)[y0:y1, x0:x1]
    sx0, sx1, sy0 = b['stalk']
    tail[sy0:y0 + 2, sx0:sx1] = True                                   # 尾柄
    tail = np.asarray(smooth_bin(tail, 5)) > 128
    tail = largest_near(tail, ((x0 + x1) // 2, y0 + 60))
    H, W = fg.shape
    ox = int(pad + b['front_axis'] - b['axis'] + b.get('dx', 0))
    oy = int(b.get('dy', 0))
    canvas_m = Image.new('L', (W, H), 0)
    canvas_m.paste(to_mask(tail), (ox, oy))
    canvas_c = Image.new('RGB', (W, H), (255, 255, 255))
    canvas_c.paste(back_img, (ox, oy))
    add = (np.asarray(canvas_m) > 128) & ~fg
    out_rgb = np.asarray(rgb).copy()
    out_rgb[add] = np.asarray(canvas_c)[add]
    return fg | add, Image.fromarray(out_rgb)


def render(name, cfg, preview_dir=None):
    img = Image.open(cfg['file']).convert('RGB')
    crop = img.crop(cfg['box'])
    fg = largest_near(foreground(crop, cfg['tol']), cfg['seed'])    # seed 是裁出来这块里的坐标
    if cfg.get('feet'):
        # 脚边淡紫色的地面影子比鞋亮得多，先从身体里去掉（鞋是深色的，下面 add_feet 再找回来）
        ys0 = np.nonzero(fg)[0]
        floor = int(ys0.min() + (ys0.max() - ys0.min()) * 0.84)
        fg[floor:] &= np.asarray(crop.convert('L'))[floor:] < 150
        fg = add_feet(fg, foreground(crop, cfg['tol']), np.asarray(crop.convert('L')).astype(int))
    pad = cfg.get('padLeft', 0)
    padr = cfg.get('padRight', 0)
    if pad or padr:
        fg = np.pad(fg, ((0, 0), (pad, padr)))
        padded = Image.new('RGB', (crop.width + pad + padr, crop.height), (255, 255, 255))
        padded.paste(crop, (pad, 0))
        crop = padded
    if 'back' in cfg:
        fg, crop = tail_from_back(cfg, fg, crop, img, pad)
    ys, xs = np.nonzero(fg)
    edge = 6
    x0, x1, y0, y1 = max(0, xs.min() - edge), min(fg.shape[1] - 1, xs.max() + edge), max(0, ys.min() - edge), min(fg.shape[0] - 1, ys.max() + edge)
    box = (x0, y0, x1 + 1, y1 + 1)
    m = to_mask(fg).crop(box)
    scale = HEIGHT * SS / m.height
    size = (max(1, round(m.width * scale)), HEIGHT * SS)
    m = smooth(m.resize(size, Image.LANCZOS), CLOSE * SS).resize((size[0] // SS, HEIGHT), Image.LANCZOS)
    # 里面的明暗：原图深的地方（头发、深色裙子、线条）不透明，白的地方（围裙、白袜）更透明，这样单色也看得出头发、鲸鱼耳、衣服的层次
    g = crop.crop(box).convert('L').resize(m.size, Image.LANCZOS)
    dark = 1.0 - np.asarray(g).astype(float) / 255.0
    detail = DETAIL_MIN + (1 - DETAIL_MIN) * np.clip(dark * 1.25, 0, 1) ** 0.85
    alpha = (np.asarray(m).astype(float) / 255.0) * detail
    top, bot = (np.array(c, float) for c in cfg['color'])
    t = np.linspace(0, 1, alpha.shape[0])[:, None, None]
    rgb = (top * (1 - t) + bot * t) * np.ones((1, alpha.shape[1], 1))
    out = np.dstack([rgb, alpha * 255]).clip(0, 255).astype('uint8')
    im = Image.fromarray(out, 'RGBA')
    os.makedirs(OUT, exist_ok=True)
    path = os.path.join(OUT, f'{name}-silhouette.png')
    im.save(path, optimize=True)
    print(f'{name}: {im.size[0]}x{im.size[1]}  {path}')
    if preview_dir:
        os.makedirs(preview_dir, exist_ok=True)
        bgc = Image.new('RGBA', im.size, (245, 245, 250, 255))
        bgc.alpha_composite(im)
        bgc.convert('RGB').save(os.path.join(preview_dir, f'{name}-preview.png'))
    return path


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--preview', default='')
    ap.add_argument('--only', default='')
    args = ap.parse_args()
    for name, cfg in SOURCES.items():
        if args.only and args.only != name:
            continue
        if not os.path.exists(cfg['file']):
            print(f'跳过 {name}：找不到设定图 {cfg["file"]}', file=sys.stderr)
            continue
        render(name, cfg, args.preview or None)


if __name__ == '__main__':
    main()
