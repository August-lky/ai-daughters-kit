"""海马体（brain/hippocampus.py + brain/service.py 的 GET /hippocampus/status）的测试。2026-11-06。
照 test-sleep-replay.py 的写法：全在临时目录里造数据，假的 embedding 模型（词袋哈希），记忆库也是临时的；不连活的服务、不碰真脑子。
覆盖：今天记了几件（瞬间按 at、经历库按 op；昨天的不算；日界按北京时间并扣掉本机时钟偏差）；想起几次（递过去的 / 她自己搜的）；
deep 才判「她用上了没有」（她回话里用了那段原话 → 用上，没满 12 分钟的算还没判）；最近一觉、遗忘曲线的概况；本子 / 库 / 向量各多大、
库里这个人的记忆条数和今天的事件；双轨对比全部和最近两天的比例；坏文件不拖累别的块；全程不写任何文件；两个人各算各的；HTTP 接口；
/hippocampus/recall、/search、/store 别名跟老路由一致；两边不一样时她用上了哪一边（store.usage_compare）。
单独跑：python scripts/test-hippocampus.py"""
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
import urllib.parse
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path

import numpy as np

BRAIN = Path(__file__).resolve().parent.parent / "brain"
sys.path.insert(0, str(BRAIN))
TMP = Path(tempfile.mkdtemp(prefix="hippocampus-test-"))
STORE_TMP = Path(tempfile.mkdtemp(prefix="hippocampus-store-"))
HTTP_DB = Path(tempfile.mkdtemp(prefix="hippocampus-http-"))   # /hippocampus/store 的写者用（写者一开就会动库，不进「全程只读」那一组）
os.environ["MEMORY_STORE_DB"] = str(STORE_TMP / "store.db")
os.environ["MEMORY_STORE_SHADOW"] = "0"
import hippocampus  # noqa: E402
import index as memindex  # noqa: E402
import recall  # noqa: E402
import service  # noqa: E402
import store as brain_store  # noqa: E402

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
DAY = 86400 * 1000
SKEW = 3 * 3600 * 1000                     # 本机时钟快 3 小时（跟真机器差不多）
# 「现在」：北京时间某天 15:00（真实时间），本机毫秒 = 真实 + 偏差
REAL_NOW = int(datetime.datetime(2026, 11, 6, 15, 0, tzinfo=memindex.BJ).timestamp() * 1000)
NOW = REAL_NOW + SKEW
REAL_DAY0 = int(datetime.datetime(2026, 11, 6, 0, 0, tzinfo=memindex.BJ).timestamp() * 1000)
DAY0 = REAL_DAY0 + SKEW


def w(rel, text):
    p = TMP / rel
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(text, encoding="utf-8")
    return p


def jl(rel, rows):
    w(rel, "\n".join(json.dumps(r, ensure_ascii=False) for r in rows) + "\n")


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
w("state/clock-skew.json", json.dumps({"skewMs": SKEW}))

W = "家/小鲸鱼/脑子"
MEM_TEXT = "老大说灯塔顶上的那盏旧铜灯是外婆留下来的，擦的时候要用软布顺着纹路擦"
w(f"{W}/身份/self.md", "## 我\n- 我是小鲸鱼，喜欢冰粉和夜里的电台。\n")
w(f"{W}/长期/关于老大.md", f"## 灯\n- {MEM_TEXT}。\n")
w(f"{W}/归档/旧.md", "- 归档里的不算本子。\n")
w("家/小鲸鱼/聊天记录/2026-11-05-老大.md", "- 21:00 **老大**：晚上好。\n")
# 瞬间：今天两段（私聊、群里），昨天北京时间 23:30 一段（本机时钟看已经是「今天」，扣了偏差才对），一行坏的
jl(f"{W}/瞬间/private_111.jsonl", [
    {"id": "m1", "at": DAY0 + 2 * 3600e3, "them": ["主人：早"], "me": ["早呀"]},
    {"id": "m0", "at": DAY0 - 30 * 60e3, "them": ["主人：晚安"], "me": ["晚安"]},
])
jl(f"{W}/瞬间/group_222.jsonl", [{"id": "m2", "at": DAY0 + 5 * 3600e3, "them": ["群友：hi"], "me": ["hi"]}])
with open(TMP / W / "瞬间" / "group_222.jsonl", "a", encoding="utf-8") as f:
    f.write("不是 json 的一行\n")
