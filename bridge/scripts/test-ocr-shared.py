# 全家共用的认字（brain/ocr_shared.py，2026-11-06）：真模型跑一遍，不碰活的记忆服务。
import base64
import io
import sys
import threading
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "brain"))
from PIL import Image, ImageDraw, ImageFont  # noqa: E402

from ocr_shared import SharedOcr  # noqa: E402


def png(text):
    img = Image.new("RGB", (900, 220), "white")
    font = ImageFont.truetype("C:/Windows/Fonts/msyh.ttc", 48)
    ImageDraw.Draw(img).text((30, 70), text, fill="black", font=font)
    buf = io.BytesIO()
    img.save(buf, "PNG")
    return base64.b64encode(buf.getvalue()).decode("ascii")


ocr = SharedOcr(log=lambda m: print(m))
b64 = png("hello 候潮 world")
early = ocr.read(b64, timeout=0.01)
assert not early["ok"] and early["error"] == "还在热身", early
print("✅ 没热好时说没好，不崩")

t0 = time.time()
ocr.start()
assert ocr.ready.wait(180), "热身超过 3 分钟"
print(f"✅ 热身 {time.time() - t0:.1f} 秒")

t0 = time.time()
first = ocr.read(b64)
took = time.time() - t0
assert first["ok"] and "hello" in first["text"], first
assert first["rows"] and first["w"] == 900 and first["rows"][0]["b"], first
assert took < 12, f"热好以后第一张还是慢：{took:.1f} 秒"
print(f"✅ 热好后第一张 {took:.1f} 秒，带字和位置框")

t0 = time.time()
assert ocr.read(b64) is first and time.time() - t0 < 0.5
print("✅ 同一张图不认第二遍")

bad = ocr.read(base64.b64encode(b"not an image at all").decode("ascii"))
assert not bad["ok"], bad
assert ocr.read(png("还能接着认"))["ok"]
print("✅ 坏图只坏这一张")

results = []
threads = [threading.Thread(target=lambda i=i: results.append(ocr.read(png(f"同时 {i}")))) for i in range(4)]
for t in threads:
    t.start()
for t in threads:
    t.join()
assert len(results) == 4 and all(r["ok"] for r in results), results
print("✅ 几个进程同时问，排队都认完")
print("全部通过：5 组")
