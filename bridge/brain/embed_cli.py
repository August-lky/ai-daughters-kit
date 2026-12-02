"""经历库判重用的向量（2026-11-05，src/experience.js 调）：stdin 读一个 JSON 字符串列表，stdout 回同样顺序的向量列表。

跟记忆服务（service.py）用同一个 embedding 模型（index.py 的 MODEL），单独起一个进程算完就退：
不用重启记忆服务，也不跟它抢锁。向量已经归一化，保留 5 位小数。读不到模型就非零退出，调用方退回字面相似。
"""
import json
import sys

MODEL = "BAAI/bge-small-zh-v1.5"  # 跟 brain/index.py 的 MODEL 一致


def main():
    sys.stdin.reconfigure(encoding="utf-8")
    sys.stdout.reconfigure(encoding="utf-8")
    texts = json.loads(sys.stdin.read() or "[]")
    if not isinstance(texts, list) or not texts:
        print("[]")
        return
    import numpy as np
    from fastembed import TextEmbedding
    model = TextEmbedding(MODEL)
    out = []
    for v in model.embed([str(t)[:512] for t in texts], batch_size=16):
        a = np.asarray(v, dtype=np.float32)
        n = float(np.linalg.norm(a)) or 1.0
        out.append([round(float(x), 5) for x in (a / n)])
    print(json.dumps(out))


if __name__ == "__main__":
    main()