w(f"{W}/瞬间/压着.json", "{}")
# 经历库：今天新记 2、改说法 1、合并 1、归场景（scene）1；昨天新记 1；场景一个被并掉了
jl(f"{W}/经历/经历.jsonl", [
    {"at": DAY0 - DAY, "op": "add", "id": "e1", "v": 1, "item": {"id": "e1", "summary": "昨天的"}},
    {"at": DAY0 + 1000, "op": "add", "id": "e2", "v": 1, "item": {"id": "e2"}},
    {"at": DAY0 + 2000, "op": "add", "id": "e3", "v": 1, "item": {"id": "e3"}},
    {"at": DAY0 + 3000, "op": "update", "id": "e2", "v": 2, "item": {"id": "e2"}},
    {"at": DAY0 + 4000, "op": "merge", "id": "e1", "v": 2, "item": {"id": "e1"}},
    {"at": DAY0 + 5000, "op": "scene", "id": "e3", "v": 2, "item": {"id": "e3", "scene": "s1"}},
])
jl(f"{W}/经历/场景.jsonl", [
    {"at": DAY0, "op": "add", "id": "s1", "scene": {"id": "s1"}},
    {"at": DAY0, "op": "add", "id": "s2", "scene": {"id": "s2"}},
    {"at": DAY0 + 1, "op": "merge", "id": "s2", "scene": {"id": "s2", "dissolved": True, "mergedInto": "s1"}},
])
jl(f"{W}/经历/模式.jsonl", [{"at": DAY0, "op": "add", "id": "p1", "pattern": {"id": "p1"}}])
jl(f"{W}/经历/信念.jsonl", [{"at": DAY0, "op": "add", "id": "b1", "belief": {"id": "b1"}}, {"at": DAY0, "op": "add", "id": "b2", "belief": {"id": "b2"}}])
# 姐姐：只有一本本子，什么都没记过
S = "sister/home/脑子"
w(f"{S}/身份/我自己.md", "## 我\n- 我是克劳德姐姐，爱读书。\n")

memindex.build(WHALE, model=MODEL)
memindex.build(SISTER, model=MODEL)
CORPUS = recall.load_corpus(WHALE.db)
LAMP = next(i for i, r in enumerate(CORPUS.rows) if "铜灯" in r["text"])
TH = CORPUS.ths[LAMP]

# 想起：今天递过去 3 回（一回什么都没递）、昨天 1 回；一回在 5 分钟前（没满 12 分钟，还没判）；她自己搜了 1 回
T_USED = NOW - 2 * 3600e3
jl(f"{W}/.索引/recall-log.jsonl", [
    {"at": int(DAY0 - 3600e3), "mode": "private", "q": "昨天", "picks": [{"id": "x", "th": TH, "label": "长期/关于老大"}]},
    {"at": int(T_USED), "mode": "private", "q": "铜灯", "picks": [{"id": CORPUS.rows[LAMP]["id"], "th": TH, "label": "长期/关于老大"}]},
    {"at": int(NOW - 3 * 3600e3), "mode": "private", "q": "无关", "picks": []},
    {"at": int(NOW - 5 * 60e3), "mode": "private", "q": "刚刚", "picks": [{"id": CORPUS.rows[LAMP]["id"], "th": TH, "label": "长期/关于老大"}]},
])
jl(f"{W}/.索引/search-log.jsonl", [{"at": int(NOW - 3600e3), "q": "灯", "picks": [{"th": TH, "label": "长期/关于老大", "score": 0.5}]}])
# 睡眠整理报告 + 遗忘曲线概况
w(f"{W}/.索引/睡眠整理/2026-11-06.json", json.dumps({"sleepId": "2026-11-06", "at": int(DAY0 + 3600e3), "counts": {"reinforced": 7, "reviewed": 2, "mergeGroups": 1, "fade": 3, "demoted": 0, "dreamFragments": 2},
                                                   "strengthBefore": {"avg": 0.7}, "strengthAfter": {"avg": 0.72}}, ensure_ascii=False))
