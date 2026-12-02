"""记小事带时间（2026-11-11）：想起来时说「昨天傍晚 17:42」，话里点了「昨天上午」就按那段时间去取。
全在临时目录里造数据，用假的 embedding（词袋哈希），不连活的服务、不加载真模型、不碰真的脑子。
单独跑：python scripts/test-recall-when.py"""
import hashlib
import json
import os
import shutil
import sys
import tempfile
import time
from datetime import datetime, timedelta
from pathlib import Path

os.environ["BJ_TIME_SKEW_MS"] = "0"          # 本机钟当真实钟，结果不随机器时钟偏差变

import numpy as np  # noqa: E402

BRAIN = Path(__file__).resolve().parent.parent / "brain"
sys.path.insert(0, str(BRAIN))
import bj_time  # noqa: E402
import index as memindex  # noqa: E402
import recall  # noqa: E402

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except Exception:  # noqa: BLE001
    pass

passed = 0


def ok(msg):
    global passed
    passed += 1
    print(f"✅ {msg}")


class FakeModel:
    DIM = 256

    def embed(self, texts, batch_size=16):
        for t in texts:
            v = np.zeros(self.DIM, dtype=np.float32)
            for g in recall.grams(t):
                v[int(hashlib.md5(g.encode("utf-8")).hexdigest(), 16) % self.DIM] += 1.0
            yield v


MODEL = FakeModel()
NOW = time.time()
TODAY = bj_time.bj_dt(NOW).date()
Y = TODAY - timedelta(days=1)


def bj_ts(day, h, m=0):
    return datetime(day.year, day.month, day.day, h, m, tzinfo=bj_time.BJ).timestamp()


# ① 几点算哪一段；带几点的说「昨天傍晚 17:42」，只有日子的、文件修改时间那种照旧只说日子
assert [recall.period_of(h) for h in (3, 6, 9, 12, 15, 18, 22)] == ["凌晨", "早上", "上午", "中午", "下午", "傍晚", "晚上"]
assert recall.when_text(bj_ts(Y, 17, 42), NOW, timed=True) == "昨天傍晚 17:42"
assert recall.when_text(bj_ts(Y, 17, 42), NOW) == "昨天", "没说准确几点的照旧只说日子"
assert recall.when_text(bj_ts(TODAY, 9, 5), NOW, timed=True) == "今天上午 09:05"
midnight = datetime(Y.year, Y.month, Y.day).timestamp()          # index.py 只写日期的存成本机零点
assert recall.when_text(midnight, NOW, timed=True) == "昨天", "只有日期的不编几点"
assert recall.when_text(bj_ts(TODAY - timedelta(days=40), 10), NOW, timed=True) == "1 个月前", "太久以前的只说多久"
assert recall.when_text(bj_ts(TODAY - timedelta(days=3), 21, 0), NOW, timed=True) == "3 天前晚上 21:00"
ok("想起来说「昨天傍晚 17:42」，只有日期的照旧只说日子")

# ② 话里的时段
w = recall.time_window("昨天上午我们干嘛了", NOW)
assert w["day"] == Y and w["period"] == "上午" and w["start"] == bj_ts(Y, 8) and w["end"] == bj_ts(Y, 12), w
w = recall.time_window("昨晚你说的那个", NOW)
assert w["day"] == Y and w["period"] == "晚上", w
w = recall.time_window("前天晚上吃的什么", NOW)
assert w["day"] == TODAY - timedelta(days=2) and w["period"] == "晚上"
assert recall.time_window("大前天", NOW)["day"] == TODAY - timedelta(days=3)
assert recall.time_window("三天前那次", NOW)["day"] == TODAY - timedelta(days=3)
assert recall.time_window("5天前", NOW)["day"] == TODAY - timedelta(days=5)
w = recall.time_window(f"{Y.month}月{Y.day}号夜里", NOW)
assert w["day"] == Y and w["start"] == bj_ts(Y, 21) and w["end"] == bj_ts(Y, 21) + 8 * 3600, "夜里跨到第二天凌晨"
w = recall.time_window("昨天", NOW)
assert w["period"] is None and w["end"] - w["start"] == 86400
for t in ("下午去不去", "好的", "1/2 的概率", "13月40号", ""):
    assert recall.time_window(t, NOW) is None, t
ok("认得「昨天上午」「昨晚」「三天前」「11月10号夜里」，光说「下午」不算")

