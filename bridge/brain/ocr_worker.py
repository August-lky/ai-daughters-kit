"""
图里文字的识别助手（src/image-text.js 起它，常驻，一行进一行出）。用 RapidOCR（rapidocr_onnxruntime，本机跑，不联网）。

  进  {"id": 1, "b64": "<图片字节的 base64>"}      （测试也可以给 {"id": 1, "path": "x.png"}）
  出  {"id": 1, "text": "第一行\n第二行", "lines": 2}      没认出字就是 text 空串
      2026-11-06 身8，只加不减，再多回 "rows": [{"t": "第一行", "b": [x0, y0, x1, y1]}, ...], "w": 宽, "h": 高
      （每行的字和位置框，是认字时那张图上的像素，大图缩过；没有 PIL 时 w、h 是 0，框就是原图上的。rows 比 text 多留一些行，见 MAX_ROWS）
      {"id": 1, "error": "..."}                              这张图出错了（Node 那边当没认出来）
启动时先说一行 {"ready": true}；rapidocr 导入不了 / 初始化失败就说 {"ready": false, "reason": "..."} 然后退出
（Node 那边从此不再起它，这个功能整个静默关掉）。

只把分数不太低的行留下（OCR 偶尔会认错字，Node 那边对梗时有容错）。大图先缩到长边 1600 以内再认，免得一张图拖很久。
stdout 只给协议用：库偶尔自己 print 的东西一律挪到 stderr。
"""
import base64
import io
import json
import math
import sys

MIN_SCORE = 0.5
MAX_SIDE = 1600
MAX_LINES = 80
MAX_ROWS = 400  # 挡图里的指令要看全：不能在指令前面垫 80 行字就藏过去


def box_of(points):
    """RapidOCR 的四个角点 → 包住它的矩形 [x0, y0, x1, y1]；形状不对返回 None（Node 那边当没有框）。"""
    try:
        xs = [float(p[0]) for p in points]
        ys = [float(p[1]) for p in points]
        return [math.floor(min(xs)), math.floor(min(ys)), math.ceil(max(xs)), math.ceil(max(ys))]
    except Exception:  # noqa: BLE001
        return None


def make_loader():
    """字节 → RapidOCR 要的图。没有 PIL 就让 RapidOCR 自己解码。"""
    try:
        import numpy as np
        from PIL import Image
    except Exception:  # noqa: BLE001
        np = None
        Image = None

    def load(req):
        if req.get("path"):
            src = open(str(req["path"]), "rb").read()
        else:
            src = base64.b64decode(req.get("b64") or "")
        if not src:
            raise ValueError("empty image")
        if Image is None:
            return src  # 没有 PIL 就让 RapidOCR 自己解码
        img = Image.open(io.BytesIO(src))
        img.seek(0)  # 动图只认第一帧
        img = img.convert("RGB")
        w, h = img.size
        if max(w, h) > MAX_SIDE:
            k = MAX_SIDE / float(max(w, h))
            img = img.resize((max(1, int(w * k)), max(1, int(h * k))))
        return np.asarray(img)[:, :, ::-1].copy()  # RGB → BGR

    return load


def recognize(engine, load, req):
    """认一张：{text, lines, rows, w, h}。助手进程和记忆服务的 /ocr（ocr_shared.py）都走这里。"""
    pic = load(req)
    res, _ = engine(pic)
    h, w = pic.shape[:2] if hasattr(pic, "shape") else (0, 0)
    rows = []
    boxed = []
    for item in res or []:
        try:
            text = str(item[1]).strip()
            score = float(item[2])
        except Exception:  # noqa: BLE001
            continue
        if text and score >= MIN_SCORE:
            rows.append(text)
            boxed.append({"t": text, "b": box_of(item[0])})
    rows = rows[:MAX_LINES]
    return {"text": "\n".join(rows), "lines": len(rows), "rows": boxed[:MAX_ROWS], "w": int(w), "h": int(h)}


def main():
    out = sys.stdout

    def say(obj):
        out.write(json.dumps(obj, ensure_ascii=False) + "\n")
        out.flush()

    try:
        sys.stdin.reconfigure(encoding="utf-8")
        out.reconfigure(encoding="utf-8")
    except Exception:  # noqa: BLE001
        pass
    sys.stdout = sys.stderr  # 库自己的 print 不许混进协议

    try:
        from rapidocr_onnxruntime import RapidOCR
        engine = RapidOCR()
    except Exception as e:  # noqa: BLE001
        say({"ready": False, "reason": str(e)[:200]})
        return

    load = make_loader()

    say({"ready": True})

    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        rid = None
        try:
            req = json.loads(line)
            rid = req.get("id")
            say({"id": rid, **recognize(engine, load, req)})
        except Exception as e:  # noqa: BLE001
            say({"id": rid, "error": str(e)[:200]})


if __name__ == "__main__":
    main()
