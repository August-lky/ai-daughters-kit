"""
全家共用一个认字（2026-11-06 老大：「我发的图片她们都看不到」）。记忆服务里常驻，/ocr 进出。

原来桥接、姐姐、每个工具进程各起一个 ocr_worker：冷启动实测 21 秒，第一张图还要 15 秒，之后每张才 3 秒。
图里指令屏蔽只等 12 秒，超过 20 秒还把助手杀掉重来，于是永远是冷的；姐姐的工具进程每回合新起，更是回回冷。认不完的图不给她，图就都看不到了。
现在：服务一起来就在后台把模型热好，只有这一份。同一张图记着结果，几个进程问同一张只认一次。
"""
import hashlib
import threading
from collections import OrderedDict

import ocr_worker

CACHE_MAX = 300
WARM_SIDE = 800


class SharedOcr:
    def __init__(self, log=print):
        self.log = log
        self.engine = None
        self.load = None
        self.failed = ""
        self.ready = threading.Event()
        self.lock = threading.Lock()
        self.cache = OrderedDict()
        self.stats = {"reads": 0, "cached": 0, "errors": 0}

    def start(self):
        threading.Thread(target=self._warm, daemon=True).start()

    def _warm(self):
        try:
            from rapidocr_onnxruntime import RapidOCR
            self.engine = RapidOCR()
            self.load = ocr_worker.make_loader()
            try:  # 第一张图才真加载模型：先认一张空白的，别让老大发的第一张图等
                import numpy as np
                self.engine(np.full((WARM_SIDE, WARM_SIDE, 3), 255, dtype=np.uint8))
            except Exception as exc:  # noqa: BLE001
                self.log(f"[ocr] 热身没成（不影响使用）：{exc}")
            self.log("[ocr] 认字就绪")
        except Exception as exc:  # noqa: BLE001
            self.failed = str(exc)[:200]
            self.log(f"[ocr] 认字起不来：{self.failed}")
        finally:
            self.ready.set()

    def read(self, b64, timeout=60):
        """返回 {ok, text, lines, rows, w, h}；没热好、排太久、这张坏了都是 ok False（Node 那边当没认完）。"""
        if not self.ready.wait(timeout):
            return {"ok": False, "error": "还在热身"}
        if self.engine is None:
            return {"ok": False, "error": self.failed or "认字不可用", "off": True}
        key = hashlib.sha1(str(b64).encode("ascii", "ignore")).hexdigest()
        self.stats["reads"] += 1
        with self.lock:
            hit = self.cache.get(key)
            if hit is not None:
                self.cache.move_to_end(key)
                self.stats["cached"] += 1
                return hit
        if not self.lock.acquire(timeout=timeout):
            return {"ok": False, "error": "排队太久"}
        try:
            hit = self.cache.get(key)  # 等锁的时候别的进程可能认完了
            if hit is not None:
                self.stats["cached"] += 1
                return hit
            out = {"ok": True, **ocr_worker.recognize(self.engine, self.load, {"b64": b64})}
            self.cache[key] = out
            while len(self.cache) > CACHE_MAX:
                self.cache.popitem(last=False)
            return out
        except Exception as exc:  # noqa: BLE001
            self.stats["errors"] += 1
            return {"ok": False, "error": str(exc)[:200]}
        finally:
            self.lock.release()
