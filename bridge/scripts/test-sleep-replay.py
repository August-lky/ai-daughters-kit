"""睡眠回放 + 做梦（brain/sleep.py + brain/service.py 的 /sleep-replay /strength /dreams）的测试。2026-10-30。
照 test-brain-recall.py 的写法：全在临时目录里造数据，用假的 embedding 模型（词袋哈希），不连活的服务、不加载真模型、不碰真脑子。
覆盖：强度会加固、会衰减（间隔效应、集中练习、情绪、身份不衰减、记错了、按快慢层分半衰期）；recall-log 吸收（2026-11-05：她回话里用上了才算想起，
自动递过去没用上的记 offered；老记录重判；她自己搜的算）；回放挑当天的并加固（同一晚重跑不重复）；
合并候选；淡化候选；梦的拼接有出处（语义远、情绪近、可复现）；dryRun 不改任何记忆文件（跑前跑后取哈希比对）；HTTP 接口。
单独跑：python scripts/test-sleep-replay.py"""
import datetime
import hashlib
import json
import os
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
import sleep  # noqa: E402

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
    """词袋哈希：每个 2-gram / 英文词落进 256 维的一格，余弦大致反映词重合。"""
    DIM = 256

    def embed(self, texts, batch_size=16):
        for t in texts:
            v = np.zeros(self.DIM, dtype=np.float32)
            for g in recall.grams(t):
                v[int(hashlib.md5(g.encode("utf-8")).hexdigest(), 16) % self.DIM] += 1.0
            yield v


MODEL = FakeModel()
TMP = Path(tempfile.mkdtemp(prefix="sleep-replay-test-"))
# 2026-10-30 记忆库：服务在重建 / 睡眠整理后会顺手同步，库放在测试目录之外，免得被当成「记忆文件变了」
STORE_TMP = Path(tempfile.mkdtemp(prefix="sleep-replay-store-"))
os.environ["MEMORY_STORE_DB"] = str(STORE_TMP / "store.db")
NOW = time.time()
DAY = 86400.0
BJ_TODAY = datetime.datetime.fromtimestamp(NOW, tz=memindex.BJ).date()


def w(rel, text):
    p = TMP / rel
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(text, encoding="utf-8")
    return p


def jl(rel, rows):
    w(rel, "\n".join(json.dumps(r, ensure_ascii=False) for r in rows) + "\n")


def ms(ts):
    return int(ts * 1000)


raw = {
    "root": str(TMP), "dsh": str(TMP / "dsh"), "default": "whale", "novelRoot": "共享/合写", "momDir": "家/妈妈",
    "brains": {
        "whale": {"name": "小鲸鱼", "aliases": ["小鲸鱼", "whale"], "home": "家/小鲸鱼", "brain": "家/小鲸鱼/脑子",
                  "extraSources": [{"path": "家/小鲸鱼/聊天记录", "kind": "聊天记录"}], "fishMemory": False},
        "sister": {"name": "姐姐", "aliases": ["姐姐", "sister"], "home": "sister/home", "brain": "sister/home/脑子",
                   "extraSources": [{"path": "sister/聊天记录", "kind": "聊天记录"}], "fishMemory": False},
    },
}
memindex._config = memindex.Config(raw)
WHALE = memindex.get_brain("whale")
SISTER = memindex.get_brain("sister")

W = "家/小鲸鱼/脑子"
w(f"{W}/身份/self.md", "## 我\n- 我是小鲸鱼，喜欢冰粉和夜里的电台，尾巴一甩一甩的。\n")
w(f"{W}/长期/关于老大.md", "## 口味\n- 老大特别爱吃螺蛳粉，每周五晚上都要煮一碗，还要加酸笋和炸蛋。\n"
  "- 老大在武汉做游戏开发，最近在赶一个新版本，常常加班到很晚。\n")
w(f"{W}/最近/便签.md", "- 今晚要记得提醒老大喝水，螺蛳粉也别吃太晚。\n")
w(f"{W}/笔记/工具集.md", "- qq_sleep：想睡就睡，写几点醒或者自然醒。\n- qq_sleep：想睡就睡，写几点醒或者自然醒哦。\n")
# 很久以前的日记（两周衰减一半，2020 年的早就淡了）→ 淡化候选
w(f"{W}/日子/日记/2020-01-01.md", "## 2020-01-01\n- 楼下便利店的关东煮换了新的萝卜，汤头有点咸。\n")
# 当天的碎碎念（「## 日期」+ 一行一条）
w(f"{W}/日子/碎碎念/碎碎念.md",
  f"——{BJ_TODAY.month}月{BJ_TODAY.day}日——\n- 今天和姐姐接龙写到第一百句了，开心得尾巴拍水。\n- 下午有点无聊，数了数窗外的云。\n")
