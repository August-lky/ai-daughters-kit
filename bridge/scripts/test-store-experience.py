"""2026-11-26 经历进库（brain/store.py make_parse_experiences / parse_exp_offered）：临时文件，不碰真库。
经历只收内容版本（add / update / merge），at 是那件事发生的北京钟点折成本机毫秒；递过的只进 exp_offer，不算想起。"""
import json
import sys
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "brain"))
import store  # noqa: E402

BJ = timezone(timedelta(hours=8))
tmp = Path(tempfile.mkdtemp(prefix="store-exp-"))
f = tmp / "经历.jsonl"
item = {"id": "e_1", "v": 1, "summary": "跟姐姐下棋又输了", "times": ["2026-11-21 15:00"], "refs": [{"file": "a.md", "line": 1}], "who": ["姐姐"], "weight": 40}
rows = [
    {"at": 1, "op": "add", "id": "e_1", "v": 1, "item": item},
    {"at": 2, "op": "scene", "id": "e_1", "v": 1, "item": {**item, "scene": "s_1"}},
    {"at": 3, "op": "shared", "id": "e_1", "v": 1, "item": {**item, "sharedId": "x"}},
    {"at": 4, "op": "update", "id": "e_1", "v": 2, "item": {**item, "v": 2, "summary": "跟姐姐下棋又输了，碗我洗"}},
]
f.write_text("\n".join(json.dumps(r, ensure_ascii=False) for r in rows) + "\nnot json\n", encoding="utf-8")
skew = 3 * 3600 * 1000
evs = list(store.make_parse_experiences(skew)(f))
assert [e["meta"]["op"] for e in evs] == ["add", "update"], "只收内容版本"
want = int(datetime(2026, 11, 21, 15, 0, tzinfo=BJ).timestamp() * 1000) + skew
assert all(e["at"] == want for e in evs), "at 是那件事发生的时候（本机毫秒）"
assert evs[1]["text"] == "跟姐姐下棋又输了，碗我洗" and evs[0]["kind"] == "experience"
assert len({e["dedup"] for e in evs}) == 2
for e in evs:
    store.normalize_event({**e, "owner": "whale", "source": "x"}, strict_at=True)
print("ok 经历：只收内容版本，at 按经历的时候，能入库")

g = tmp / "想起经历.jsonl"
g.write_text(json.dumps({"at": 1795700000000, "ids": ["e_1", "e_2"], "ownerPrivate": True}) + "\n" + json.dumps({"at": 1795700000001, "ids": []}) + "\n", encoding="utf-8")
offs = list(store.parse_exp_offered(g))
assert len(offs) == 1 and offs[0]["kind"] == "exp_offer" and offs[0]["meta"]["ids"] == ["e_1", "e_2"]
store.normalize_event({**offs[0], "owner": "whale", "source": "x"}, strict_at=True)
print("ok 递过的：进 exp_offer，空的不收")
print("经历进库：2 组全过")