w(f"{W}/.索引/记忆强度.json", json.dumps({"updatedAt": int(DAY0 + 3600e3), "items": {}, "summary": {
    "total": 5, "avg": 0.72, "reinforced": 2, "demoted": 0, "bins": [{"from": 0, "to": 0.2, "n": 1}], "byLayer": {"当下": {"n": 3, "avg": 0.6, "halfLife": 14}},
    "usage": {"used": 1, "self": 0, "offered": 3, "replay": 4}}}, ensure_ascii=False))
# 双轨对比：妹妹最近两天 2 行（一行对上）、三天前 2 行（都对上）；姐姐 1 行
COMPARE = TMP / "state" / "store-recall-compare.jsonl"
jl("state/store-recall-compare.jsonl", [
    {"at": int(NOW - 3 * DAY), "brain": "whale", "overlap": 1.0, "top1Same": True, "recallOverlap": 1.0},
    {"at": int(NOW - 3 * DAY), "brain": "whale", "overlap": 0.8, "top1Same": True, "recallOverlap": None},
    {"at": int(NOW - 3600e3), "brain": "whale", "overlap": 0.4, "top1Same": True, "recallOverlap": 0.5},
    {"at": int(NOW - 60e3), "brain": "whale", "overlap": 0.2, "top1Same": False, "recallOverlap": 0.0},
    {"at": int(NOW - 60e3), "brain": "sister", "overlap": 0.6, "top1Same": False, "recallOverlap": None},
])
# 记忆库（临时）：镜像两个人的本子，再放几条今天 / 昨天的事件；她在递过去 3 分钟后的回话里用了那段原话
ST = brain_store.Store(STORE_TMP / "store.db")
ST.sync_brain(WHALE)
ST.sync_brain(SISTER)
ST.insert_events([brain_store.normalize_event(e) for e in [
    {"who": "fish", "kind": "msg_in", "chat": "private:111", "at": int(T_USED - 60e3), "text": "那盏灯怎么擦呀"},
    {"who": "fish", "kind": "msg_out", "chat": "private:111", "at": int(T_USED + 3 * 60e3), "text": "外婆留下来的旧铜灯，要用软布顺着纹路擦"},
    {"who": "fish", "kind": "msg_out", "chat": "private:111", "at": int(DAY0 - DAY), "text": "昨天的话"},
]])
ST.close()


def all_hashes():
    out = {}
    for root in (TMP, STORE_TMP):
        for p in sorted(root.rglob("*")):
            if p.is_file() and not p.name.endswith(("-wal", "-shm")):
                out[str(p)] = hashlib.sha256(p.read_bytes()).hexdigest()
    return out