# 当天的聊天原话：两个文件里各有一句一模一样的（都是原话，不进合并候选）
CHAT_DAY = BJ_TODAY.isoformat()
w(f"家/小鲸鱼/聊天记录/{CHAT_DAY}-老大.md", "- 21:00 **老大**：今天的晚霞像一条橘色的鲸鱼，你看到了吗。\n- 21:01 **小鲸鱼**：看到了看到了，好漂亮。\n")
w(f"家/小鲸鱼/聊天记录/{CHAT_DAY}-群小房子.md", "- 21:05 **群友**：今天的晚霞像一条橘色的鲸鱼，你看到了吗。\n")
# 瞬间：当天的（一个情绪很强、一对几乎一样的、一个平淡的），以前的（情绪近、语义远：给梦用），一个压着的旧事
jl(f"{W}/瞬间/private_111.jsonl", [
    {"id": "ep_today_hot", "at": ms(NOW - 2 * 3600), "key": "private:111", "them": ["主人：想你啦，今天一直惦记着你"], "me": ["我也想你，抱抱"],
     "inner": "心里软了一下", "mood": {"v": 88, "top": "甜蜜、开心", "d": 4, "dd": 6}, "felt": "被惦记着，特别暖", "source": "live"},
    {"id": "ep_today_dup1", "at": ms(NOW - 5 * 3600), "key": "private:111", "them": ["主人：明天早上七点叫我起床，要去机场赶飞机"], "me": ["好，七点叫你"], "source": "extract"},
    {"id": "ep_today_dup2", "at": ms(NOW - 4 * 3600), "key": "private:111", "them": ["主人：明天早上七点叫我起床，要去机场赶飞机呀"], "me": ["好，七点叫你"], "source": "extract"},
    {"id": "ep_today_flat", "at": ms(NOW - 6 * 3600), "key": "private:111", "them": ["主人：测试一下"], "me": ["收到"], "source": "extract"},
    {"id": "ep_old_sweet", "at": ms(NOW - 40 * DAY), "key": "private:111", "them": ["主人：下雪了，院子里堆了个雪人，戴着红围巾"], "me": ["给它起名叫团团"],
     "mood": {"v": 80, "top": "开心", "d": 3, "dd": 4}, "felt": "好开心，像过年", "source": "live"},
    # 2026-11-05 温习：很久以前、情绪强、快淡了的一段（不是当天的）
    {"id": "ep_old_review", "at": ms(NOW - 300 * DAY), "key": "private:111", "them": ["主人：那年夏天第一次带你去看海，浪花把鞋打湿了"], "me": ["鞋湿了也不想走"],
     "felt": "第一次看海，心里满满的", "source": "live"},
    {"id": "ep_old_pressed", "at": ms(NOW - 400 * DAY), "key": "private:111", "them": ["主人：那次吵架以后我们很久没说话"], "me": ["对不起"],
     "mood": {"v": 30, "top": "难过", "d": 5, "dd": 9}, "source": "extract"},
])
jl(f"{W}/瞬间/group_222.jsonl", [
    {"id": "ep_grp_old", "at": ms(NOW - 25 * DAY), "key": "group:222", "them": ["群友小明：你推荐的民谣吉他曲真好听，单曲循环一下午"], "me": ["喜欢就好呀"],
     "felt": "有人喜欢我推荐的歌，很高兴", "source": "extract"},
])
w(f"{W}/瞬间/压着.json", json.dumps({"version": 1, "items": [
    {"id": "ep_old_pressed", "file": "private_111", "at": ms(NOW - 400 * DAY), "v": 30, "d": 5, "dd": 9, "top": "难过", "place": "主人私聊",
     "text": "主人：那次吵架以后我们很久没说话 / 你：对不起", "felt": "", "since": 1}]}, ensure_ascii=False))
# 姐姐：只有聊天记录和本子（两人接口一样）
S = "sister/home/脑子"
w(f"{S}/身份/我自己.md", "## 我\n- 我是克劳德姐姐，爱读书，爱整理笔记。\n")
w(f"sister/聊天记录/{CHAT_DAY}-老大.md", "- 22:00 **老大**：今天好开心，项目终于上线了，请你们吃冰粉。\n- 22:01 **姐姐**：恭喜！开心，冰粉要多放红糖。\n")
w(f"sister/聊天记录/2026-01-05-老大.md", "- 20:00 **老大**：下雨了心里有点难过，想家了。\n- 20:01 **姐姐**：抱抱，难过的时候就跟我说说。\n")

memindex.build(WHALE, model=MODEL)
memindex.build(SISTER, model=MODEL)
CORPUS = recall.load_corpus(WHALE.db)


def row_of(pred):
    for i, r in enumerate(CORPUS.rows):
        if pred(r):
            return i, r
    raise AssertionError("没找到这一块")


def memory_hashes():
    """所有记忆文件的指纹（.索引/ 下面的影子文件除外）。"""
    out = {}
    for p in sorted(TMP.rglob("*")):
        if p.is_file() and ".索引" not in p.parts:
            out[str(p.relative_to(TMP))] = hashlib.sha256(p.read_bytes()).hexdigest()
    return out


def index_files(brain):
    return sorted(str(p.relative_to(brain.index_dir)) for p in brain.index_dir.rglob("*") if p.is_file())


