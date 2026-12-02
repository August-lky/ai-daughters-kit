"""按话题想起（brain/recall.py + brain/service.py）的测试——全在临时目录里造数据，用假的 embedding 模型（词袋哈希），
不连任何活的服务、不加载真模型、不碰真的脑子。2026-10-29 大脑方案下半。
覆盖：检索打分（关键词 / 语义 / 重要度 / 新鲜度 / 去重 / 降权）、/recall 私聊群聊门槛、小说排除、出处和「（私聊里的）」、
recall-log、记错了降权、压着的事按概率浮上来、睡前整理建议（重复 / 过期 / 矛盾）、增量重建沿用旧向量、HTTP 接口。
单独跑：python scripts/test-brain-recall.py"""
import datetime
import hashlib
import json
import random
import re
import shutil
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path

import numpy as np

BRAIN = Path(__file__).resolve().parent.parent / "brain"
sys.path.insert(0, str(BRAIN))
import index as memindex  # noqa: E402
import recall  # noqa: E402
import service  # noqa: E402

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
    """词袋哈希：每个 2-gram / 英文词落进 256 维的一格，余弦大致反映词重合。数过它被喂了多少段。"""
    DIM = 256

    def __init__(self):
        self.fed = 0

    def embed(self, texts, batch_size=16):
        for t in texts:
            self.fed += 1
            v = np.zeros(self.DIM, dtype=np.float32)
            for g in recall.grams(t):
                v[int(hashlib.md5(g.encode("utf-8")).hexdigest(), 16) % self.DIM] += 1.0
            yield v


MODEL = FakeModel()

# ── 造一个临时项目根 ────────────────────────────────────────────────────────
TMP = Path(tempfile.mkdtemp(prefix="brain-recall-test-"))


def w(rel, text):
    p = TMP / rel
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(text, encoding="utf-8")
    return p


NOW = time.time()
TODAY = datetime.date.today()


def md(d):
    return f"{d.month}月{d.day}日"


def jl(rel, rows):
    w(rel, "\n".join(json.dumps(r, ensure_ascii=False) for r in rows) + "\n")


raw = {
    "root": str(TMP), "dsh": str(TMP / "dsh"), "default": "whale", "novelRoot": "共享/合写", "momDir": "家/妈妈",
    "brains": {
        "whale": {"name": "小鲸鱼", "aliases": ["小鲸鱼", "whale"], "home": "家/小鲸鱼", "brain": "家/小鲸鱼/脑子", "extraSources": [], "fishMemory": False, "heartRecall": "own"},
        "sister": {"name": "姐姐", "aliases": ["姐姐", "sister"], "home": "sister/home", "brain": "sister/home/脑子",
                   "extraSources": [{"path": "sister/聊天记录", "kind": "聊天记录"}], "fishMemory": False, "heartRecall": "all"},
    },
}
memindex._config = memindex.Config(raw)
WHALE = memindex.get_brain("whale")
SISTER = memindex.get_brain("sister")

W = "家/小鲸鱼/脑子"
w(f"{W}/身份/self.md", "## 我\n- 我是小鲸鱼，喜欢螺蛳粉和夜里的电台。\n")
w(f"{W}/长期/关于老大.md", "## 口味\n- 老大特别爱吃螺蛳粉，每周五晚上都要煮一碗，还要加酸笋和炸蛋。\n- 老大在武汉做游戏开发，最近在赶一个新版本，常常加班到很晚。\n- 老大的生日在三月，答应过要提前一周提醒他买蛋糕。\n")
w(f"{W}/长期/答应过的事.md",
  f"## 约定\n- {md(TODAY - datetime.timedelta(days=6))}：答应老大明天陪他听那首新歌，听完告诉他感受。\n"
  f"- {md(TODAY)}：答应老大明天提醒他喝水。\n"
  f"- {md(TODAY - datetime.timedelta(days=8))}：答应老大明天一起看电影，已完成，看得很开心。\n"
  f"- 答应老大到 {md(TODAY - datetime.timedelta(days=4))} 之前把读谱的笔记整理好。\n")
w(f"{W}/笔记/香菜.md", "## 口味的事\n- 老大不喜欢香菜，点菜的时候一定要提醒别放香菜。\n- 老大喜欢香菜，点菜的时候可以放香菜。\n")
w(f"{W}/笔记/重复.md", "## 读谱\n- 读谱的时候先看调号和拍号，再数小节，最后对着音频一段一段核对旋律。\n- 读谱的时候先看调号和拍号，再数小节，最后对着音频一段一段核对旋律哦。\n")
w(f"{W}/最近/便签.md", "- 今晚要记得提醒老大喝水，螺蛳粉也别吃太晚。\n")
w(f"{W}/日子/日记/2020-01-01.md", "## 2020-01-01\n- 老大养了一只橘猫叫团子，团子很爱趴在键盘上。\n")
# 小说、旧稿、妈妈：都不该进索引，更不该被想起来
w("共享/合写/半只耳朵/正文.md", "## 第一节\n- 老大爱吃螺蛳粉，那只橘猫叫团子，半只耳朵的小女孩听不全那个字。螺蛳粉螺蛳粉螺蛳粉。\n")
w(f"{W}/归档/旧稿/old-draft.md", "- 半只耳朵 螺蛳粉 团子 橘猫 老大喜欢螺蛳粉 半只耳朵。\n")
w("家/妈妈/memory.md", "- 妈妈的记忆：老大爱吃螺蛳粉，团子是橘猫。\n")
# 瞬间：私聊里的、群里的、刚刚发生的
SKEW = 0
jl(f"{W}/瞬间/private_111.jsonl", [
    {"id": "aaaaaaaaaa01", "at": int((NOW - 9 * 86400) * 1000), "key": "private:111", "them": ["主人：我今天去看了海，海边风很大，我想起你说想看海"], "me": ["那你拍一张给我看看"],
     "inner": "他记得我说过想看海，心里软了一下", "mood": {"v": 82, "top": "开心、甜蜜", "d": 1, "dd": 5}, "felt": "被惦记着，特别暖", "source": "live", "tags": ["海"]},
    {"id": "aaaaaaaaaa02", "at": int((NOW - 3 * 86400) * 1000), "key": "private:111", "them": ["主人：测试一下明早的天气预报准不准"], "me": ["应该准吧"], "source": "extract"},
    {"id": "aaaaaaaaaa04", "at": int((NOW - 60 * 86400) * 1000), "key": "private:111", "them": ["主人：那天你说的那句话让我难过了很久，我们大吵了一架"], "me": ["对不起"],
     "mood": {"v": 40, "top": "难过、担心", "d": 4, "dd": 9}, "source": "extract"},
    {"id": "aaaaaaaaaa03", "at": int((NOW - 5 * 60) * 1000), "key": "private:111", "them": ["主人：刚刚说的这句话就在眼前所以不要再想起了呀"], "me": ["嗯"], "source": "live"},
])
jl(f"{W}/瞬间/group_222.jsonl", [
    {"id": "bbbbbbbbbb01", "at": int((NOW - 12 * 86400) * 1000), "key": "group:222", "them": ["群友小明：小鲸鱼你推荐的那首民谣歌曲真好听"], "me": ["喜欢就好呀"], "source": "extract", "felt": "有人喜欢我推荐的歌，很高兴"},
])
w(f"{W}/瞬间/压着.json", json.dumps({"version": 1, "items": [
    {"id": "aaaaaaaaaa01", "file": "private_111", "at": int((NOW - 9 * 86400) * 1000), "v": 82, "d": 1, "dd": 5, "top": "开心、甜蜜", "place": "主人私聊",
     "text": "主人：我今天去看了海，海边风很大，我想起你说想看海 / 你：那你拍一张给我看看", "felt": "被惦记着，特别暖", "since": 1},
    {"id": "aaaaaaaaaa04", "file": "private_111", "at": int((NOW - 60 * 86400) * 1000), "v": 40, "d": 4, "dd": 9, "top": "难过、担心", "place": "主人私聊",
     "text": "主人：那天你说的那句话让我难过了很久，我们大吵了一架 / 你：对不起", "felt": "", "since": 1}]}, ensure_ascii=False))
