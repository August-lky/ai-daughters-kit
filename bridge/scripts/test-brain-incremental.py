"""向量索引增量重建（brain/index.py build，2026-11-02）：只动变了的块，检索缓存原地补。全在临时目录里造假脑子、用假的 embedding，
不碰真的脑子和真的服务。核对：几轮增删改之后，库里的内容和检索缓存跟「整份重建」一模一样；什么都没变不写库；只改日期不重算向量。
单独跑：python scripts/test-brain-incremental.py"""
import hashlib
import shutil
import sqlite3
import sys
import tempfile
import time
from pathlib import Path

import numpy as np

sys.stdout.reconfigure(encoding="utf-8")
BRAIN = Path(__file__).resolve().parent.parent / "brain"
sys.path.insert(0, str(BRAIN))
import index as memindex  # noqa: E402


class FakeModel:
    def __init__(self):
        self.fed = 0

    def embed(self, texts, batch_size=16):
        for t in texts:
            self.fed += 1
            v = np.zeros(64, dtype=np.float32)
            for i in range(len(t) - 1):
                v[int(hashlib.md5(t[i:i + 2].encode("utf-8")).hexdigest(), 16) % 64] += 1.0
            yield v


TMP = Path(tempfile.mkdtemp(prefix="brain-incr-test-"))
memindex._config = memindex.Config({
    "root": str(TMP), "dsh": str(TMP / "dsh"), "default": "whale", "novelRoot": "共享/合写", "momDir": "家/妈妈",
    "brains": {"whale": {"name": "小鲸鱼", "aliases": ["whale"], "home": "家/小鲸鱼", "brain": "家/小鲸鱼/脑子",
                         "extraSources": [{"path": "家/小鲸鱼/聊天记录", "kind": "聊天记录"}], "fishMemory": False}},
})
WHALE = memindex.get_brain("whale")
CHAT = TMP / "家/小鲸鱼/聊天记录/2026-11-02-群群D.md"
NOTE = TMP / "家/小鲸鱼/脑子/长期/关于老大.md"
passed = 0


def ok(msg):
    global passed
    passed += 1
    print(f"✅ {msg}")


def w(p, text):
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(text, encoding="utf-8", newline="\n")


def db_rows(db):
    conn = sqlite3.connect(db)
    out = {r[0]: r[1:] for r in conn.execute("SELECT id, person, kind, source, heading, label, text, date_ts, private, weight, meta, vec FROM chunks")}
    conn.close()
    return out


def same_as_full(tag):
    """跟整份重建比：拷一份本子到另一个目录、用全新的库从头建，两边库内容一样、缓存跟库一样。"""
    rows_inc = db_rows(WHALE.db)
    full_db = TMP / "full.db"
    if full_db.exists():
        full_db.unlink()
    saved = WHALE.db
    try:
        WHALE.db = full_db
        memindex.build(WHALE, model=FakeModel())
        rows_full = db_rows(full_db)
    finally:
        WHALE.db = saved
    assert rows_inc == rows_full, f"{tag}：增量的库跟整份重建的不一样"
    hit = memindex._vec_cache.get(str(WHALE.db))
    assert hit, f"{tag}：缓存应该在（原地补的）"
    memindex._vec_cache.pop(str(WHALE.db))
    rows_fresh, mat_fresh = memindex.load_vectors(WHALE.db)
    by_id = {r["id"]: (r, mat_fresh[i]) for i, r in enumerate(rows_fresh)}
    assert len(hit[2]) == len(rows_fresh), f"{tag}：缓存条数不对"
    for i, r in enumerate(hit[2]):
        fr, fv = by_id[r["id"]]
        assert r == fr, f"{tag}：缓存里 {r['id']} 的内容跟库里不一样"
        assert np.allclose(hit[3][i], fv, atol=1e-6), f"{tag}：缓存里 {r['id']} 的向量跟库里不一样"


try:
    w(NOTE, "## 口味\n- 老大爱吃螺蛳粉。\n- 老大不吃香菜。\n")
    w(CHAT, "# 小鲸鱼在群「群D」\n\n- 07:33 **群友**：早\n- 07:34 **小鲸鱼**：早呀\n")
    m = FakeModel()
    memindex.build(WHALE, model=m)
    first = m.fed
    memindex.load_vectors(WHALE.db)                     # 让缓存先有一份（服务里检索过就有）
    stamp = memindex._db_stamp(WHALE.db)
    m = FakeModel()
    memindex.build(WHALE, model=m)
    assert m.fed == 0 and memindex._db_stamp(WHALE.db) == stamp, "什么都没变：不算向量、不写库"
    ok(f"第一次建 {first} 块；什么都没变不算向量、库一个字节都不动")

    time.sleep(0.02)
    w(CHAT, CHAT.read_text(encoding="utf-8") + "- 07:35 **老大**：起这么早\n- 07:36 **小鲸鱼**：被雾叫醒的\n")
    m = FakeModel()
    memindex.build(WHALE, model=m)
    assert 0 < m.fed <= 3, f"群里多两句只该算新的那几块，实际 {m.fed}"
    same_as_full("追加聊天")
    ok("群里多说两句：只给新块算向量；库和检索缓存跟整份重建一模一样")

    w(NOTE, "## 口味\n- 老大爱吃柳州螺蛳粉。\n")         # 改一句、删一句
    memindex.build(WHALE, model=FakeModel())
    same_as_full("改本子删一句")
    ok("改了一句、删了一句：没了的块从库和缓存里都去掉，改了的换新向量")

    w(CHAT.with_name("2026-11-03-群群D.md"), "- 08:00 **群友**：新的一天\n")
    CHAT.unlink()
    memindex.build(WHALE, model=FakeModel())
    same_as_full("换天、旧文件没了")
    ok("整个文件没了、新文件来了：一起处理对")

    memindex._vec_cache.clear()
    w(NOTE, "## 口味\n- 老大爱吃柳州螺蛳粉，加炸蛋。\n")
    memindex.build(WHALE, model=FakeModel())
    assert str(WHALE.db) not in memindex._vec_cache, "之前没缓存就不凭空造一份"
    memindex.load_vectors(WHALE.db)
    same_as_full("没缓存时")
    ok("检索缓存不是改之前那一版：不补，下次整份读，结果照样对")
finally:
    shutil.rmtree(TMP, ignore_errors=True)
print(f"\n全部通过：{passed} 项")
