"""语料就地补（brain/recall.py Corpus.patched / load_corpus，2026-12-11 记忆服务内存）的测试：
补出来的语料跟整份重建的必须一模一样（倒排表、指纹、id/epId 索引、IDF 尺度），旧语料一点不动；词集合按需现算跟原来一致；
换新语料后强度视图 / 妹妹范围缓存不再拿着旧的。全在内存里造数据，不碰真的脑子、不连服务。
单独跑：python scripts/test-brain-corpus-patch.py"""
import random
import sys
from pathlib import Path

import numpy as np

BRAIN = Path(__file__).resolve().parent.parent / "brain"
sys.path.insert(0, str(BRAIN))
import recall  # noqa: E402

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except Exception:  # noqa: BLE001
    pass

WORDS = list("今天晚上我们去海边钓鱼姐姐老爹小鲸鱼灯塔吃饭睡觉看书唱歌下雨天晴风大") + ["game", "Steam", "2026", "abc"]


def ok(msg):
    print(f"✅ {msg}")


def row(i, rng, ep=False):
    text = "".join(rng.choice(WORDS) for _ in range(rng.randint(3, 40)))
    return {"id": f"c{i}", "person": None, "label": f"块{i}", "text": text, "kind": "聊天记录", "date_ts": 0.0,
            "source": "x", "heading": "", "private": 0, "weight": None, "meta": {"epId": f"ep{i}"} if ep else None}


def same(a, b, tag):
    assert a.n == b.n, f"{tag}：n 不一样"
    assert {k: v for k, v in a.postings.items()} == {k: v for k, v in b.postings.items()}, f"{tag}：倒排表不一样"
    assert all(v for v in a.postings.values()), f"{tag}：倒排表里有空表"
    assert a.ths == b.ths and a.th_set == b.th_set, f"{tag}：指纹不一样"
    assert a.id_of == b.id_of and a.by_ep == b.by_ep, f"{tag}：id / epId 索引不一样"
    assert a.scale == b.scale, f"{tag}：IDF 尺度不一样"
    for g in list(b.postings)[:50]:
        assert a.idf(g) == b.idf(g)
    for i in range(b.n):
        assert a.gsets[i] == recall.grams(b.rows[i]["text"]), f"{tag}：第 {i} 块词集合不一样"


rng = random.Random(7)
base = [row(i, rng, ep=(i % 5 == 0)) for i in range(400)]
mat = np.random.default_rng(1).random((len(base), 8), dtype=np.float32)
old = recall.Corpus(base, mat)
snap = ({k: list(v) for k, v in old.postings.items()}, list(old.ths))

# 词集合按需现算：跟原来整份算好的一样，len 对得上
assert len(old.gsets) == old.n and all(old.gsets[i] == recall.grams(base[i]["text"]) for i in range(old.n))
ok("词集合按需现算，结果跟原来逐块一样")

# 跟 index._patch_vec_cache 一样：没变的块沿用同一个 dict，变了的换新 dict，新块接在后面
for trial in range(30):
    rows = list(base)
    for i in rng.sample(range(len(rows)), rng.randint(0, 6)):
        r = dict(rows[i])
        r["text"] = "".join(rng.choice(WORDS) for _ in range(rng.randint(0, 40))) if rng.random() < 0.8 else r["text"] + "灯塔"
        rows[i] = r
    for j in range(rng.randint(0, 4)):
        rows.append(row(1000 + trial * 10 + j, rng, ep=bool(j % 2)))
    m2 = np.random.default_rng(trial).random((len(rows), 8), dtype=np.float32)
    p = recall.Corpus.patched(old, rows, m2)
    assert p is not None, "改几块应该就地补"
    same(p, recall.Corpus(rows, m2), f"第 {trial} 次")
    assert p.mat is m2 and p.rows is rows
assert {k: list(v) for k, v in old.postings.items()} == snap[0] and old.ths == snap[1], "旧语料被改动了"
ok("改几块 / 加新块：就地补的跟整份重建的完全一样（30 次随机），旧语料原样不动")

# 连着补几代（服务里是一代接一代补下去的）
cur, rows = old, list(base)
for gen in range(15):
    rows = list(rows)
    i = rng.randrange(len(rows))
    rows[i] = dict(rows[i], text=rows[i]["text"] + "".join(rng.choice(WORDS) for _ in range(3)))
    rows.append(row(5000 + gen, rng))
    m2 = np.zeros((len(rows), 8), dtype=np.float32)
    cur = recall.Corpus.patched(cur, rows, m2)
same(cur, recall.Corpus(rows, m2), "连补 15 代")
ok("连着补 15 代，跟整份重建一样")

# 块变少了 / 变太多：不补，交给整份重建
assert recall.Corpus.patched(old, base[:-1], mat[:-1]) is None, "块变少了要整份重建"
many = [dict(r, text=r["text"] + "x") for r in base]
saved = recall.CORPUS_PATCH_MAX
recall.CORPUS_PATCH_MAX = 100
try:
    assert recall.Corpus.patched(old, many, mat) is None, "变太多要整份重建"
finally:
    recall.CORPUS_PATCH_MAX = saved
ok("块变少了、变的太多：返回 None，整份重建")

# load_corpus：换新语料后，强度视图 / 妹妹范围缓存里拿着旧语料的条目扔掉，别的不动
recall._strength_cache.clear()
recall._own_cache.clear()
other = recall.Corpus(base[:10], mat[:10])
recall._strength_cache[("whale", "a")] = (0, old, None)
recall._strength_cache[("sister", "b")] = (0, other, None)
recall._own_cache["whale"] = (old, None)
recall._own_cache["sister"] = (other, None)
recall._forget_corpus(old)
assert ("whale", "a") not in recall._strength_cache and "whale" not in recall._own_cache, "旧语料的缓存条目该扔"
assert ("sister", "b") in recall._strength_cache and "sister" in recall._own_cache, "别人的缓存不该动"
recall._strength_cache.clear()
recall._own_cache.clear()
ok("换新语料后只扔拿着旧语料的缓存条目")
print("全部通过")