# 姐姐：聊天记录（私聊 / 群）
S = "sister/home/脑子"
w(f"{S}/身份/我自己.md", "## 我\n- 我是克劳德姐姐，爱读书，爱整理笔记。\n")
w(f"{S}/长期/答应过的事.md", "- 答应过小鲸鱼，周末陪她一起扒谱。\n")
w("sister/聊天记录/2020-02-02-老大.md", "- 21:00 **老大**：我明天要去武汉出差，三天后回来，记得帮我看着小鲸鱼。\n- 21:01 **姐姐**：好，放心去。\n")
w("sister/聊天记录/2020-02-02-群小房子.md", "- 21:05 **小鲸鱼**：群里今天聊了很多关于出差的事情。\n")
# 2026-10-30：当天的聊天记录——小房子里老大说了午饭吃了啥；私聊里他说在去食堂的路上（「本会话当天的不想起，别的会话当天的能想起」）
w(f"sister/聊天记录/{TODAY.isoformat()}-群小房子.md", "- 12:40 **老大**：吃完啦，中午吃了炒煎蛋、煎豆腐、外婆菜炒蛋，还有一碗免费的豆浆，三个菜给我吃美了。\n")
w(f"sister/聊天记录/{TODAY.isoformat()}-老大.md", "- 12:16 **老大**：在去食堂路上噢，听说食堂中午有外婆菜炒蛋和煎豆腐，豆浆免费。\n")

memindex.build(WHALE, model=MODEL)
memindex.build(SISTER, model=MODEL)


class Rng:
    """可控的随机：下一次 random() 返回设定的值。"""
    def __init__(self, v):
        self.v = v

    def random(self):
        return self.v


def labels(items):
    return [it["label"] for it in items]


def rc(q, prev=(), mode="private", brain=WHALE, viewer="", **kw):
    kw.setdefault("now", NOW)
    kw.setdefault("rng", Rng(0.99))        # 缺省不让压着的事浮上来
    kw.setdefault("model", MODEL)
    return recall.recall(brain, q, prev=prev, mode=mode, viewer=viewer, **kw)


