"""孤立代理字符（2026-11-07）：花体字被按 UTF-16 截断后留下半个字符（\\ud835），写进瞬间。向量模型和 utf-8 编码都不收，
姐姐的索引算完几百块才失败、不落库、又从头算，记忆库同步也跟着失败。全在临时目录里造假脑子、用假的 embedding，
不碰真的脑子和真的服务。核对：坏块照常进索引只丢那半个字符，完整的花体字和 emoji 不动，块号不变；记忆库解析事件不再崩。
单独跑：python scripts/test-brain-surrogate.py"""
import json
import shutil
import sqlite3
import sys
import tempfile
from pathlib import Path

import numpy as np

sys.stdout.reconfigure(encoding="utf-8")
BRAIN = Path(__file__).resolve().parent.parent / "brain"
sys.path.insert(0, str(BRAIN))
import index as memindex  # noqa: E402
import recall as brain_recall  # noqa: E402
import store as brain_store  # noqa: E402


class StrictModel:
    """跟真模型一样：文字里有孤立代理字符就报 TypeError。"""

    def embed(self, texts, batch_size=16):
        for t in texts:
            try:
                t.encode("utf-8")
            except UnicodeEncodeError as exc:
                raise TypeError("TextEncodeInput must be Union[TextInputSequence, Tuple[InputSequence, InputSequence]]") from exc
            yield np.ones(64, dtype=np.float32)


TMP = Path(tempfile.mkdtemp(prefix="brain-surrogate-test-"))
memindex._config = memindex.Config({
    "root": str(TMP), "dsh": str(TMP / "dsh"), "default": "whale", "novelRoot": "共享/合写", "momDir": "家/妈妈",
    "brains": {"whale": {"name": "小鲸鱼", "aliases": ["whale"], "home": "家/小鲸鱼", "brain": "家/小鲸鱼/脑子",
                         "extraSources": [], "fishMemory": False}},
})
WHALE = memindex.get_brain("whale")
passed = 0


def ok(msg):
    global passed
    passed += 1
    print(f"✅ {msg}")


def encodable(value):
    json.dumps(value, ensure_ascii=False).encode("utf-8")
    return True


# 磁盘上的样子就是 JSON.stringify 写出来的 \ud835 转义，文件本身是合法 UTF-8
MOMENTS = WHALE.moments / "group_1.jsonl"
MOMENTS.parent.mkdir(parents=True, exist_ok=True)
BAD_LINE = '{"id":"aaaaaaaa01","at":1794056468000,"them":["群友：𝓵𝓸\\ud835…"],"me":["你好，这段是她自己说的话，写长一点才够得上自己那一侧的筛选门槛，再多写几个字保险\\ud83d…"],"felt":"😀好"}'
GOOD_LINE = '{"id":"aaaaaaaa02","at":1794056468000,"them":["群友：𝓵𝓸𝓿𝓮 😀"],"me":["嗯"]}'
MOMENTS.write_text(BAD_LINE + "\n" + GOOD_LINE + "\n", encoding="utf-8", newline="\n")

try:
    assert memindex.strip_surrogates("a\ud835b") == "ab"
    assert memindex.strip_surrogates("𝓵😀") == "𝓵😀"
    assert memindex.strip_surrogates({"k": ["\udc00x", 1, None], "n": 2.5}) == {"k": ["x", 1, None], "n": 2.5}
    ok("strip_surrogates 只去孤立的半个字符，完整字符和非文字不动，字典列表都能进去")

    rows = memindex.collect_rows(WHALE)
    assert len(rows) == 2 and encodable(rows)
    by_id = {r["meta"]["epId"]: r for r in rows}
    assert "𝓵𝓸…" in by_id["aaaaaaaa01"]["text"] and "\ud835" not in by_id["aaaaaaaa01"]["text"]
    assert "𝓵𝓸𝓿𝓮 😀" in by_id["aaaaaaaa02"]["text"]
    assert encodable(by_id["aaaaaaaa01"]["meta"]) and "保险…" in by_id["aaaaaaaa01"]["meta"]["brief"]
    ok("切块：坏块保留、丢掉半个字符，meta 里的摘要也干净，好块一字不动")

    assert memindex.build(WHALE, model=StrictModel()) == 2
    conn = sqlite3.connect(WHALE.db)
    assert conn.execute("SELECT count(*) FROM chunks").fetchone()[0] == 2
    conn.close()
    ok("重建：向量模型不再报错，两块都写进库")

    events = list(brain_store.parse_moments(MOMENTS))
    assert len(events) == 2 and encodable([e for e in events if isinstance(e, dict)])
    ok("记忆库：解析瞬间事件不再报 UnicodeEncodeError")

    own = brain_recall._own_moments(WHALE)
    assert own and encodable(own)
    ok("她自己那一侧的瞬间也干净")
finally:
    shutil.rmtree(TMP, ignore_errors=True)

print(f"\n{passed} 项全部通过")