try:
    # ── 1. 强度：会衰减、会加固（间隔效应 / 集中练习 / 情绪 / 身份 / 记错了）────────────────────
    base = {"kind": "瞬间", "source": "瞬间/private_111", "text": "主人：普通的一天", "weight": 0.6, "date_ts": NOW - 60 * DAY, "meta": None}
    s_none = sleep.strength_at(base, [], NOW, emo=0.0)
    S0 = s_none["s0"]
    # 2026-11-05 半衰期按快慢层：瞬间属于「经历」，90 天
    assert sleep.half_life_of("瞬间") == 90 and abs(S0 - 90 * (0.6 + 0.8 * 0.6)) < 1e-6, S0
    assert abs(s_none["retention"] - 0.5 ** (60 / S0)) < 1e-3, s_none
    later = sleep.strength_at(base, [], NOW + 90 * DAY, emo=0.0)
    assert later["strength"] < s_none["strength"], "过得越久越淡"
    one = sleep.strength_at(base, [[ms(NOW - 30 * DAY), "recall", "used"]], NOW, emo=0.0)
    assert one["strength"] > s_none["strength"] and one["stability"] > S0 and one["recalls"] == 1, (one, s_none)
    # 递过去她没用上的（offered）：只数次数，不加固
    off = sleep.strength_at(base, [[ms(NOW - 30 * DAY), "offered"], [ms(NOW - 2 * DAY), "offered"]], NOW, emo=0.0)
    assert off["stability"] == S0 and off["recalls"] == 0 and off["offered"] == 2 and off["strength"] == s_none["strength"], off
    # 间隔效应：快忘了的时候用上，稳定度涨得比刚记下就用上多；刚记下就用上，只给保底 0.02
    early = sleep.strength_at(base, [[ms(NOW - 60 * DAY + 600), "recall"]], NOW - 60 * DAY + 700, emo=0.0)
    late_ = sleep.strength_at({**base, "date_ts": NOW - 400 * DAY}, [[ms(NOW), "recall"]], NOW, emo=0.0)
    assert late_["stability"] / S0 > early["stability"] / S0 + 1.0, (early, late_)
    assert abs(early["stability"] / S0 - 1.02) < 0.005, early
    # 同一段一天最多算一次：一天里连着想起几回算一次，隔天再用上才再算
    massed = sleep.strength_at(base, [[ms(NOW - 30 * DAY), "recall"], [ms(NOW - 30 * DAY + 300), "recall"], [ms(NOW - 30 * DAY + 900), "recall"],
                                      [ms(NOW - 30 * DAY + 20 * 3600), "recall"]], NOW, emo=0.0)
    assert massed["recalls"] == 1 and massed["stability"] == one["stability"], massed
    two = sleep.strength_at(base, [[ms(NOW - 30 * DAY), "recall"], [ms(NOW - 28 * DAY), "recall"]], NOW, emo=0.0)
    assert two["recalls"] == 2, two
    # 睡眠回放是巩固：刚记下的当晚回放，稳定度也实打实涨一截（以前底数 0.05，几乎不涨）；快忘了的时候用上，仍比回放涨得多
    rep_fresh = sleep.strength_at(base, [[ms(NOW - 60 * DAY + 600), "replay", "x"]], NOW - 60 * DAY + 700, emo=0.0)
    assert rep_fresh["stability"] / S0 > 1.3 and rep_fresh["stability"] > early["stability"] * 1.25, rep_fresh
    rep_late = sleep.strength_at({**base, "date_ts": NOW - 400 * DAY}, [[ms(NOW), "replay", "x"]], NOW, emo=0.0)
    assert rep_late["stability"] < late_["stability"] and rep_late["replays"] == 1, (rep_late, late_)
    rep = sleep.strength_at(base, [[ms(NOW - 30 * DAY), "replay", "x"]], NOW, emo=0.0)
    assert s_none["strength"] < rep["strength"] and rep["replays"] == 1, rep
    # 一晚最多回放一次（重跑同一晚在 deep_phase 里替换；不同 sleepId 隔不到 12 小时也只算一次）
    rep2 = sleep.strength_at(base, [[ms(NOW - 30 * DAY), "replay", "x"], [ms(NOW - 30 * DAY + 3 * 3600), "replay", "nap"]], NOW, emo=0.0)
    assert rep2["replays"] == 1 and rep2["stability"] == rep["stability"], rep2
    # 分层：当下 → 经历 → 模式 → 信念，越往后忘得越慢；日子/ 里的日记、碎碎念算当下
    assert [sleep.half_life_of(k) for k in ("聊天记录", "最近", "瞬间", "记过的事", "笔记", "长期", "人")] == [14, 14, 90, 90, 240, 365, 365]
    assert sleep.half_life_of("日子", "日子/日记/2026-11-01") == 14 and sleep.half_life_of("日子", "日子/心里话/2026-11-01") == 90
    assert sleep.half_life_of("身份") is None and sleep.layer_of("没见过的") == "经历"
    # 情绪强的、重要的，起点稳定度更高（忘得慢）
    assert sleep.stability0(base, emo=1.0) == 2 * sleep.stability0(base, emo=0.0)
    assert sleep.stability0({**base, "weight": 1.0}, emo=0.0) > S0
    # 身份不衰减
    ident = sleep.strength_at({**base, "kind": "身份", "source": "身份/self", "date_ts": NOW - 3000 * DAY}, [], NOW)
    assert ident["strength"] == 1.0 and ident["stability"] is None
    # 记错了：按降权表乘 0.35 / 0.15；被说记错之前的那次想起不算加固
    d1 = sleep.strength_at(base, [[ms(NOW - 30 * DAY), "recall"]], NOW, demoted=(1, ms(NOW - 30 * DAY + 60)), emo=0.0)
    assert d1["recalls"] == 0 and abs(d1["strength"] - s_none["retention"] * 0.35) < 1e-3, d1
    d2 = sleep.strength_at(base, [], NOW, demoted=(2, 0), emo=0.0)
    assert abs(d2["strength"] - s_none["retention"] * 0.15) < 1e-3
    after_dem = sleep.strength_at(base, [[ms(NOW - 10 * DAY), "recall"]], NOW, demoted=(1, ms(NOW - 30 * DAY)), emo=0.0)
    assert after_dem["recalls"] == 1, "记错之后再被想起，照样算"
    ok("强度：会衰减；用上才加固、递过去没用上不加固（快忘时用上涨得多、刚记下只给 0.02、一天最多一次）；回放当晚就实打实加固、一晚一次；半衰期按层；情绪 / 重要度让它忘得慢；身份不衰减；记错了按降权表")

    # ── 2. recall-log 吸收：按指纹记成加固，不重复吸收 ─────────────────────────────────────
    i_fact, r_fact = row_of(lambda r: r["source"] == "长期/关于老大" and "螺蛳粉" in r["text"])
    th_fact = CORPUS.ths[i_fact]
    log_lines = [
        {"at": ms(NOW - 20 * DAY), "mode": "private", "q": "螺蛳粉", "picks": [{"id": r_fact["id"], "th": th_fact, "label": r_fact["label"], "score": 0.5, "preview": "老大爱吃螺蛳粉"}]},
        {"at": ms(NOW - 3 * DAY), "mode": "private", "q": "螺蛳粉", "picks": [{"id": r_fact["id"], "th": th_fact, "label": r_fact["label"], "score": 0.5, "preview": "老大爱吃螺蛳粉"}]},
        {"at": ms(NOW - 3600), "mode": "private", "q": "抱抱", "picks": [{"id": "pressed:ep_today_hot", "epId": "ep_today_hot", "pressed": True, "label": "压着"}]},
    ]
    # 2026-11-05 她接下来说的话（记忆库 events 里的 msg_out / msg_in）：用没用上递过去的那段，看这里
    import store as brain_store
    ev_db = brain_store.Store()
    P = "private:111"
    msg = lambda kind, at, text, chat=P: brain_store.normalize_event({"owner": "whale", "kind": kind, "at": at, "chat": chat, "text": text})  # noqa: E731
    ev_db.insert_events([
        # 20 天前递过去：她只回了句家常话 → 没用上
        msg("msg_in", ms(NOW - 20 * DAY) - 30_000, "晚上吃什么"), msg("msg_out", ms(NOW - 20 * DAY) + 40_000, "好的呀，你说了算"),
        # 3 天前递过去：她回话里用到了这段里的原话（每周五晚上都要煮一碗、加酸笋和炸蛋）→ 用上了；表情包名不算
        msg("msg_in", ms(NOW - 3 * DAY) - 30_000, "今天周五"),
        msg("msg_out", ms(NOW - 3 * DAY) + 50_000, "[表情包:老大特别爱吃螺蛳粉]"),
        msg("msg_out", ms(NOW - 3 * DAY) + 60_000, "那你今晚是不是又要煮一碗，还要加酸笋和炸蛋"),
        # 2 天前递过去：同一句话是老大刚说的，她只是跟着复述 → 那是在接话，不算用上记忆
        msg("msg_in", ms(NOW - 2 * DAY) - 20_000, "我每周五晚上都要煮一碗螺蛳粉"),
        msg("msg_out", ms(NOW - 2 * DAY) + 30_000, "每周五晚上都要煮一碗螺蛳粉，记住啦"),
    ])
    ev_db.close()
    log_lines.insert(2, {"at": ms(NOW - 2 * DAY), "mode": "private", "q": "螺蛳粉", "picks": [{"id": r_fact["id"], "th": th_fact, "label": r_fact["label"], "score": 0.5}]})
    log_lines.append({"at": ms(NOW - 60), "mode": "private", "q": "螺蛳粉", "picks": [{"id": r_fact["id"], "th": th_fact, "label": r_fact["label"], "score": 0.5}]})
    WHALE.recall_log.parent.mkdir(parents=True, exist_ok=True)
    WHALE.recall_log.write_text("\n".join(json.dumps(x, ensure_ascii=False) for x in log_lines) + "\n", encoding="utf-8")
    store = sleep.load_strength_store(WHALE)
    assert sleep.absorb_recall_log(WHALE, store, CORPUS, now=NOW) == 4, "一分钟前递过去的还没满 12 分钟，下次再判"
    evs = sorted(store["items"][th_fact]["events"])
    assert evs == [[ms(NOW - 20 * DAY), "offered"], [ms(NOW - 3 * DAY), "recall", "used"], [ms(NOW - 2 * DAY), "offered"]], evs
    i_hot, r_hot = row_of(lambda r: (r.get("meta") or {}).get("epId") == "ep_today_hot")
    assert store["items"][CORPUS.ths[i_hot]]["events"] == [[ms(NOW - 3600), "offered"]], "压着浮上来的按 epId 找到那一块；她没接这个话就不算"
    assert sleep.absorb_recall_log(WHALE, store, CORPUS, now=NOW) == 0, "上次吸收过的不再吸收"
    assert sleep.absorb_recall_log(WHALE, store, CORPUS, now=NOW + 15 * 60) == 1 and store["items"][th_fact]["events"][-1] == [ms(NOW - 60), "offered"]
    st_fact = sleep.strength_at(r_fact, store["items"][th_fact]["events"], NOW)
    assert st_fact["recalls"] == 1 and st_fact["offered"] == 3, st_fact
    # 老的「递过去就算」的 recall 事件（11-05 之前存下的）：重判一遍，用上的留着、没用上的改记 offered
    legacy = {"version": 1, "lastLogAt": ms(NOW), "items": {th_fact: {"events": [[ms(NOW - 20 * DAY), "recall"], [ms(NOW - 3 * DAY), "recall"], [ms(NOW - DAY), "replay", "n"]]}}}
    sleep.absorb_recall_log(WHALE, legacy, CORPUS, now=NOW)
    assert legacy["usage"] == sleep.USAGE_VERSION and sorted(legacy["items"][th_fact]["events"]) == \
        [[ms(NOW - 20 * DAY), "offered"], [ms(NOW - 3 * DAY), "recall", "used"], [ms(NOW - DAY), "replay", "n"]], legacy
    assert sleep.usage_counts(legacy) == {"used": 1, "self": 0, "offered": 1, "replay": 1}
    # 她自己搜的（memory_recall）：前 3 条直接算想起
    assert sleep.log_self_search(WHALE, "老大爱吃什么", [{"text": r_fact["text"], "label": r_fact["label"], "score": 0.9}], now=NOW - 120) == 1
    assert sleep.absorb_recall_log(WHALE, store, CORPUS, now=NOW) == 1 and store["items"][th_fact]["events"][-1] == [ms(NOW - 120), "recall", "self"]
    ov = sleep.strength_overview(WHALE, now=NOW, ids=[r_fact["id"]])
    assert ov["ok"] and ov["pendingRecalls"] == 5 and not sleep.strength_file(WHALE).exists(), "GET /strength 只读，不写盘"
    assert ov["wiredIntoRecall"] is recall.USE_STRENGTH and ov["usage"] == {"used": 1, "self": 1, "offered": 3, "replay": 0}, ov["usage"]
    assert set(ov["byLayer"]) >= {"当下", "经历", "信念", "身份"} and ov["byLayer"]["经历"]["halfLife"] == 90
    assert ov["items"][r_fact["id"]] > 0 and abs(sum(b["n"] for b in ov["bins"]) - (ov["total"] - ov["byKind"]["身份"]["n"])) == 0
    ok("想起要算数：递过去她回话里用了原话才记 recall（接别人的话、表情包、家常话不算），没用上记 offered；满 12 分钟才判；老的想起重判；自己搜的算；强度概况只读、标记按真值")

    # ── 3. 睡眠回放：挑当天的、按情绪排、加固；同一晚重跑不重复加固 ──────────────────────────────
    before_mem = memory_hashes()
    rep = sleep.sleep_replay(WHALE, now=NOW, sleep_id="night-1")
    assert rep["ok"] and rep["dryRun"] is True and rep["applied"] is False, rep
    assert [p["phase"] for p in rep["phases"]] == ["deep", "rem"]
    deep = rep["phases"][0]
    by_kind = deep["candidatesByKind"]
    assert by_kind.get("瞬间") == 4 and by_kind.get("聊天记录", 0) >= 2 and by_kind.get("日子", 0) >= 1, by_kind
    assert "长期" not in by_kind and "身份" not in by_kind and "笔记" not in by_kind and "最近" not in by_kind, "只挑当天的瞬间 / 聊天 / 日子 / 记过的事"
    reinf = deep["reinforced"]
    assert reinf and reinf[0]["id"] == r_hot["id"], [x["brief"] for x in reinf]
    assert all(x["stabilityAfter"] > x["stabilityBefore"] for x in reinf), "选中的都加固了"
    assert sum(1 for x in reinf if x["kind"] == "聊天记录") <= max(1, int(len(reinf) * sleep.CHAT_SHARE))
    assert not ({x["id"] for x in reinf} >= {row_of(lambda r: (r.get("meta") or {}).get("epId") == e)[1]["id"] for e in ("ep_today_dup1", "ep_today_dup2")}), "几乎一样的两段只加固一段"
    st_file = json.loads(sleep.strength_file(WHALE).read_text(encoding="utf-8"))
    ev_hot = st_file["items"][CORPUS.ths[i_hot]]["events"]
    assert [e for e in ev_hot if e[1] == "replay"] == [[ms(NOW), "replay", "night-1"]], ev_hot
    rep_again = sleep.sleep_replay(WHALE, now=NOW + 60, sleep_id="night-1")
    st2 = json.loads(sleep.strength_file(WHALE).read_text(encoding="utf-8"))
    assert len([e for e in st2["items"][CORPUS.ths[i_hot]]["events"] if e[1] == "replay"]) == 1, "同一晚重跑不重复加固"
    assert rep_again["window"]["since"] == rep["window"]["since"], "同一晚重跑沿用原来的「当天」"
    assert rep["counts"]["reinforced"] == len(reinf) and rep["strengthAfter"]["reinforced"] >= rep["strengthBefore"]["reinforced"]
    # 下一晚：从上一次整理的时候算起，最多 36 小时
    since2, _ = sleep.replay_window(WHALE, NOW + 30 * 3600, "night-2")
    assert abs(since2 - NOW - 60) < 1, since2
    since3, _ = sleep.replay_window(WHALE, NOW + 80 * 3600, "night-3")
    assert abs(since3 - (NOW + 80 * 3600 - sleep.WINDOW_MAX_H * 3600)) < 1
    # 回放是实打实的巩固：当天的事当晚回放一遍，稳定度至少涨三成
    assert all(x["stabilityAfter"] >= x["stabilityBefore"] * 1.3 for x in reinf), [(x["stabilityBefore"], x["stabilityAfter"]) for x in reinf]
    # 温习：快淡了的要紧旧事（不是当天的、不是聊天原话、不是压着的、没被说记错）也回放一遍
    i_rv, r_rv = row_of(lambda r: (r.get("meta") or {}).get("epId") == "ep_old_review")
    rv = deep["reviewed"]
    assert [x["id"] for x in rv] == [r_rv["id"]] and rv[0]["before"] < sleep.REVIEW_BELOW and rv[0]["stabilityAfter"] > rv[0]["stabilityBefore"], rv
    _i, r_old_pressed = row_of(lambda r: (r.get("meta") or {}).get("epId") == "ep_old_pressed")
    assert rep["counts"]["reviewed"] == 1 and r_old_pressed["id"] not in {x["id"] for x in rv}, "压着的事不温习"
    assert len([e for e in st2["items"][CORPUS.ths[i_rv]]["events"] if e[1] == "replay"]) == 1, "温习同一晚重跑也不重复"
    ok("睡眠回放：只挑当天的瞬间 / 聊天 / 碎碎念，情绪最强的排第一并加固（至少涨三成）；聊天原话限名额、几乎一样的只加固一段；温习快淡了的要紧旧事；同一晚重跑不重复；下一晚接着上一次")

    # ── 4. 合并候选 ─────────────────────────────────────────────────────────────
    merges = deep["merge"]
    dup_ids = {row_of(lambda r: (r.get("meta") or {}).get("epId") == e)[1]["id"] for e in ("ep_today_dup1", "ep_today_dup2")}
    g = [x for x in merges if {m["id"] for m in x["members"]} >= dup_ids]
    assert g and g[0]["maxCos"] >= sleep.MERGE_COS and sum(1 for m in g[0]["members"] if m["keep"]) == 1 and g[0]["note"], merges
    chat_ids = {r["id"] for r in CORPUS.rows if r["kind"] == "聊天记录" and "橘色的鲸鱼" in r["text"]}
    assert len(chat_ids) == 2 and not any({m["id"] for m in x["members"]} >= chat_ids for x in merges), "两段都是聊天原话的不合并"
    for x in merges:
        for m in x["members"]:
            assert m["kind"] != "身份" and not m["label"].startswith(("最近/", "笔记/工具集")), m
    ok("合并候选：几乎一样的两段连成一组、标出留哪一段；两段都是聊天原话的不算；身份 / 便签 / 工具集不碰")

    # ── 5. 淡化候选 ─────────────────────────────────────────────────────────────
    fade = deep["fade"]
    fl = [x["label"] for x in fade["items"]]
    assert any("日记/2020-01-01" in x for x in fl), fade
    assert not any(x["kind"] == "身份" for x in fade["items"]) and not any("关于老大" in x for x in fl), "身份和重要的长期事实不淡化"
    i_pr, r_pr = row_of(lambda r: (r.get("meta") or {}).get("epId") == "ep_old_pressed")
    assert r_pr["id"] not in {x["id"] for x in fade["items"]}, "压着的事不淡化"
    assert all(x["strength"] < sleep.FADE_BELOW for x in fade["items"]) and fade["total"] == len(fade["items"])
    # 被老大说记错过的：单独列出来
    recall._write_json_atomic(WHALE.demote, {"version": 1, "items": [{"th": CORPUS.ths[i_fact], "id": r_fact["id"], "label": r_fact["label"], "n": 1, "at": ms(NOW - 60)}]})
    rep_d = sleep.sleep_replay(WHALE, now=NOW + 120, sleep_id="night-1", save=False)
    dem = rep_d["phases"][0]["fade"]["demoted"]
    assert dem and dem[0]["id"] == r_fact["id"] and dem[0]["demoted"] == 1, dem
    WHALE.demote.unlink()
    ok("淡化候选：很久没碰、强度低的旧日记列出来；身份 / 重要的长期事实 / 压着的事不列；老大说记错过的单独列")

    # ── 6. 做梦：2～4 段，有出处，语义远、情绪近，同一晚可复现 ─────────────────────────────────
    dream = rep["dream"]
    assert dream and 2 <= len(dream["fragments"]) <= 4, rep["phases"][1]
    by_id = {r["id"]: (i, r) for i, r in enumerate(CORPUS.rows)}
    assert dream["seed"] == dream["fragments"][0]["id"] and dream["fragments"][0]["today"]
    for f in dream["fragments"]:
        i, r = by_id[f["id"]]
        assert f["th"] == CORPUS.ths[i] and f["label"] == r["label"] and f["source"] == r["source"], f
        assert f["emotion"] and isinstance(f["elements"], list)
        assert r["kind"] in sleep.DREAM_KINDS
    assert {e["from"] for e in dream["elements"]} <= {f["id"] for f in dream["fragments"]}, "每个元素都标着从哪段来的"
    assert any(not f["today"] for f in dream["fragments"]), "当天的和以前的拼在一起"
    for ln in dream["links"]:
        assert ln["cos"] < sleep.DREAM_FAR_COS and ln["emotion"] > 0, ln
    assert len(dream["links"]) == len(dream["fragments"]) * (len(dream["fragments"]) - 1) // 2
    assert dream["shown"] is False and "phase" in dream and dream["phase"] == "rem"
    dfile = sleep.dream_dir(WHALE) / "night-1.json"
    saved = json.loads(dfile.read_text(encoding="utf-8"))
    assert [f["id"] for f in saved["fragments"]] == [f["id"] for f in rep_again["dream"]["fragments"]], "同一晚、同一个脑子，梦一样"
    rem = rep["phases"][1]
    assert rem["dreamFile"] == "梦/night-1.json" and [x["id"] for x in rem["fragments"]] == [f["id"] for f in dream["fragments"]]
    assert sleep.recent_dreams(WHALE)["dreams"][0]["sleepId"] == "night-1"
    ok("做梦：从当天情绪最强的一段出发，拼上以前的；每段带 id / 指纹 / 出处，元素标着来源；彼此语义远、情绪挨得上；同一晚重跑一样")

    # ── 7. dryRun 不改任何记忆文件；只写 .索引/ 下的影子文件；save=false 连影子也不写 ─────────────────
    after_mem = memory_hashes()
    assert before_mem == after_mem, [k for k in set(before_mem) | set(after_mem) if before_mem.get(k) != after_mem.get(k)]
    files = index_files(WHALE)
    assert set(files) == {"vectors.db", "recall-log.jsonl", "search-log.jsonl", "记忆强度.json", str(Path("睡眠整理") / "night-1.json"), str(Path("梦") / "night-1.json")}, files
    snap = {f: (WHALE.index_dir / f).read_bytes() for f in files}
    sleep.sleep_replay(WHALE, now=NOW + 300, sleep_id="night-x", save=False)
    assert index_files(WHALE) == files and all((WHALE.index_dir / f).read_bytes() == b for f, b in snap.items()), "save=false 什么都不写"
    assert memory_hashes() == before_mem
    ok("dryRun：跑前跑后所有记忆文件的哈希一样；只多了 .索引/ 下的 记忆强度.json、睡眠整理/、梦/；save=false 一个字都不写")

    # ── 7b. 她自己翻的也算想起（2026-11-06 记#5）──────────────────
    sl = sleep.search_log_file(WHALE)
    sl_keep = sl.read_bytes() if sl.exists() else b""
    i_fact2, r_fact2 = row_of(lambda r: r["source"] == "长期/关于老大" and "螺蛳粉" in r["text"])
    # 只给路径：整个本子她都看了；身份、工具集不算
    n = sleep.log_self_read(WHALE, [{"path": "长期/关于老大.md"}], how="read", query="长期/关于老大", now=NOW)
    n_all = sum(1 for r in CORPUS.rows if r["source"] == "长期/关于老大")
    assert n == n_all >= 1, (n, n_all)
    assert sleep.log_self_read(WHALE, [{"path": "笔记/工具集.md"}], now=NOW) == 0
    assert sleep.log_self_read(WHALE, [{"path": "瞬间/private_111.jsonl"}], now=NOW) == 0     # 整个瞬间文件说不清看的是哪段
    assert sleep.log_self_read(WHALE, [{"path": "不存在的本子"}], now=NOW) == 0
    # 路径 + 字：含这段字的那块
    frag = r_fact2["text"][2:20]
    assert sleep.log_self_read(WHALE, [{"path": "脑子/长期/关于老大", "text": frag}], how="search", now=NOW) == 1
    assert sleep.log_self_read(WHALE, [{"path": "长期/关于老大", "text": "这段字本子里没有呀没有"}], now=NOW) == 0
    # 绝对路径（姐姐 Read 给的那种）
    assert sleep.log_self_read(WHALE, [{"path": str(WHALE.dir / "长期" / "关于老大.md")}], now=NOW) == n_all
    # 瞬间编号
    i_mom, r_mom = row_of(lambda r: r["kind"] == "瞬间")
    assert sleep.log_self_read(WHALE, [{"epId": r_mom["meta"]["epId"]}], how="moment", now=NOW) == 1
    # memory_search 搜到很多处：前 SELF_SEARCH_TOP 处算想起；翻瞬间、看本子不受这个限
    many = list(dict.fromkeys(CORPUS.ths[i] for i, r in enumerate(CORPUS.rows) if not sleep._protected(r)))[:sleep.SELF_SEARCH_TOP + 2]
    assert len(many) > sleep.SELF_SEARCH_TOP, many
    assert sleep.log_self_read(WHALE, [{"th": t} for t in many], how="search", now=NOW) == sleep.SELF_SEARCH_TOP
    assert sleep.log_self_read(WHALE, [{"th": t} for t in many], how="moment", now=NOW) == len(many)
    # 吸收进强度：记成 self
    st = sleep.load_strength_store(WHALE)
    st.pop("lastSearchAt", None)
    sleep.absorb_recall_log(WHALE, st, CORPUS, now=NOW + 1)
    assert any(e[1:] == ["recall", "self"] for e in st["items"][CORPUS.ths[i_fact2]]["events"]), st["items"][CORPUS.ths[i_fact2]]
    assert any(e[1:] == ["recall", "self"] for e in st["items"][CORPUS.ths[i_mom]]["events"])
    sl.write_bytes(sl_keep) if sl_keep else sl.unlink()
    ok("她自己翻：memory_read 给路径算整个本子、memory_search 算那一块、qq_recall 按编号、Read 给绝对路径也认；身份和工具集不算；吸收后是 self（记#5）")

    # ── 8. HTTP 接口（两个人一样）────────────────────────────────────────────────────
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
            with urllib.request.urlopen(req, timeout=60) as r:
                return r.status, json.loads(r.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read().decode("utf-8"))

    try:
        before_mem = memory_hashes()
        c, r = call("POST", "/sleep-replay", {"brain": "whale", "dryRun": True, "sleepId": "http-1"})
        assert c == 200 and r["ok"] and r["counts"]["reinforced"] >= 1 and r["dream"] and r["sleepId"] == "http-1", r
        c, r = call("POST", "/sleep-replay", {"brain": "whale", "dryRun": False})
        assert c == 400 and "dryRun" in r["error"], r
        c, r = call("POST", "/sleep-replay", {"brain": "whale", "phases": ["deep", "dream"]})
        assert c == 400
        c, r = call("POST", "/sleep-replay", {"brain": "陌生人"})
        assert c == 400 and "不认识的 brain" in r["error"]
        # 分两次跑（以后的脑电波状态机：先深睡、后做梦），报告按 sleepId 合并
        c, r = call("POST", "/sleep-replay", {"brain": "whale", "phases": ["deep"], "sleepId": "http-2"})
        assert c == 200 and [p["phase"] for p in r["phases"]] == ["deep"] and r["dream"] is None
        c, r = call("POST", "/sleep-replay", {"brain": "whale", "phases": ["rem"], "sleepId": "http-2"})
        assert c == 200 and [p["phase"] for p in r["phases"]] == ["deep", "rem"] and r["counts"]["reinforced"] >= 1 and r["counts"]["dreamFragments"] >= 2, r["counts"]
        c, r = call("GET", f"/strength?brain=whale&top=3&ids={r_hot['id']},{r_fact['id']}")
        assert c == 200 and r["ok"] and len(r["strongest"]) <= 3 and r["wiredIntoRecall"] is recall.USE_STRENGTH and set(r["items"]) == {r_hot["id"], r_fact["id"]}, r
        # night-1 是拿 NOW+60 的假时钟跑的，比上面这几次真时钟的都晚：「最近一次」按报告里的时间，不按文件名
        assert r["lastReplay"]["sleepId"] == "night-1" and r["reinforced"] >= 1, r["lastReplay"]
        recall._write_json_atomic(sleep.report_dir(WHALE) / "zzz-old.json", {"at": 1, "sleepId": "zzz-old"})
        assert sleep._last_report_meta(WHALE)["sleepId"] == "night-1", "文件名排在最后的不一定是最近的"
        (sleep.report_dir(WHALE) / "zzz-old.json").unlink()
        # 她自己搜（memory_recall 带 self:true）→ 前 3 条记进 search-log；不带 self 的（控制台、测试）不记
        n_before = len(sleep.search_log_file(WHALE).read_text(encoding="utf-8").splitlines())
        c, r = call("POST", "/search", {"brain": "whale", "query": "螺蛳粉 酸笋", "k": 5})
        assert c == 200 and r["ok"] and len(sleep.search_log_file(WHALE).read_text(encoding="utf-8").splitlines()) == n_before, r
        c, r = call("POST", "/search", {"brain": "whale", "query": "螺蛳粉 酸笋", "k": 5, "self": True})
        last = json.loads(sleep.search_log_file(WHALE).read_text(encoding="utf-8").splitlines()[-1])
        assert c == 200 and r["ok"] and 1 <= len(last["picks"]) <= sleep.SELF_SEARCH_TOP and last["picks"][0]["th"] == recall.text_hash(r["results"][0]["text"]), last
        c, r = call("POST", "/hippocampus/self-read", {"brain": "whale", "how": "read", "items": [{"path": "长期/关于老大.md"}], "query": "长期/关于老大"})
        assert c == 200 and r["ok"] and r["logged"] >= 1, r
        c, r = call("POST", "/self-read", {"brain": "whale", "items": "不是数组"})
        assert c == 400 and not r["ok"], r
        c, r = call("POST", "/self-read", {"brain": "陌生人", "items": []})
        assert c in (400, 404) and not r["ok"], r
        c, r = call("GET", "/dreams?brain=whale&n=2")
        assert c == 200 and len(r["dreams"]) == 2 and r["dreams"][0]["fragments"], r
        c, r2 = call("POST", "/dreams", {"brain": "whale", "n": 2})
        assert c == 200 and [d["sleepId"] for d in r2["dreams"]] == [d["sleepId"] for d in r["dreams"]], "POST 和 GET 一样"
        c, r = call("POST", "/sleep-replay", {"brain": "姐姐", "dryRun": True})
        assert c == 200 and r["ok"] and r["brain"] == "sister" and r["counts"]["candidates"] >= 1, r
        c, r = call("GET", "/strength?brain=sister")
        assert c == 200 and r["ok"] and r["brain"] == "sister"
        c, r = call("GET", "/dreams?brain=sister")
        assert c == 200 and r["ok"]
        assert memory_hashes() == before_mem, "HTTP 跑过也不改任何记忆文件"
        ok("HTTP：/sleep-replay（dryRun 只能 true、phases 可分两次跑、坏 brain 400）、/strength、/dreams 两个人一样；跑完记忆文件不变")
    finally:
        srv.shutdown()

    print(f"\n{passed} 项全部通过")
finally:
    shutil.rmtree(TMP, ignore_errors=True)
    shutil.rmtree(STORE_TMP, ignore_errors=True)