try:
    before = all_hashes()
    # ── 1. 日界 ──
    assert hippocampus.day_start_ms(WHALE, NOW) == DAY0, (hippocampus.day_start_ms(WHALE, NOW), DAY0)
    assert hippocampus.day_start_ms(WHALE, DAY0 - 1) == DAY0 - DAY
    ok("日界：北京时间零点，扣掉本机时钟偏差再算（本机看是今天、其实是昨天 23:30 的不算今天）")

    st = hippocampus.status(WHALE, now=NOW, db_path=STORE_TMP / "store.db", compare_log=COMPARE)
    assert st["ok"] and st["brain"] == "whale" and st["day0"] == DAY0, st
    # ── 2. 记 ──
    enc = st["encode"]
    assert enc["moments"]["today"] == 2 and enc["moments"]["byPlace"] == {"私聊": 1, "群里": 1}, enc["moments"]
    assert enc["moments"]["total"] == 4, enc["moments"]          # 坏的一行也算一行（数的是行），压着.json 不算
    ex = enc["experiences"]
    assert ex["today"] == {"add": 2, "update": 1, "merge": 1}, ex
    assert ex["total"] == 3 and ex["scenes"] == 1 and ex["patterns"] == 1 and ex["beliefs"] == 2, ex
    ok("记：今天的瞬间按私聊 / 群里分；经历库今天新记 2、改说法 1、合并 1（归场景不算新记）；场景被并掉的不算")

    # ── 3. 想起 ──
    rc = st["recall"]
    assert rc["offered"] == {"calls": 2, "picks": 2, "nothing": 1}, rc["offered"]
    assert rc["self"] == {"calls": 1, "picks": 1}, rc["self"]
    u = rc["used"]
    assert u["used"] == 1 and u["notUsed"] == 0 and u["judged"] == 1 and u["rate"] == 1.0, u
    assert u["self"] == 1 and u["waiting"] == 1, u
    light = hippocampus.status(WHALE, now=NOW, deep=False, db_path=STORE_TMP / "store.db", compare_log=COMPARE)
    assert light["recall"]["used"] is None and "memories" not in light["store"]["db"], light["recall"]
    ok("想起：递过去 2 回（空的一回另算）、自己搜 1 回；deep 才判用上没有——回话里用了原话的算用上，5 分钟前的还没判；light 不判、不开库")

    # ── 4. 睡觉整理 ──
    con = st["consolidate"]
    assert con["lastSleep"]["sleepId"] == "2026-11-06" and con["lastSleep"]["reinforced"] == 7 and con["lastSleep"]["fade"] == 3, con
    assert con["strength"]["avg"] == 0.72 and con["strength"]["weak"] == 1 and con["strength"]["usage"]["replay"] == 4, con
    ok("睡觉整理：最近一觉加固 7、该淡化 3；遗忘曲线的概况（弱的几条、各层、用法次数）")

    # ── 5. 存 ──
    sto = st["store"]
    assert sto["notebooks"]["files"] == 2, sto["notebooks"]       # 身份/self.md、长期/关于老大.md；归档、.索引 不算
    assert sto["chatLogs"]["files"] == 1 and sto["vectors"]["bytes"] > 0, sto
    db = sto["db"]
    assert db["exists"] and db["bytes"] > 0 and db["memories"]["active"] >= 2, db
    assert db["eventsTodayByKind"].get("msg_out") == 1 and db["eventsTodayByKind"].get("msg_in") == 1, db
    cmp_ = sto["compare"]
    assert cmp_["all"]["n"] == 4 and cmp_["all"]["top1Same"] == 0.75, cmp_
    assert cmp_["recent"]["n"] == 2 and cmp_["recent"]["top1Same"] == 0.5 and cmp_["recent"]["recallOverlap"] == 0.25, cmp_
    assert cmp_["running"] is True
    ok("存：本子 2 本（归档不算）、聊天记录、向量；库里她的记忆条数和今天的事件；双轨全部 75%、最近两天 50% 对上第一条")

    # ── 6. 两个人各算各的；什么都没有也不抛 ──
    ss = hippocampus.status(SISTER, now=NOW, db_path=STORE_TMP / "store.db", compare_log=COMPARE)
    assert ss["encode"]["moments"]["today"] == 0 and ss["encode"]["experiences"]["total"] == 0, ss["encode"]
    assert ss["recall"]["offered"]["calls"] == 0 and ss["consolidate"]["lastSleep"] is None and ss["consolidate"]["strength"] is None, ss
    assert ss["store"]["compare"]["all"]["n"] == 1 and ss["store"]["notebooks"]["files"] == 1, ss["store"]
    ok("姐姐：各算各的，没记过、没睡过的块给空，不借妹妹的数")

    # ── 7. 坏文件只坏那一块 ──
    bad = TMP / W / ".索引" / "记忆强度.json"
    keep = bad.read_bytes()
    orig = hippocampus.consolidate_part
    hippocampus.consolidate_part = lambda b: (_ for _ in ()).throw(RuntimeError("坏了"))
    try:
        sb = hippocampus.status(WHALE, now=NOW, deep=False, compare_log=COMPARE)
    finally:
        hippocampus.consolidate_part = orig
    assert "error" in sb["consolidate"] and sb["encode"]["moments"]["today"] == 2, sb["consolidate"]
    assert bad.read_bytes() == keep
    ok("一块读坏了只那块给 error，别的照常")

    # ── 8. HTTP ──
    for b in (WHALE, SISTER):
        service.state_of(b).update(ready=True, chunks=3, built_at=time.time())
    hippocampus._cache.clear()
    srv = ThreadingHTTPServer(("127.0.0.1", 0), service.Handler)
    port = srv.server_address[1]
    threading.Thread(target=srv.serve_forever, daemon=True).start()

    def get(path):
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{port}{path}", timeout=60) as r:
                return r.status, json.loads(r.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read().decode("utf-8"))

    code, body = get("/hippocampus/status?brain=whale&deep=0")
    assert code == 200 and body["ok"] and body["brain"] == "whale" and body["deep"] is False, body
    assert body["service"]["up"] is True and body["service"]["ready"] is True and body["service"]["chunks"] == 3, body["service"]
    assert set(body["parts"]) == {"encode", "store", "recall", "consolidate"}, body["parts"]
    code2, body2 = get("/hippocampus/status?brain=whale&deep=0")
    assert code2 == 200 and "cachedMs" in body2, body2
    code, body = get("/hippocampus/status?brain=" + urllib.parse.quote("姐姐") + "&deep=0")
    assert code == 200 and body["brain"] == "sister", body
    code, body = get("/hippocampus/status?brain=nobody")
    assert code == 400 and not body["ok"], body
    ok("HTTP：/hippocampus/status 给状态 + 四部分 + 服务自己在不在；60 秒内走缓存；认别名；不认识的 brain 400")

    # ── 9. 别名：/hippocampus/recall、/search、/store 跟老路由返回一致 ──
    def post(path, body):
        req = urllib.request.Request(f"http://127.0.0.1:{port}{path}", data=json.dumps(body, ensure_ascii=False).encode("utf-8"), method="POST",
                                     headers={"content-type": "application/json; charset=utf-8"})
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                return r.status, json.loads(r.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read().decode("utf-8"))

    service._model_state["model"] = MODEL
    q = {"brain": "whale", "query": "灯塔顶上那盏旧铜灯怎么擦", "mode": "private", "log": False}
    a, b = post("/recall", q), post("/hippocampus/recall", q)
    assert a[0] == 200 and a == b and a[1]["items"], (a, b)
    assert post("/hippocampus/recall", {"brain": "whale", "query": ""}) == post("/recall", {"brain": "whale", "query": ""})
    assert post("/hippocampus/recall", {"brain": "nobody", "query": "x"}) == post("/recall", {"brain": "nobody", "query": "x"})
    s = {"brain": "whale", "query": "铜灯", "k": 2}
    a, b = post("/search", s), post("/hippocampus/search", s)
    assert a[0] == 200 and a == b and a[1]["results"], (a, b)
    service.state_of(WHALE)["ready"] = False
    a, b = post("/recall", q), post("/hippocampus/recall", q)
    assert a[0] == 503 and a == b, (a, b)
    service.state_of(WHALE)["ready"] = True
    assert "灯塔顶上那盏" not in (TMP / W / ".索引" / "recall-log.jsonl").read_text(encoding="utf-8"), "log:false 两条路由都不写日志"

    brain_store._writer = brain_store.StoreWriter(HTTP_DB / "store.db", log=lambda _m: None)
    brain_store._writer.start()
    brain_store._writer.call(lambda st: None)        # 等库建好
    try:
        code, old = get("/store/stats")
        code2, new = get("/hippocampus/store?brain=whale")
        assert code == 200 and code2 == 200, (old, new)
        assert all(new[k] == old[k] for k in old if k != "writer"), {k: (old[k], new.get(k)) for k in old if new.get(k) != old[k]}
        assert set(old) <= set(new) and new["brain"] == "whale" and new["part"]["compare"]["all"]["n"] == 4 and new["part"]["notebooks"]["files"] == 2, new
        code, sis = get("/hippocampus/store?brain=sister")
        assert code == 200 and sis["brain"] == "sister" and sis["part"]["compare"]["all"]["n"] == 1, sis
        code, none = get("/hippocampus/store?brain=nobody")
        assert code == 400 and not none["ok"], none
    finally:
        brain_store._writer.stop()
        brain_store._writer = None
    srv.shutdown()
    ok("别名：/hippocampus/recall、/search 跟老路由一字不差（成功、空问题、不认识的脑子、索引没好都一样）；/hippocampus/store 带 /store/stats 原样的字段 + 这个人的对照")

    # ── 10. 两边不一样时她用上了哪一边 ──
    OUT = next(i for i, r in enumerate(CORPUS.rows) if "冰粉" in r["text"])
    lamp_id, other_id = CORPUS.rows[LAMP]["id"], CORPUS.rows[OUT]["id"]
    T2 = T_USED - 3600e3                # 这一回她什么也没回
    ulog = TMP / "state" / "usage-compare.jsonl"
    jl("state/usage-compare.jsonl", [
        # 不一样：老的挑了铜灯（真递过去了），新的挑了冰粉；她回话用上了铜灯那段 → 老的赢
        {"at": int(T_USED) + 2000, "tookMs": 2000, "brain": "whale", "pipe": 2, "recallProd": [lamp_id], "recallNew": [other_id], "offered": [lamp_id]},
        # 反过来：新的挑了铜灯（没递给她），老的挑了冰粉 → 新的赢，用上了但不是递过去的
        {"at": int(T_USED) + 2000, "tookMs": 2000, "brain": "whale", "pipe": 2, "recallProd": [other_id], "recallNew": [lamp_id], "offered": [other_id]},
        # 不一样但她没回话：两边都没用上
        {"at": int(T2), "tookMs": 0, "brain": "whale", "pipe": 2, "recallProd": [lamp_id], "recallNew": [other_id]},
        # 一样的：不算不一样
        {"at": int(T2), "tookMs": 0, "brain": "whale", "pipe": 2, "recallProd": [lamp_id], "recallNew": [lamp_id]},
        # 老管线量的、别人的、刚刚的（没满 12 分钟）、块已经不在索引里的
        {"at": int(T_USED), "brain": "whale", "recallProd": [lamp_id], "recallNew": [other_id]},
        {"at": int(T_USED), "brain": "sister", "pipe": 2, "recallProd": [lamp_id], "recallNew": [other_id]},
        {"at": int(NOW - 60e3), "tookMs": 100, "brain": "whale", "pipe": 2, "recallProd": [lamp_id], "recallNew": [other_id]},
        {"at": int(T2), "tookMs": 0, "brain": "whale", "pipe": 2, "recallProd": ["不在了"], "recallNew": []},
    ])
    u = brain_store.usage_compare(WHALE, now=NOW, log_path=ulog)
    assert u["rows"] == 5 and u["differ"] == 4 and u["waiting"] == 1 and u["lost"] == 1 and u["reachable"] is True, u
    assert u["old"] == {"picks": 3, "used": 1, "offered": 2, "usedOffered": 1}, u["old"]
    assert u["new"] == {"picks": 3, "used": 1, "offered": 0, "usedOffered": 0}, u["new"]
    assert u["wins"] == {"old": 1, "new": 1, "both": 0, "neither": 2}, u["wins"]
    assert brain_store.usage_compare(WHALE, now=NOW, log_path=ulog) == u, "再算一遍一样（判过的走缓存）"
    us = brain_store.usage_compare(SISTER, now=NOW, log_path=ulog)
    assert us["rows"] == 1 and us["lost"] == 2 and us["old"]["picks"] == 0, us   # 只看她自己那一行（块在妹妹的索引里，她这边判不了）
    empty = brain_store.usage_compare(WHALE, now=NOW, log_path=TMP / "state" / "没有这个文件.jsonl")
    assert empty["rows"] == 0 and empty["differ"] == 0, empty
    # 接进状态：deep 才有 usage；fixed 只算修过的管线量的
    fixed_log = TMP / "state" / "usage-compare.jsonl"
    d = hippocampus.compare_part(WHALE, NOW, deep=True, compare_log=fixed_log)
    assert d["usage"]["differ"] == 4 and d["fixed"]["n"] == 6 and d["all"]["n"] == 7, d
    light2 = hippocampus.compare_part(WHALE, NOW, deep=False, compare_log=fixed_log)
    assert "usage" not in light2 and light2["fixed"]["n"] == 6, light2
    ulog.unlink()
    ok("谁被用上：只比修过的管线、满 12 分钟的；老的 / 新的各用上几段、其中真递过去的几段单列；一样的不算；块不在了算 lost；deep 才进状态")

    after = all_hashes()
    assert before == after, [k for k in set(before) | set(after) if before.get(k) != after.get(k)]
    ok("全程只读：跑前跑后所有文件（含记忆库）一个字节没变")
finally:
    shutil.rmtree(TMP, ignore_errors=True)
    shutil.rmtree(STORE_TMP, ignore_errors=True)
    shutil.rmtree(HTTP_DB, ignore_errors=True)

print(f"\n{passed} 组全部通过")
