# 老爹合照参考图（2026-12-19）：左边是原设定图（共享/家/老爹/设定图-全身三视图.jpg）那两张脸，右边是那套常服设定图的全身正背面。
# 合照时带这一张，长相照脸、衣服照全身（src/owner-wear.js 的 ownerWearRef）。常服设定图换了就重跑。
# 用法：python -I scripts/make-owner-photo-refs.py
import cv2
import numpy as np
import os

SRC = 'D:/qq-bridge/共享/家/老爹'
OUT = os.path.join(SRC, '常服', '合照参考')
os.makedirs(OUT, exist_ok=True)


def load(p):
    return cv2.imdecode(np.fromfile(p, dtype=np.uint8), cv2.IMREAD_COLOR)


base = load(os.path.join(SRC, '设定图-全身三视图.jpg'))
H = base.shape[0]
faces = base[:, :int(base.shape[1] * 0.27)]  # 左边一栏：正脸和侧脸（带一点西装领子，提示词里说衣服照右边）

done = []
for season in ('春', '夏', '秋', '冬'):
    for place in ('居家', '外出'):
        p = os.path.join(SRC, '常服', f'老爹常服-{season}-{place}.jpg')
        if not os.path.exists(p):
            continue
        img = load(p)
        w = img.shape[1]
        body = img[:, int(w * 0.24):int(w * 0.76)]  # 只留中间正背面两个人
        body = cv2.resize(body, (round(body.shape[1] * H / body.shape[0]), H), interpolation=cv2.INTER_AREA)
        out = np.hstack([faces, np.full((H, 12, 3), 255, np.uint8), body])
        name = f'合照-{season}-{place}.jpg'
        cv2.imencode('.jpg', out, [cv2.IMWRITE_JPEG_QUALITY, 92])[1].tofile(os.path.join(OUT, name))
        done.append(name)
import sys
sys.stdout.reconfigure(encoding='utf-8')
print('拼好', len(done), '张：', '、'.join(done))