# ③ 本子标题里写着几点的（qq_brain_write 自动带的北京时间），建索引时连几点一起记；时钟偏差照加回
assert memindex.entry_date_ts("2026/11/06 17:42:10", "答应老大洗碗", 0.0) == datetime(2026, 11, 6, 17, 42, tzinfo=bj_time.BJ).timestamp()
assert memindex.entry_date_ts("2026/11/06 17:42:10", "x", 0.0, skew_ms=3 * 3600e3) == datetime(2026, 11, 6, 17, 42, tzinfo=bj_time.BJ).timestamp() + 3 * 3600
assert memindex.entry_date_ts("2026-11-06 晚上", "x", 0.0) == datetime(2026, 11, 6).timestamp(), "没写几点的照旧是零点"
assert memindex.entry_date_ts("", "- 2026/10/19 08:30 答应妹妹读谱", 0.0) == datetime(2026, 10, 19, 8, 30, tzinfo=bj_time.BJ).timestamp(), "条目开头的日期带几点也认"
assert memindex.entry_date_ts("2026-11-06 25:99", "x", 0.0) == datetime(2026, 11, 6).timestamp(), "不像几点的不认"
ok("本子标题「2026/11/06 17:42:10」连几点一起记，时钟偏差加回")

# ④ 真的想起：临时脑子里放三件昨天的事
TMP = Path(tempfile.mkdtemp(prefix="recall-when-"))
try:
    def wr(rel, text):
        p = TMP / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(text, encoding="utf-8")

    raw = {"root": str(TMP), "dsh": str(TMP / "dsh"), "default": "whale", "novelRoot": "共享/合写", "momDir": "家/妈妈",
           "brains": {"whale": {"name": "小鲸鱼", "aliases": ["小鲸鱼", "whale"], "home": "家/小鲸鱼", "brain": "家/小鲸鱼/脑子",
                                "extraSources": [], "fishMemory": False, "heartRecall": "own"}}}
    memindex._config = memindex.Config(raw)
    WHALE = memindex.get_brain("whale")
    W = "家/小鲸鱼/脑子"
    wr(f"{W}/身份/self.md", "## 我\n- 我是小鲸鱼，喜欢夜里的电台。\n")
    wr(f"{W}/长期/答应过的事.md", f"# 答应过的事\n\n## {Y.year}/{Y.month}/{Y.day} 17:42:10\n\n答应老大给他留一碗排骨莲藕汤，热在灶上。\n")
    wr(f"{W}/笔记/读谱.md", "## 读谱\n- 读谱的时候先看调号和拍号，再数小节。\n")
    rows = [
        {"id": "m1", "at": int(bj_ts(Y, 9, 30) * 1000), "key": "private:111", "them": ["主人：退潮了，礁石滩上全是小螃蟹"], "me": ["我去赶海，捡到一只紫色的海星"], "source": "live"},
        {"id": "m2", "at": int(bj_ts(Y, 21, 10) * 1000), "key": "private:111", "them": ["主人：今晚星星好多"], "me": ["我们在露台数到了北斗七星"], "source": "live"},
    ]
    wr(f"{W}/瞬间/private_111.jsonl", "\n".join(json.dumps(r, ensure_ascii=False) for r in rows) + "\n")
    memindex.build(WHALE, model=MODEL)

    def rc(q, mode="private"):
        return recall.recall(WHALE, q, mode=mode, viewer="private:111", model=MODEL, now=NOW, write_log=False, pressed_prob=0, explain=True)

    r = rc("昨天上午我们干嘛了来着")
    assert r["items"], "点了时段，话题不沾边也能想起那段时间的事"
    top = r["items"][0]
    assert "海星" in top["text"] and "昨天上午" in top["line"], top
    assert not any("北斗" in it["text"] for it in r["items"]), "晚上的那件不在上午"
    assert top["why"].get("when") == recall.W_WHEN
    assert "09:30" in top["label"] and top["line"].count("09:30") == 1, "标签里已有几点，出处后面不重复"
    r = rc("昨晚呢")
    assert r["items"] and "北斗" in r["items"][0]["text"] and "昨天晚上" in r["items"][0]["line"], r["lines"]
    r = rc("昨天上午我们干嘛了来着", mode="group")
    assert not r["items"], "群里不靠时段硬想起（门槛照旧）"
    r = rc("老大那碗排骨莲藕汤还在灶上热着吗")
    soup = [it for it in r["items"] if "莲藕汤" in it["text"]]
    assert soup and "昨天傍晚" in soup[0]["line"], r["lines"]
    assert soup[0]["line"].count("17:42") == 1
    r = rc("昨天呢")
    assert r["items"] and all(("海星" in it["text"]) or ("北斗" in it["text"]) or ("莲藕汤" in it["text"]) for it in r["items"]), "光问「昨天呢」：想起昨天的事"
    r = rc("今天我去菜地拔草了，萝卜长得不错，昨天下雨")
    assert not r["items"], "说到昨天但有自己的话题：不把昨天的事硬翻出来"
    r0 = rc("调号和拍号怎么看")
    r1 = rc("昨天调号和拍号怎么看")
    assert [it["id"] for it in r0["items"]] == [it["id"] for it in r1["items"]], "日子对不上的不加分，照旧"
    ok("私聊「昨天上午」想起赶海、「昨晚」想起星星；群里不硬想；本子条目说「昨天傍晚」")
finally:
    shutil.rmtree(TMP, ignore_errors=True)

print(f"\n{passed} 组全过")