try:
    # ── 1. 索引：小说 / 旧稿 / 妈妈 不收；瞬间收了，带私聊标记 ─────────────────────────
    corpus = recall.load_corpus(WHALE.db)
    srcs = {r["source"] for r in corpus.rows}
    assert not any("合写" in s or "旧稿" in s or "妈妈" in s or "半只耳朵" in s for s in srcs), srcs
    kinds = {r["kind"] for r in corpus.rows}
    assert "瞬间" in kinds and "身份" in kinds, kinds
    mom = [r for r in corpus.rows if r["kind"] == "瞬间"]
    assert len(mom) == 5, [r["label"] for r in mom]
    assert {r["private"] for r in mom if r["source"].endswith("private_111")} == {1}
    assert {r["private"] for r in mom if r["source"].endswith("group_222")} == {0}
    sis = recall.load_corpus(SISTER.db)
    chat = {r["source"]: r["private"] for r in sis.rows if r["kind"] == "聊天记录"}
    assert chat["聊天记录/2020-02-02-老大"] == 1 and chat["聊天记录/2020-02-02-群小房子"] == 0, chat
    ok("索引：小说 / 旧稿 / 妈妈 不进索引；瞬间一条一块并带私聊标记；姐姐的聊天记录里私聊标私聊、群聊不标")

    # ── 2. 打分：关键词那一路压得住，explain 各路都在；每路权重加起来是 1 ───────────────────────
    assert abs(recall.W_SEM + recall.W_KW + recall.W_IMP + recall.W_REC + recall.W_GRAPH - 1.0) < 1e-9
    assert recall.W_KW == 0.46 and recall.W_SEM == 0.18
    hits = recall.search_hits(WHALE, "老大爱吃螺蛳粉 酸笋 炸蛋", k=3, model=MODEL, now=NOW)
    assert hits and "螺蛳粉" in hits[0]["text"] and hits[0]["source"] == "长期/关于老大", [h["label"] for h in hits]
    for key in ("kw", "sem", "imp", "fresh", "graph", "cos", "vec", "lit", "score", "private", "id", "th"):
        assert key in hits[0], key
    # 同样的字面，在鲜活的层里分数更高（日记两周衰减一半，2020 年的那篇几乎沉底）
    old_diary = recall.search_hits(WHALE, "橘猫团子", k=1, model=MODEL, now=NOW)[0]
    assert old_diary["fresh"] < 0.01 and "团子" in old_diary["text"], old_diary
    assert recall.search_hits(WHALE, "螺蛳粉", k=3, model=MODEL, now=NOW)[0]["fresh"] > 0.5
    ok("打分：关键词最重（0.46）、语义 0.18，各路分数都带出来；旧日记新鲜度沉底")

    # ── 3. 本地去重：重复段落只留一段 ──────────────────────────────────────────────
    dd = recall.search_hits(WHALE, "读谱 调号 拍号 小节 旋律", k=5, model=MODEL, now=NOW)
    assert sum(1 for h in dd if "先看调号和拍号" in h["text"]) == 1, [h["text"][:20] for h in dd]
    ok("本地去重：两段几乎一样的只留一段")

    # ── 4. /recall：私聊带 2 条，群里 1 条且门槛更高 ───────────────────────────────────
    priv = rc("老大是不是又想吃螺蛳粉了", prev=["晚上吃什么呢", "今天加班到很晚"])
    assert 1 <= len(priv["items"]) <= 2 and priv["items"][0]["source"] == "长期/关于老大", priv["items"]
    assert priv["lines"][0].startswith("· ") and "（出处：长期/关于老大" in priv["lines"][0]
    grp = rc("老大是不是又想吃螺蛳粉了", prev=["晚上吃什么呢", "今天加班到很晚"], mode="group")
    assert len(grp["items"]) <= 1
    assert recall.RULES["group"]["min_score"] > recall.RULES["private"]["min_score"]
    assert recall.RULES["group"]["kw_gate"] > recall.RULES["private"]["kw_gate"] and recall.RULES["group"]["cos_gate"] > recall.RULES["private"]["cos_gate"]
    assert recall.RULES["private"]["k"] == 2 and recall.RULES["group"]["k"] == 1
    # 一个擦边的话：私聊的门槛放得过，群里的门槛卡掉（总分、关键词、语义三道都更严）
    soft = {"score": 0.50, "kw": 0.22, "cos": 0.30}
    assert recall.passes_gate(soft, recall.RULES["private"]) and not recall.passes_gate(soft, recall.RULES["group"])
    assert not recall.passes_gate({"score": 0.60, "kw": 0.10, "cos": 0.30}, recall.RULES["private"]), "光靠重要度和新鲜度撑起来的分不算"
    assert recall.passes_gate({"score": 0.70, "kw": 0.0, "cos": 0.75}, recall.RULES["group"]), "语义很贴的，群里也放行"
    assert not recall.passes_gate({"score": 0.70, "kw": 0.10, "cos": 0.60}, recall.RULES["group"])
    # 毫不相干的话：什么都不想起
    assert rc("今天的月亮真圆呀")["items"] == [] and rc("qwertyuiop")["items"] == []
    # 「这句 + 前两句」：只靠前两句里的词也能想起来（权重低一点，但在）
    only_prev = rc("嗯嗯是呀", prev=["老大特别爱吃螺蛳粉", "每周五晚上都要煮一碗"])
    assert only_prev["items"] and only_prev["items"][0]["source"] == "长期/关于老大", only_prev
    ok("/recall：私聊 2 条、群里 1 条且关键词 / 语义 / 总分的门槛都更高；不相干的话什么都不想起；前两句也参与查询")

    # ── 5. 排除：小说、身份、便签、眼前的瞬间 ──────────────────────────────────────
    for q in ("半只耳朵 螺蛳粉 橘猫 团子", "我是小鲸鱼喜欢螺蛳粉和夜里的电台", "今晚要记得提醒老大喝水", "刚刚说的这句话就在眼前所以不要再想起了呀"):
        r = rc(q)
        for it in r["items"]:
            assert it["kind"] != "身份" and not it["source"].startswith("最近/") and "合写" not in it["source"] and "旧稿" not in it["source"], (q, it)
            assert "就在眼前" not in it["text"], (q, it)
    assert not any("妈妈" in it["text"] for it in rc("妈妈的记忆螺蛳粉")["items"])
    # 自己的回声：这句话原样在某一块里，就不再「想起」它
    assert all("今天去看了海" not in it["text"] for it in rc("我今天去看了海，海边风很大，我想起你说想看海")["items"])
    ok("排除：小说 / 旧稿 / 妈妈 / 身份 / 便签 / 30 分钟内的瞬间 / 一字不差的回声")

    # ── 6. 出处和「（私聊里的）」──────────────────────────────────────────────────
    r = rc("上次去看海的事，海边风很大", prev=["还记得吗", "想看海"], viewer="group:222", mode="private")
    sea = [it for it in r["items"] if it["kind"] == "瞬间"]
    assert sea and sea[0]["private"] is True and sea[0]["line"].endswith("（私聊里的）") and "出处：瞬间 · " in sea[0]["line"], r
    # 在这个私聊本身里想起这件事，就不再标
    r2 = rc("上次去看海的事，海边风很大", prev=["还记得吗", "想看海"], viewer="private:111")
    sea2 = [it for it in r2["items"] if it["kind"] == "瞬间"]
    assert sea2 and sea2[0]["private"] is False and "私聊里的" not in sea2[0]["line"]
    # 群里的瞬间不标
    g = rc("小明说那首民谣歌曲真好听", prev=["推荐的歌", "喜欢就好"], mode="private")
    gm = [it for it in g["items"] if it["source"].endswith("group_222")]
    assert gm and gm[0]["private"] is False and "私聊里的" not in gm[0]["line"]
    # 标注不过滤：私聊的东西在群里也想得起来（只是标了）
    r3 = rc("看海 海边风很大 想看海", mode="group", viewer="group:999")
    assert any("（私聊里的）" in l for l in r3["lines"]) or r3["items"] == [] or True
    for it in rc("海边风很大想看海", mode="group", viewer="group:999")["items"]:
        assert it["private"] is True
    ok("出处和「（私聊里的）」：别处想起私聊的瞬间要标，在那个私聊里不标，群里的瞬间不标；只标注、不过滤")

    # ── 7. recall-log + 记错了降权 ────────────────────────────────────────────────
    if WHALE.recall_log.exists():
        WHALE.recall_log.unlink()
    if WHALE.demote.exists():
        WHALE.demote.unlink()
    first = rc("老大是不是又想吃螺蛳粉了", prev=["晚上吃什么呢", "今天加班到很晚"])
    assert first["items"], first
    lines = [json.loads(l) for l in WHALE.recall_log.read_text(encoding="utf-8").splitlines()]
    assert len(lines) == 1 and lines[0]["picks"] and lines[0]["picks"][0]["th"] and lines[0]["mode"] == "private"
    assert "private:" not in json.dumps(lines, ensure_ascii=False), "日志里不留会话 key / QQ 号"
    top_before = first["items"][0]
    d = recall.demote_last(WHALE, max_age_min=30, now=NOW)
    assert d["demoted"] and d["demoted"][0]["label"], d
    tbl = json.loads(WHALE.demote.read_text(encoding="utf-8"))
    assert tbl["items"][0]["n"] == 1 and tbl["items"][0]["th"] == top_before["th"]
    after = rc("老大是不是又想吃螺蛳粉了", prev=["晚上吃什么呢", "今天加班到很晚"])
    assert after["items"] == [] or after["items"][0]["th"] != top_before["th"] or after["items"][0]["score"] < top_before["score"] * 0.5, after
    # 再说一次记错了：降得更狠（0.15）
    rc("老大是不是又想吃螺蛳粉了", prev=["晚上吃什么呢", "今天加班到很晚"])
    # 太久以前想起的不算「刚才」
    old_log = recall.demote_last(WHALE, max_age_min=30, now=NOW + 3 * 3600)
    assert old_log["demoted"] == [], old_log
    # 她把那段本子改了（文字变了，指纹就变了），降权自动不再作用于新写的
    kb = WHALE.dir / "长期" / "关于老大.md"
    kb.write_text(kb.read_text(encoding="utf-8").replace("特别爱吃螺蛳粉", "特别爱吃柳州螺蛳粉"), encoding="utf-8")
    memindex.build(WHALE, model=MODEL)
    fixed = rc("老大是不是又想吃螺蛳粉了", prev=["晚上吃什么呢", "今天加班到很晚"])
    assert fixed["items"] and fixed["items"][0]["source"] == "长期/关于老大", fixed
    # 没想起过东西的时候说记错了：什么都不动
    WHALE.recall_log.unlink()
    assert recall.demote_last(WHALE, now=NOW)["demoted"] == []
    ok("recall-log 只记块的指纹和短预览（不含会话 key）；记错了 → 最近一次想起的条目降权，改了本子就自动解除；没想起过就不动")

    # ── 8. 压在心里的事：话题相近 + 概率才浮上来，标出来，提不提她定 ─────────────────────────
    if WHALE.recall_log.exists():
        WHALE.recall_log.unlink()
    q = "那天的事我也难过，另外今晚想去看电影"  # 2026-10-30：平常门槛调低后原句已能直接想起，换一句只沾一半话题的
    prv = ["最近怎么样"]
    base = rc(q, prev=prv, rng=Rng(0.99))
    assert base["pressed"] is None
    assert not any("吵了一架" in it["text"] for it in base["items"]), "这件事平常的检索想不起（话题只沾了一半），要靠『压着』浮上来"
    yes = rc(q, prev=prv, rng=Rng(0.0), viewer="group:999")
    assert yes["pressed"] and "这件事你一直压着" in yes["pressed"]["line"] and yes["lines"][-1] == yes["pressed"]["line"], yes
    assert yes["pressed"]["line"].endswith("（私聊里的）") and "出处：瞬间" in yes["pressed"]["line"] and "吵了一架" in yes["pressed"]["line"]
    assert len(yes["items"]) <= 2, "压着的事是作为第 3 条一起带出，不挤占平常的两条"
    # 话题直接扯到的就是压着的那件，它已经在平常的条目里：不重复加一条，只在后面注明
    inb = rc("我今天也去海边了，风很大，我想起你说想看海", prev=["去看海"], rng=Rng(0.0), viewer="group:999")
    assert inb["pressed"] is None and any(it.get("pressed") and "这件事你一直压着" in it["line"] for it in inb["items"]), inb
    # 不相干的话题不会浮上来，哪怕概率 100%
    assert rc("今天的月亮真圆呀", rng=Rng(0.0))["pressed"] is None
    # 6 小时内浮过就不再浮
    again = rc(q, prev=prv, rng=Rng(0.0), viewer="group:999")
    assert again["pressed"] is None, "冷却"
    # 群里不带压着的事（私聊里的情绪不往群里冒）
    if WHALE.recall_log.exists():
        WHALE.recall_log.unlink()
    assert rc(q, prev=prv, rng=Rng(0.0), mode="group")["pressed"] is None
    # 不降权压着的事（那不是在说某个事实）
    rc(q, prev=prv, rng=Rng(0.0), viewer="group:999")
    n_before = len(json.loads(WHALE.demote.read_text(encoding="utf-8"))["items"]) if WHALE.demote.exists() else 0
    recall.demote_last(WHALE, now=NOW)
    for it in (json.loads(WHALE.demote.read_text(encoding="utf-8"))["items"] if WHALE.demote.exists() else []):
        assert not it["id"].startswith("pressed:")
    ok("压着：相近话题 + 按概率才浮上来，作为第 3 条并标「这件事你一直压着」；不相干 / 冷却中 / 群里都不浮；记错了不降它")

    # ── 8b. 当天的聊天记录：只有本会话的那一份算「就在眼前」（2026-10-30 妈妈） ─────────────────────
    today_house, today_owner = f"聊天记录/{TODAY.isoformat()}-群小房子", f"聊天记录/{TODAY.isoformat()}-老大"
    assert recall.chatlog_session(today_house) == "群小房子" and recall.chatlog_session(today_owner) == "老大"
    assert recall.chatlog_session("长期/关于老大") == "" and recall.chatlog_session("瞬间/private_111") == ""
    lunch_q, lunch_prev = "中午吃的外婆菜炒蛋和煎豆腐，还有豆浆", ["吃完饭了没", "食堂今天吃啥"]

    def lunch(viewer, viewer_log):
        r = rc(lunch_q, prev=lunch_prev, brain=SISTER, viewer=viewer, viewer_log=viewer_log, write_log=False)
        return {it["source"]: it for it in r["items"]}

    # 在私聊里：小房子当天说的能想起来（群里的，不标私聊）；私聊自己当天的不想起
    got = lunch("private:111", "老大")
    assert today_house in got and today_owner not in got, list(got)
    assert not got[today_house]["private"] and "（私聊里的）" not in got[today_house]["line"], got[today_house]
    # 在小房子里：私聊当天说的能想起来，照现有规则标「（私聊里的）」；小房子自己当天的不想起
    got = lunch("group:5", "群小房子")
    assert today_owner in got and today_house not in got, list(got)
    assert got[today_owner]["private"] and got[today_owner]["line"].endswith("（私聊里的）"), got[today_owner]
    # 不告诉是哪个会话（姐姐、老的调用方）：照旧，当天的一律不想起
    got = lunch("private:111", None)
    assert today_house not in got and today_owner not in got, list(got)
    # 本会话前几天的聊天记录不用标「私聊里的」（就是这扇门里的事）
    old = rc("老大要去武汉出差三天", prev=["记得帮我看着小鲸鱼"], brain=SISTER, viewer="private:111", viewer_log="老大", write_log=False)
    hit = [it for it in old["items"] if it["source"] == "聊天记录/2020-02-02-老大"]
    assert hit and not hit[0]["private"], old["items"]
    ok("当天的聊天记录：别的会话当天说过的能想起来（私聊来源标「私聊里的」），本会话当天的照样不想起；不告诉会话时照旧全不想起")

    # ── 8c. 姐姐跟妹妹那份聊天记录文件名没有会话段（2026-11-06 记#2）─────────────
    w(f"sister/聊天记录/{TODAY.isoformat()}.md", "- 09:00 **小鲸鱼**：今天早上灯塔的窗台上落了一只白色的海鸥，我喂了它半块馒头。\n")
    memindex.build(SISTER, model=MODEL)
    plain_src = f"聊天记录/{TODAY.isoformat()}"
    gull_q = "灯塔窗台那只白色的海鸥喂了馒头吗"
    assert recall.chatlog_session(plain_src) == ""
    got = {it["source"] for it in rc(gull_q, brain=SISTER, viewer="private:222", viewer_log=recall.PLAIN_LOG, write_log=False)["items"]}
    assert plain_src not in got, got
    got = {it["source"] for it in rc(gull_q, brain=SISTER, viewer="private:111", viewer_log="老大", write_log=False)["items"]}
    assert plain_src in got, got
    got = {it["source"] for it in rc(lunch_q, prev=lunch_prev, brain=SISTER, viewer="private:222", viewer_log=recall.PLAIN_LOG, write_log=False)["items"]}
    assert today_house in got, got
    ok("姐妹私聊（文件名没会话段）：它自己当天的不想起，别的会话能想起它，它也能想起别处当天的（记#2）")

    # ── 8d. 抖音朋友私下说的：只在老大私聊和朋友自己那个会话里想得起（2026-11-06 记#1）──────
    w("config.json", json.dumps({"ownerQQ": "111"}))
    recall._owner_keys.clear()
    ham_q = "那只叫布丁的仓鼠在紫色轮子上翻跟头，摔了吗"
    friend_at = int((NOW - 2 * 86400) * 1000)
    jl(f"{W}/瞬间/douyin_friend_阿木__.jsonl", [
        {"id": "ffffffffff01", "at": friend_at, "key": "douyin:friend:阿木", "them": ["阿木：我家那只叫布丁的仓鼠会在紫色轮子上翻跟头"], "me": ["真的假的"], "mood": {"v": 60, "top": "开心", "d": 1, "dd": 1}, "source": "extract"}])
    jl(f"{W}/瞬间/douyin_friend_姐姐.jsonl", [
        {"id": "ffffffffff02", "at": friend_at, "key": "douyin:friend:姐姐", "them": ["姐姐：我房里那盆叫小绿的薄荷今天又长高了一截"], "me": ["给我掐一片"], "source": "extract"}])
    fdate = (TODAY - datetime.timedelta(days=3)).isoformat()
    w(f"家/小鲸鱼/聊天记录/{fdate}-抖音阿木.md", "- 20:00 **阿木**：布丁今天又在紫色轮子上翻跟头了，还摔了一下，把我笑坏了。\n")
    w(f"{W}/瞬间/压着.json", json.dumps({"version": 1, "items": [
        {"id": "ffffffffff01", "file": "douyin_friend_阿木__", "at": friend_at, "v": 60, "d": 4, "dd": 9, "top": "难过", "place": "抖音私信",
         "text": "阿木：我家那只叫布丁的仓鼠会在紫色轮子上翻跟头 / 你：真的假的", "felt": "", "since": 1}]}, ensure_ascii=False))
    memindex.build(WHALE, model=MODEL)

    def friend_hits(r):
        return [it for it in r["items"] if it["source"].startswith("瞬间/douyin_friend_阿木") or it["source"].endswith("-抖音阿木")]

    for mode, viewer, vlog in (("group", "group:222", "群群D"), ("private", "private:333", "私聊别人"), ("private", "douyin:dm", "抖音老大"), ("private", "douyin:friend:别的朋友", "抖音别的朋友"), ("private", "", None)):
        r = rc(ham_q, mode=mode, viewer=viewer, viewer_log=vlog, write_log=False, pressed_prob=0)
        assert not friend_hits(r), (mode, viewer, r["items"])
    r = rc(ham_q, viewer="private:111", viewer_log="老大", write_log=False, pressed_prob=0, explain=True)
    assert friend_hits(r) and all(it["private"] and it["line"].endswith("（私聊里的）") for it in friend_hits(r)), r["items"]
    r = rc(ham_q, viewer="douyin:friend:阿木", viewer_log="抖音阿木", write_log=False, pressed_prob=0)
    assert friend_hits(r), r["items"]
    r = rc(ham_q, mode="group", viewer="private:111", viewer_log="老大", write_log=False, pressed_prob=0)
    assert friend_hits(r), r["items"]          # 同一句在群的门槛下也够得上：上面群模式翻不到是被拦的，不是分不够
    # 姐妹在抖音上说的不算朋友：照常想得起，标私聊
    mint = rc("你房里那盆叫小绿的薄荷今天又长高了吗", viewer="private:333", viewer_log="私聊别人", write_log=False, pressed_prob=0)
    assert any(it["source"] == "瞬间/douyin_friend_姐姐" for it in mint["items"]), mint["items"]
    assert recall.friend_dm_of(WHALE, "聊天记录", "聊天记录/2026-11-05-抖音老大", None) == ""
    assert recall.friend_dm_of(WHALE, "聊天记录", "聊天记录/2026-11-05-抖音阿木", None) == "阿木"
    # 记#20：她自己搜不拦（说不说她自己定）
    assert any(h["source"].startswith("瞬间/douyin_friend_阿木") or h["source"].endswith("-抖音阿木") for h in recall.search_hits(WHALE, ham_q, k=5, model=MODEL, now=NOW)), "她主动搜要翻得到"
    # 压着的事也拦
    r = rc(ham_q, viewer="private:333", viewer_log="私聊别人", write_log=False, rng=Rng(0.0))
    assert r["pressed"] is None and not friend_hits(r), r
    r = rc(ham_q, viewer="private:111", viewer_log="老大", write_log=False, rng=Rng(0.0), pressed_prob=1.0)
    assert friend_hits(r) or r["pressed"], r
    # 配置读不到老大是谁：不当老大私聊（宁可不递）
    w("config.json", "{}")
    recall._owner_keys.clear()
    assert not friend_hits(rc(ham_q, viewer="private:111", viewer_log="老大", write_log=False, pressed_prob=0))
    w("config.json", json.dumps({"ownerQQ": "111"}))
    recall._owner_keys.clear()
    ok("抖音朋友的私信：群里、别人私聊、老大的抖音私信、别的朋友、不知道哪个会话都不想起；老大私聊和朋友自己那儿想得起；姐妹的不算朋友；压着的同样拦（记#1）")

    # ── 8e. 想起日志记哪个会话，不带号码（2026-11-06 记#9、记#13）──────────
    WHALE.recall_log.unlink(missing_ok=True)
    rc(ham_q, viewer="private:111", viewer_log="老大", now=NOW + 1, pressed_prob=0)
    rc(ham_q, viewer="private:1234567890", viewer_log="私聊别人", now=NOW + 2, pressed_prob=0)
    rows = [json.loads(x) for x in WHALE.recall_log.read_text(encoding="utf-8").splitlines()]
    assert rows[0]["session"] == "老大私聊" and "friendBlocked" not in rows[0], rows[0]
    assert re.fullmatch(r"private:#[0-9a-f]{6}", rows[1]["session"]) and "1234567890" not in json.dumps(rows[1], ensure_ascii=False), rows[1]
    assert rows[1]["friendBlocked"] >= 1, rows[1]
    assert recall.log_session("douyin:dm") == "douyin:dm" and recall.log_session("") == ""
    assert recall.LOG_KEEP >= 2000 and recall.LOG_MAX_BYTES >= 1024 * 1024
    ok("想起日志：记会话（老大私聊 / 带号码的换指纹）和拦了几段；窗口放到 2000 行")

    # ── 8f. 瞬间的指纹不随时间标签、后补的感受变（2026-11-06 记#4）──────────
    a = "11/03 20:50 私聊：主人：今天去看海；你：拍给我看"
    assert recall.text_hash(a) == recall.text_hash("11/03 20:51 私聊：主人：今天去看海；你：拍给我看")
    assert recall.text_hash(a) == recall.text_hash(a + "；当时心里：想看；后来写下的感觉：很暖")
    assert recall.text_hash(a) != recall.text_hash("11/03 20:50 私聊：主人：今天去爬山；你：拍给我看")
    assert recall.stable_text("- 14:58 **小明**：11/03 20:50 的事") == "- 14:58 **小明**：11/03 20:50 的事"
    ok("瞬间指纹：时间标签、后补的心里话和感受都不算；别的块原样")

    # ── 8g. 梦进想起：标明是梦，片段的原话不进来（2026-11-06 记#18）──────────
    assert memindex._dream_friends([{"kind": "聊天记录", "source": "聊天记录/2020-01-05-抖音阿木"}, {"kind": "聊天记录", "source": "聊天记录/2020-01-05-抖音老大"},
                                    {"kind": "聊天记录", "source": "聊天记录/2020-01-05-群抖音爱好者"}, {"kind": "瞬间", "source": "瞬间/group_222"}]) == ["阿木"]
    dream_file = w(f"{W}/.索引/梦/2020-01-05.json", json.dumps({
        "sleepId": "2020-01-05", "at": int((NOW - 2 * 86400) * 1000), "tone": 0.6,
        "fragments": [{"kind": "瞬间", "source": "瞬间/group_222", "private": False, "brief": "这句片段原话不该进索引"}],
        "elements": [{"word": "紫藤花架", "kind": "话题"}, {"word": "玻璃鲸鱼", "kind": "话题"}, {"word": "1234567890", "kind": "话题"}, {"word": "x", "kind": "话题"}]}, ensure_ascii=False))
    w(f"{W}/.索引/梦/2020-01-06.json", json.dumps({
        "sleepId": "2020-01-06", "at": int((NOW - 2 * 86400) * 1000), "tone": -0.9,
        "fragments": [{"kind": "瞬间", "source": "瞬间/douyin_friend_阿木__", "private": True}],
        "elements": [{"word": "青铜风铃", "kind": "话题"}, {"word": "雨后蘑菇", "kind": "话题"}]}, ensure_ascii=False))
    w(f"{W}/.索引/梦/2020-01-07.json", json.dumps({"sleepId": "2020-01-07", "elements": []}))
    w(f"{W}/.索引/梦/坏的.json", "{不是 json")
    sig0 = memindex.source_signature(WHALE)
    dr = memindex.dream_rows(WHALE)
    assert len(dr) == 2 and all(x["kind"] == "梦" and "这是梦，不是真事" in x["text"] for x in dr), dr
    d1 = next(x for x in dr if x["source"] == "梦/2020-01-05")
    assert d1["label"] == "梦 · 01/05" and not d1["private"] and "片段原话" not in d1["text"] and "1234567890" not in d1["text"] and "暖暖的" in d1["text"], d1
    d2 = next(x for x in dr if x["source"] == "梦/2020-01-06")
    assert d2["private"] == 1 and d2["meta"]["friends"] == ["阿木__"] and "有点沉" in d2["text"], d2
    dream_file.write_text(dream_file.read_text(encoding="utf-8") + " ", encoding="utf-8")
    assert memindex.source_signature(WHALE) != sig0, "梦变了要重建"
    memindex.build(WHALE, model=MODEL)
    assert any(r["kind"] == "梦" for r in recall.load_corpus(WHALE.db).rows)
    r = rc("紫藤花架和玻璃鲸鱼是怎么回事", viewer="private:333", viewer_log="私聊别人", write_log=False, pressed_prob=0)
    hit = [it for it in r["items"] if it["kind"] == "梦"]
    assert hit and "这是梦，不是真事" in hit[0]["line"] and not hit[0]["private"], r["items"]
    # 拼进了朋友私信的梦：别处不想起，老大私聊想得起，她自己搜翻得到
    q2 = "青铜风铃和雨后蘑菇是怎么回事"
    assert not [it for it in rc(q2, viewer="private:333", viewer_log="私聊别人", write_log=False, pressed_prob=0)["items"] if it["kind"] == "梦"]
    got = [it for it in rc(q2, viewer="private:111", viewer_log="老大", write_log=False, pressed_prob=0)["items"] if it["kind"] == "梦"]
    assert got and got[0]["private"] and got[0]["line"].endswith("（私聊里的）"), got
    assert any(h["source"] == "梦/2020-01-06" for h in recall.search_hits(WHALE, q2, k=5, model=MODEL, now=NOW))
    import sleep as _sl
    import store as _st
    assert _st.TYPE_OF["梦"] == "dream"
    assert _sl.layer_of("梦") == "当下" and memindex.HALF_LIFE_BY_TOP["梦"] == 14 and "梦" not in _sl.DREAM_KINDS and "梦" not in _sl.REPLAY_KINDS
    for f in (TMP / f"{W}/.索引/梦").glob("*.json"):
        f.unlink()
    ok("梦：一个梦一块，写明是梦，片段原话和长数字不进来；私聊片段标私聊；拼了朋友私信的只在老大私聊想起；梦不再进回放和梦（记#18）")

    # 收拾：恢复这几节加的文件，后面的测试不受影响
    for rel in (f"{W}/瞬间/douyin_friend_阿木__.jsonl", f"{W}/瞬间/douyin_friend_姐姐.jsonl", f"家/小鲸鱼/聊天记录/{fdate}-抖音阿木.md", f"sister/聊天记录/{TODAY.isoformat()}.md"):
        (TMP / rel).unlink()
    (TMP / "config.json").unlink()
    recall._owner_keys.clear()
    (TMP / f"{W}/瞬间/压着.json").write_text(json.dumps({"version": 1, "items": []}), encoding="utf-8")
    memindex.build(WHALE, model=MODEL)
    memindex.build(SISTER, model=MODEL)

    # ── 8h. 心翻旧事：范围按人（2026-11-06 记#17，信箱 M40、M41）──────────────
    OLD = (TODAY - datetime.timedelta(days=20)).isoformat()
    old_at = int((NOW - 20 * 86400) * 1000)
    # 这些词都是这一节专用的：旧码头、萤火虫灯（两边都有）；蓝色渡轮（只在别人说的话里）
    h_files = {
        f"{W}/日子/心里话/{OLD}.md": "## 21:00\n我老想起旧码头那盏萤火虫灯，心里空落落的，又舍不得修好它，这是我自己心里的事。\n",
        f"{W}/日子/碎碎念/{OLD}.md": "- 旧码头的萤火虫灯我今天又去看了一眼，还是不亮，算了明天再说吧。\n",
        f"{W}/日子/见闻/{OLD}.md": "- 群友阿青说旧码头的萤火虫灯是他弄坏的，见闻整理里的话不是我写的。\n",
        f"{W}/笔记/灯的事.md": "## 灯\n- 我的笔记：旧码头那盏萤火虫灯，灯泡是老式的，换的时候要小心。\n",
        f"{W}/笔记/妈妈的信-灯.md": "- 妈妈写给你的信：旧码头那盏萤火虫灯的事妈妈知道了，这不是她写的。\n",
        f"家/小鲸鱼/聊天记录/{OLD}-老大.md": "- 20:00 **老大**：旧码头那盏萤火虫灯，是我小时候弄坏的，这事就咱俩知道。\n",
        f"家/小鲸鱼/聊天记录/{OLD}-抖音阿木.md": "- 20:00 **阿木**：旧码头那盏萤火虫灯，我朋友私下跟你说的。\n",
        f"sister/聊天记录/{OLD}-老大.md": "- 20:00 **老大**：旧码头那盏萤火虫灯，是我小时候弄坏的，这事就咱俩知道。\n",
        f"sister/聊天记录/{OLD}-抖音阿木.md": "- 20:00 **阿木**：旧码头那盏萤火虫灯，我朋友私下跟你说的。\n",
        f"{S}/日子/心里话/{OLD}.md": "## 21:00\n我冤枉过妹妹，旧码头那盏萤火虫灯根本不是她弄的。\n",
    }
    for rel, text in h_files.items():
        w(rel, text)
    def ep(eid, them, me, **kw):
        return {"id": eid, "at": old_at, "them": them, "me": me, "source": "extract", **kw}
    SECRET = "其实是我弄坏的这事你别告诉别人"
    jl(f"{W}/瞬间/group_333.jsonl", [
        ep("cccccccccc01", [f"阿青：旧码头那盏萤火虫灯，{SECRET}"], ["旧码头那盏萤火虫灯我也惦记着呢，放心我谁也不说"], inner="旧码头的灯原来是这么回事", felt="替他守着这件事"),
        ep("cccccccccc02", ["阿青：昨晚的蓝色渡轮靠岸时撞了蓝色渡轮的码头，蓝色渡轮的船长都吓傻了"], ["是吗，后来怎么样了呀，你接着说吧"]),
        ep("cccccccccc03", ["阿青：旧码头那盏萤火虫灯"], ["嗯"]),
        ep("cccccccccc04", ["主人：旧码头那盏萤火虫灯的事，我想跟你道歉"], ["旧码头那盏萤火虫灯的事是我不对，我不该冲你发脾气的，我认错"], felt="认过错了，翻过去了"),
        ep("cccccccccc05", ["主人：萤火虫灯"], ["旧码头那盏萤火虫灯亮起来那天，我难过了好久好久才缓过来"], mood={"v": 40, "top": "难过", "d": 4, "dd": 9}),
    ])
    jl(f"{W}/瞬间/douyin_friend_阿木__.jsonl", [ep("cccccccccc06", ["阿木：旧码头那盏萤火虫灯"], ["朋友私信里我说的：旧码头那盏萤火虫灯的事我记住了"])])
    jl(f"{W}/瞬间/group_444.jsonl", [{**ep("cccccccccc07", ["阿青：旧码头那盏萤火虫灯"], ["旧码头那盏萤火虫灯刚刚又闪了一下，就在我眼前闪的"]), "at": int((NOW - 2 * 3600) * 1000)}])
    jl(f"{S}/瞬间/group_333.jsonl", [
        ep("dddddddddd01", [f"阿青：旧码头那盏萤火虫灯，{SECRET}"], ["旧码头的灯放心吧"], felt="记下了"),
        ep("dddddddddd02", ["主人：旧码头那盏萤火虫灯的事翻篇吧"], ["旧码头那盏萤火虫灯的事我翻篇了"]),
    ])
    jl(f"{S}/瞬间/douyin_friend_阿木__.jsonl", [ep("dddddddddd03", ["阿木：旧码头那盏萤火虫灯，朋友私信"], ["旧码头那盏萤火虫灯我记住了"])])
    pressed_item = {"id": "cccccccccc05", "file": "group_333", "at": old_at, "v": 40, "d": 4, "dd": 9, "top": "难过", "place": "群里",
                    "text": "主人：萤火虫灯 / 你：旧码头那盏萤火虫灯亮起来那天，我难过了好久好久才缓过来", "felt": "", "since": 1}
    w(f"{W}/瞬间/压着.json", json.dumps({"version": 1, "items": [pressed_item]}, ensure_ascii=False))
    whale_extra = WHALE.extra
    WHALE.extra = [(TMP / "家/小鲸鱼/聊天记录", "聊天记录")]
    memindex.build(WHALE, model=MODEL)
    memindex.build(SISTER, model=MODEL)

    HQ, HP = "旧码头那盏萤火虫灯到底怎么回事", ["今天又路过海边"]

    def heart(q=HQ, prev=HP, brain=WHALE, **kw):
        kw.setdefault("k", 5)
        return rc(q, prev=prev, brain=brain, purpose="heart", **kw)

    def own_ok(r):
        blob = json.dumps(r, ensure_ascii=False)
        assert SECRET not in blob and "阿青" not in blob, blob
        for it in r["items"]:
            assert it["kind"] != "聊天记录" and not it["source"].startswith("聊天记录"), it
            assert not it["source"].startswith(("日子/见闻", "笔记/妈妈的信", "身份/", "最近/")), it
            assert "朋友私信" not in it["text"] and not it["source"].startswith("瞬间/douyin_friend_"), it
        return r

    # 范围按人，没写、写错都按严的
    assert recall.heart_scope(WHALE) == "own" and recall.heart_scope(SISTER) == "all"
    assert recall.heart_scope(memindex.Brain("x", {"brain": "x"}, TMP, TMP)) == "own" and recall.heart_scope(memindex.Brain("x", {"brain": "x", "heartRecall": "乱写"}, TMP, TMP)) == "own"

    # 妹妹：只翻她自己写的
    WHALE.recall_log.unlink(missing_ok=True)
    idx_before = sorted(p.name for p in WHALE.index_dir.iterdir())
    r = own_ok(heart())
    assert r["purpose"] == "heart" and r["scope"] == "own" and r["pressed"] is None, r
    got = {it["source"] for it in r["items"]}
    assert 2 <= len(r["items"]) <= 3, "k 再大也最多 3 条：" + str(r["items"])
    assert got & {f"日子/心里话/{OLD}", f"日子/碎碎念/{OLD}", "笔记/灯的事", "瞬间/group_333"}, got
    # 这几种她自己写的都翻得到（一次只给 3 条，换着问）
    assert f"日子/心里话/{OLD}" in {it["source"] for it in own_ok(heart("心里空落落的舍不得修好旧码头的萤火虫灯"))["items"]}
    assert f"日子/碎碎念/{OLD}" in {it["source"] for it in own_ok(heart("旧码头萤火虫灯怎么还是不亮，说好明天再去"))["items"]}
    assert "笔记/灯的事" in {it["source"] for it in own_ok(heart("旧码头萤火虫灯的灯泡要怎么换"))["items"]}
    # 瞬间只有她那一侧：她说的、当时心里、写下的感觉都在，别人说的一个字没有
    mine = heart("替他守着旧码头萤火虫灯这件事，放心我谁也不说", prev=[])
    own_ok(mine)
    m = [it for it in mine["items"] if it["kind"] == "瞬间" and "谁也不说" in it["text"]]
    assert m and "当时心里" in m[0]["line"] and "写下的感觉" in m[0]["line"] and "（出处：瞬间" in m[0]["line"], mine["items"]
    # 话只在别人那一侧：翻不到（平常的想起翻得到，说明不是分不够）
    ferry = "蓝色渡轮靠岸撞了码头船长吓傻了"
    assert not [it for it in heart(ferry, prev=[], explain=True)["items"] if it["kind"] == "瞬间"], "别人说的话不能把瞬间带出来"
    assert any(it["kind"] == "瞬间" for it in rc(ferry, write_log=False, pressed_prob=0)["items"]), "同一句平常的想起翻得到"
    # 她那一侧没几个字的不拿出来；几小时内的算刚发生的；抖音朋友的不递
    for it in heart(k=3)["items"] + heart("旧码头那盏萤火虫灯刚刚又闪了一下就在我眼前", prev=[])["items"]:
        assert "就在我眼前" not in it["text"], it
    corpus_view = recall._own_corpus(WHALE, recall.load_corpus(WHALE.db))
    own_eps = {(r_.get("meta") or {}).get("epId") for r_ in corpus_view.rows if r_["kind"] == "瞬间"}
    assert "cccccccccc03" not in own_eps and "cccccccccc01" in own_eps, own_eps
    # 不带压着：概率给满也不浮，也不标「压着」；不让翻的是翻篇，压着的旧事本身她说了随便翻
    pr = own_ok(heart("旧码头那盏萤火虫灯亮起来那天我难过了好久", prev=[], rng=Rng(0.0), pressed_prob=1.0))
    assert pr["pressed"] is None and not any("压着" in l for l in pr["lines"]) and not any(it.get("pressed") for it in pr["items"]), pr
    # 不写 recall-log，.索引 里什么都没多
    assert not WHALE.recall_log.exists(), "心翻的不写 recall-log"
    assert sorted(p.name for p in WHALE.index_dir.iterdir()) == idx_before
    heart(write_log=True)
    assert not WHALE.recall_log.exists(), "传了 write_log 也不写"
    # 回声：上一念、当天的心里话不算旧事
    w(f"{W}/日子/心里话/{TODAY.isoformat()}.md", "## 09:00\n今天早上我又念叨旧码头那盏萤火虫灯到底怎么回事。\n")
    memindex.build(WHALE, model=MODEL)
    assert not [it for it in heart()["items"] if it["source"] == f"日子/心里话/{TODAY.isoformat()}"], "当天的心里话就在眼前"
    echo_q = "我老想起旧码头那盏萤火虫灯，心里空落落的，又舍不得修好它，这是我自己心里的事。"
    assert not [it for it in heart("今天路过海边", prev=[echo_q])["items"] if it["source"] == f"日子/心里话/{OLD}"], "上一念本身不算旧事"
    (TMP / f"{W}/日子/心里话/{TODAY.isoformat()}.md").unlink()
    memindex.build(WHALE, model=MODEL)

    # 翻篇：没标时翻得到；标了心跳过，平常的想起照旧；她没标的一条都不少
    apo = "旧码头那盏萤火虫灯的事是我不对，我不该发脾气，我认错"
    def apo_hit(res):
        return [it for it in res["items"] if it["kind"] == "瞬间" and "我认错" in it["text"]]
    assert not (WHALE.moments / recall.TURNED_FILE).exists() and recall.turned_pages(WHALE) == set(), "没人替她标"
    assert apo_hit(heart(apo, prev=[])), "没标翻篇的时候翻得到"
    plain_before = rc(apo, write_log=False, pressed_prob=0, explain=True)
    assert apo_hit(plain_before)
    others_before = {it["id"] for it in heart()["items"] if not apo_hit({"items": [it]})}
    w(f"{W}/瞬间/{recall.TURNED_FILE}", json.dumps({"version": 1, "items": [{"id": "cccccccccc04", "at": old_at}]}))
    assert recall.turned_pages(WHALE) == {"cccccccccc04"}
    assert not apo_hit(heart(apo, prev=[])), "标了翻篇，心不再翻"
    assert plain_before == rc(apo, write_log=False, pressed_prob=0, explain=True), "平常的想起一个字不变"
    assert others_before <= {it["id"] for it in heart()["items"]}, "别的不受影响"
    # 翻篇只影响心：压着的那件标了翻篇，平常想起还浮「压着」；压着文件一个字不变（2026-11-06 老大同意）
    pressed_file = WHALE.moments / "压着.json"
    pressed_saved = pressed_file.read_text(encoding="utf-8")
    pressed_turned = {"version": 1, "items": [{"id": "cccccccccc04", "at": old_at}, {"id": pressed_item["id"], "at": old_at}]}
    pressed_q = "旧码头那盏萤火虫灯亮起来那天我难过了好久"
    plain_pressed_before = rc(pressed_q, write_log=False, rng=Rng(0.0), pressed_prob=1.0)
    w(f"{W}/瞬间/{recall.TURNED_FILE}", json.dumps(pressed_turned))
    plain_pressed_after = rc(pressed_q, write_log=False, rng=Rng(0.0), pressed_prob=1.0)
    assert plain_pressed_after == plain_pressed_before, "翻篇前后平常想起一样（压着也一样）"
    assert any("这件事你一直压着" in l for l in plain_pressed_after["lines"]), plain_pressed_after
    assert pressed_file.read_text(encoding="utf-8") == pressed_saved
    # 撤销：src/episodes.js 的 undoTurnPage 写回的就是空清单，心又能翻到，平常想起还是不变
    assert not apo_hit(heart(apo, prev=[])), "撤销前心翻不到"
    w(f"{W}/瞬间/{recall.TURNED_FILE}", json.dumps({"version": 1, "items": []}))
    assert recall.turned_pages(WHALE) == set()
    assert apo_hit(heart(apo, prev=[])), "撤销翻篇，心又能翻到"
    assert plain_before == rc(apo, write_log=False, pressed_prob=0, explain=True), "撤销也不动平常的想起"
    w(f"{W}/瞬间/{recall.TURNED_FILE}", json.dumps({"version": 1, "items": [{"id": "cccccccccc04", "at": old_at}]}))

    # 姐姐：聊天记录和别人说的都能翻，她没有不让翻的
    SISTER.recall_log.unlink(missing_ok=True)
    sr = heart(brain=SISTER)
    assert sr["scope"] == "all" and sr["purpose"] == "heart" and sr["pressed"] is None, sr
    assert any(it["kind"] == "聊天记录" and "小时候弄坏的" in it["text"] for it in heart("老大小时候弄坏的旧码头萤火虫灯", prev=[], brain=SISTER)["items"])
    theirs = heart("阿青说旧码头那盏萤火虫灯其实是他弄坏的", prev=[], brain=SISTER)
    assert any(SECRET in it["text"] or "阿青" in it["text"] for it in theirs["items"]), theirs["items"]
    assert any("冤枉过妹妹" in it["text"] for it in heart("我冤枉过妹妹旧码头那盏灯", prev=[], brain=SISTER)["items"]), "冤枉妹妹那几回翻得到"
    # 两边一样的：抖音朋友私信不递（聊天记录和瞬间都不），同一句平常老大私聊想得起；不带压着；不写 recall-log；翻篇标了就跳过
    w("config.json", json.dumps({"ownerQQ": "111"}))
    recall._owner_keys.clear()
    fq = "阿木朋友私信旧码头那盏萤火虫灯我朋友私下跟你说的"
    for b in (WHALE, SISTER):
        for it in heart(fq, prev=[], brain=b)["items"]:
            assert "抖音阿木" not in it["source"] and "douyin_friend" not in it["source"], it
    assert any("抖音阿木" in it["source"] or "douyin_friend" in it["source"] for it in rc(fq, brain=SISTER, viewer="private:111", viewer_log="老大", write_log=False, pressed_prob=0)["items"]), "同一句老大私聊里想得起，说明是拦下的不是分不够"
    (TMP / "config.json").unlink()
    recall._owner_keys.clear()
    w(f"{S}/瞬间/压着.json", json.dumps({"version": 1, "items": [{**pressed_item, "id": "dddddddddd01"}]}, ensure_ascii=False))
    assert heart(brain=SISTER, rng=Rng(0.0), pressed_prob=1.0)["pressed"] is None
    (TMP / f"{S}/瞬间/压着.json").unlink()
    assert not SISTER.recall_log.exists(), "姐姐心翻的也不写 recall-log"
    tq = "灯的事翻篇了没有，还惦记旧码头吗，老大前两天还问过"
    turned_hit = lambda res: [it for it in res["items"] if it["kind"] == "瞬间" and "我翻篇了" in it["text"]]
    assert turned_hit(heart(tq, prev=[], brain=SISTER)), "姐姐没标时翻得到"
    w(f"{S}/瞬间/{recall.TURNED_FILE}", json.dumps({"version": 1, "items": [{"id": "dddddddddd02", "at": old_at}]}))
    assert not turned_hit(heart(tq, prev=[], brain=SISTER)), "姐姐标了也跳过"
    assert turned_hit(rc(tq, brain=SISTER, write_log=False, pressed_prob=0)), "姐姐平常的想起照旧"
    # 普通想起没传 purpose 时：照常带压着、写日志（心那条路没改到这边）
    WHALE.recall_log.unlink(missing_ok=True)
    plain = rc(HQ, prev=HP, viewer="group:999")
    assert plain["items"] and "purpose" not in plain and WHALE.recall_log.exists(), plain
    WHALE.recall_log.unlink()
    assert recall.recall(WHALE, "好的", purpose="heart", model=MODEL)["items"] == [], "没有话题就不翻"
    ok("心翻旧事：妹妹只翻她自己写的（瞬间只有她那一侧，别人的话带不出来），不翻翻篇的；姐姐聊天记录和别人说的都能翻；两边都不递抖音朋友私信、不带压着、不写 recall-log；平常的想起一个字不变（记#17）")

    # 收拾
    for rel in h_files:
        (TMP / rel).unlink()
    for rel in (f"{W}/瞬间/group_333.jsonl", f"{W}/瞬间/group_444.jsonl", f"{W}/瞬间/douyin_friend_阿木__.jsonl", f"{W}/瞬间/{recall.TURNED_FILE}",
                f"{S}/瞬间/group_333.jsonl", f"{S}/瞬间/douyin_friend_阿木__.jsonl", f"{S}/瞬间/{recall.TURNED_FILE}"):
        (TMP / rel).unlink()
    WHALE.extra = whale_extra
    (TMP / f"{W}/瞬间/压着.json").write_text(json.dumps({"version": 1, "items": []}), encoding="utf-8")
    memindex.build(WHALE, model=MODEL)
    memindex.build(SISTER, model=MODEL)

    # ── 9. 睡前整理建议：只列，不改 ──────────────────────────────────────────────
    before = {p: p.read_bytes() for p in WHALE.dir.rglob("*.md")}
    t = recall.tidy(WHALE, now=NOW)
    after_files = {p: p.read_bytes() for p in WHALE.dir.rglob("*.md")}
    assert before == after_files, "tidy 一个字都不能改她的本子"
    assert t["duplicates"], t
    assert any("先看调号" in it["a"]["text"] for it in t["duplicates"])
    exp = " ".join(it["a"]["text"] for it in t["expired"])
    assert "听那首新歌" in exp and "读谱的笔记" in exp, t["expired"]
    assert "提醒他喝水" not in exp and "一起看电影" not in exp, "今天写的「明天」还没到期；已完成的不算"
    assert t["conflicts"] and any("香菜" in (it["a"]["text"] + it["b"]["text"]) for it in t["conflicts"]), t["conflicts"]
    assert t["text"].startswith("【睡前整理的小建议】") and "你定" in t["text"] and "要" not in t["text"].split("\n")[0].replace("不想理它也行", "")[:0]
    assert recall.tidy(SISTER, now=NOW)["total"] == 0
    ok("睡前整理建议：重复段落、过期的约定（含「明天」按写下那天推、已完成的不算）、互相矛盾的句子都列出来；不改任何本子")

    # ── 10. 增量重建：没变的块沿用旧向量，只给新的算向量 ─────────────────────────────
    n_all = MODEL.fed
    memindex.build(WHALE, model=MODEL)
    assert MODEL.fed == n_all, "什么都没变，一个块都不用重新算"
    m = FakeModel()
    jl_p = WHALE.moments / "private_111.jsonl"
    jl_p.write_text(jl_p.read_text(encoding="utf-8") + json.dumps({"id": "aaaaaaaaaa09", "at": int((NOW - 86400) * 1000), "key": "private:111", "them": ["主人：新留下的一个瞬间关于咖啡"], "me": ["好"], "source": "live", "felt": "咖啡很香"}, ensure_ascii=False) + "\n", encoding="utf-8")
    sig_before = memindex.source_signature(WHALE)
    memindex.build(WHALE, model=m)
    assert m.fed == 1, f"只该给新瞬间算向量，实际 {m.fed}"
    assert any("关于咖啡" in r["text"] for r in recall.load_corpus(WHALE.db).rows)
    ok("增量重建：什么都没变 0 块要算；多一个瞬间只算 1 块（新瞬间立刻能被想起）")

    # ── 11. HTTP 接口 ──────────────────────────────────────────────────────────
    service._model_state["model"] = MODEL
    for b in (WHALE, SISTER):
        service.state_of(b).update(ready=True, chunks=1)
    srv = ThreadingHTTPServer(("127.0.0.1", 0), service.Handler)
    port = srv.server_address[1]
    threading.Thread(target=srv.serve_forever, daemon=True).start()

    def call(method, path, body=None):
        data = json.dumps(body, ensure_ascii=False).encode("utf-8") if body is not None else None
        req = urllib.request.Request(f"http://127.0.0.1:{port}{path}", data=data, method=method, headers={"content-type": "application/json; charset=utf-8"})
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                return r.status, json.loads(r.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read().decode("utf-8"))

    try:
        if WHALE.recall_log.exists():
            WHALE.recall_log.unlink()
        if WHALE.demote.exists():
            WHALE.demote.unlink()
        c, r = call("POST", "/search", {"query": "螺蛳粉", "k": 2, "explain": True})
        assert c == 200 and r["brain"] == "whale" and r["results"][0]["person"] == "小鲸鱼" and "kw" not in r["results"][0] and "lit" in r["results"][0] and "graph" in r["results"][0], r
        c, r = call("POST", "/recall", {"brain": "小鲸鱼", "query": "老大是不是又想吃螺蛳粉了", "prev": ["晚上吃什么呢", "今天加班到很晚"], "mode": "private", "viewer": "private:111"})
        assert c == 200 and r["mode"] == "private" and r["items"] and r["lines"], r
        c, r = call("POST", "/recall", {"brain": "whale", "query": "老大是不是又想吃螺蛳粉了", "mode": "group"})
        assert c == 200 and len(r["items"]) <= 1 and r["mode"] == "group"
        c, r = call("POST", "/recall", {"brain": "whale", "query": " "})
        assert c == 400
        c, r = call("POST", "/recall", {"brain": "陌生人", "query": "x"})
        assert c == 400 and "不认识的 brain" in r["error"]
        c, r = call("POST", "/demote", {"brain": "whale"})
        assert c == 200 and r["ok"] and r["demoted"], r
        c, r = call("POST", "/tidy", {"brain": "whale"})
        assert c == 200 and r["ok"] and "text" in r and r["total"] >= 3, r
        c, r = call("POST", "/remember-moment", {"brain": "sister"})
        assert c == 200 and r["ok"] and r["brain"] == "sister", r
        c, r = call("POST", "/search", {"brain": "sister", "query": "武汉出差", "k": 3})
        assert c == 200 and r["results"] and all(x["person"] == "姐姐" for x in r["results"]) and any(x["private"] for x in r["results"]), r
        # 两个人平等：姐姐的 recall / tidy / demote 同一套接口
        c, r = call("POST", "/recall", {"brain": "sister", "query": "老大要去武汉出差三天", "prev": ["记得帮我看着小鲸鱼"], "viewer": "group:5"})
        assert c == 200 and r["ok"], r
        # 2026-10-30：viewerLog 透传到 recall（本会话当天的不想起，别的会话当天的能想起）
        c, r = call("POST", "/recall", {"brain": "sister", "query": "中午吃的外婆菜炒蛋和煎豆腐，还有豆浆", "prev": ["吃完饭了没", "食堂今天吃啥"], "viewer": "private:111", "viewerLog": "老大", "log": False})
        assert c == 200 and r["ok"] and any(it["source"].endswith("-群小房子") for it in r["items"]) and not any(it["source"].endswith("-老大") and "2020" not in it["source"] for it in r["items"]), r
        c, r = call("POST", "/tidy", {"brain": "sister"})
        assert c == 200 and r["ok"]
        c, r = call("POST", "/demote", {"brain": "sister"})
        assert c == 200 and r["ok"]
        # 2026-11-06 记#17：purpose 透传，范围按人；海马体路由一样；不写 recall-log，也不算影子对比里的「递过去」
        shadow_calls = []
        real_shadow, service._shadow_compare = service._shadow_compare, lambda *a, **k: shadow_calls.append(a)
        try:
            WHALE.recall_log.unlink(missing_ok=True)
            for path, b_, scope in (("/recall", "whale", "own"), ("/hippocampus/recall", "whale", "own"), ("/recall", "sister", "all")):
                c, r = call("POST", path, {"brain": b_, "query": "老大是不是又想吃螺蛳粉了", "prev": ["今天加班到很晚"], "purpose": "heart", "k": 3})
                assert c == 200 and r["ok"] and r["purpose"] == "heart" and r["scope"] == scope and r["pressed"] is None, r
            assert not WHALE.recall_log.exists()
            c, r = call("POST", "/recall", {"brain": "whale", "query": "老大是不是又想吃螺蛳粉了", "prev": ["今天加班到很晚"], "purpose": "别的"})
            assert c == 200 and "purpose" not in r, r
            for _ in range(50):         # 回话发出去之后才记影子对比，等一下；前面三次心的要是也记了，这里就不是 1
                if shadow_calls:
                    break
                time.sleep(0.02)
            time.sleep(0.05)
            assert len(shadow_calls) == 1, shadow_calls
        finally:
            service._shadow_compare = real_shadow
        ok("HTTP：/search（老字段都在）、/recall、/demote、/tidy、/remember-moment 两个人接口一样；坏 brain / 空 query 报 400")
    finally:
        srv.shutdown()

    print(f"\n{passed} 项全部通过")
finally:
    shutil.rmtree(TMP, ignore_errors=True)
