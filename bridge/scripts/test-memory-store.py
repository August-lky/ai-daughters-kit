"""记忆库（brain/store.py + brain/service.py 的 /events /store/*）的测试——全在临时目录里造假的脑子和假的库，用假的 embedding 模型
（词袋哈希），不连活的服务、不加载真模型、不碰真的脑子和真的 store.db。2026-10-30 记忆迁 SQLite 第一阶段。
覆盖：events 禁改禁删、回填去重（重复跑 / 追加一行只多一条 / 同一分钟同样的话两条都留）、时间和会话 key 的换算、live 接上后回填截止、
import-md 的字段（复用 index 的切块 / 私聊 / 权重 / 块号）、增量同步只动变了的（想起次数不丢、消失标 gone、回来复活）、
FTS5 中文三字以上走全文、两字退回 LIKE、想起次数从 recall 事件累加、导出导入往返、单写者队列、HTTP 接口、影子召回对比。
单独跑：python scripts/test-memory-store.py
（客户端 spool 补发的测试在 scripts/test-event-log.mjs。）"""
import datetime
import hashlib
import json
import re
import shutil
import sqlite3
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
import store  # noqa: E402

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
TMP = Path(tempfile.mkdtemp(prefix="memory-store-test-"))
SKEW = 10_800_000          # 3 小时


def w(rel, text):
    p = TMP / rel
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(text, encoding="utf-8", newline="\n")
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
NOW = time.time()
W = "家/小鲸鱼/脑子"

# ── 造数据 ────────────────────────────────────────────────────────────────
w("config.json", json.dumps({"ownerQQ": 111111, "snowluma": {"selfUin": 333333}, "houseGroups": {"222222": "小房子"}}))
w("sister/config.json", json.dumps({"fishQQ": 333333, "selfQQ": 444444, "ownerQQ": 111111, "groupAliases": {"222222": "小房子"}}))
w("state/clock-skew.json", json.dumps({"skewMs": SKEW}))
w(f"{W}/身份/self.md", "## 我\n- 我是小鲸鱼，喜欢螺蛳粉和夜里的电台。\n")
w(f"{W}/长期/关于老大.md", "## 口味\n- 老大特别爱吃螺蛳粉，每周五晚上都要煮一碗，还要加酸笋和炸蛋，吃完还要喝一大杯冰可乐才满足。\n- 老大在武汉做游戏开发，最近在赶一个新版本，常常加班到很晚，回家路上经常顺手买一份夜宵。\n")
w(f"{W}/笔记/香菜.md", "## 口味的事\n- 老大不喜欢香菜，点菜的时候一定要提醒别放香菜。\n")
w("共享/合写/半只耳朵/正文.md", "## 第一节\n- 老大爱吃螺蛳粉，半只耳朵的小女孩听不全那个字。\n")
w("家/妈妈/memory.md", "- 妈妈的记忆：老大爱吃螺蛳粉，团子是橘猫。\n")
w("家/小鲸鱼/聊天记录/2020-03-03-老大.md",
  "# 小鲸鱼和老大（3月3日 周二）\n\n- 07:33 **老大**：早~\n- 07:34 **小鲸鱼**：早，今天这雾浓得像谁忘了擦玻璃\n- 07:34 **小鲸鱼**：路上能看清吗，别一头扎进雾里去\n"
  "- 07:34 **小鲸鱼**：路上能看清吗，别一头扎进雾里去\n- 07:35 **老大**：事已至此，先洗漱吧\n")
w("家/小鲸鱼/聊天记录/2020-03-03-群小房子.md", "# 小鲸鱼在群「小房子」\n\n- 00:09 **小鲸鱼**：我这边熄灯了，明天六点零六见\n- 00:09 **舰长**：六点零六，记住了\n")
w("家/小鲸鱼/聊天记录/2020-03-03-抖音老大.md", "- 06:54 **小鲸鱼**：[分享了一个抖音视频 @源气泡漫话]\n")
jl(f"{W}/瞬间/private_111111.jsonl", [
    {"id": "aaaaaaaaaa01", "at": int((NOW - 9 * 86400) * 1000), "key": "private:111111", "them": ["主人：我今天去看了海，海边风很大，我想起你说想看海"], "me": ["那你拍一张给我看看"],
     "inner": "他记得我说过想看海，心里软了一下", "mood": {"v": 82, "top": "开心、甜蜜", "d": 1, "dd": 5}, "felt": "被惦记着，特别暖", "source": "live"},
    {"id": "aaaaaaaaaa02", "at": int((NOW - 3 * 86400) * 1000), "key": "private:111111", "them": ["主人：测试一下明早的天气预报准不准"], "me": ["应该准吧"], "source": "extract"},
])
jl(f"{W}/瞬间/group_222222.jsonl", [
    {"id": "bbbbbbbbbb01", "at": int((NOW - 12 * 86400) * 1000), "key": "group:222222", "them": ["群友小明：小鲸鱼你推荐的那首民谣歌曲真好听"], "me": ["喜欢就好呀"], "source": "extract"},
])
jl("state/hormones-fish.jsonl", [
    {"at": "2020-03-02T23:00:00.000Z", "bj": "2020-03-03 05:00", "day": "2020-03-03", "asleep": False, "lv": {"sleepy": 0.5, "stress": 0.1}, "p": {"ownerPing": 0}},
    {"at": "2020-03-02T23:05:00.000Z", "bj": "2020-03-03 05:05", "day": "2020-03-03", "asleep": False, "lv": {"sleepy": 0.4, "stress": 0.2}, "p": {"ownerPing": 0.1}},
])
jl("state/tool-calls.jsonl", [
    {"type": "call", "time": "2020-03-02T23:10:00.000Z", "key": "group:222222", "sessionId": "session-x", "tool": "mcp__snowluma__qq_send_message", "args": "{\"messages\":[\"hi\"]}"},
    {"type": "result", "time": "2020-03-02T23:10:01.000Z", "key": "group:222222", "sessionId": "session-x", "tool": "mcp__snowluma__qq_send_message", "ok": True, "error": None},
])
th_probe = recall.text_hash("- 老大特别爱吃螺蛳粉，每周五晚上都要煮一碗，还要加酸笋和炸蛋，吃完还要喝一大杯冰可乐才满足。")
jl(f"{W}/.索引/recall-log.jsonl", [
    {"at": 1583190000000, "mode": "private", "q": "螺蛳粉", "picks": [{"id": "x1", "th": "aaaaaaaaaaaa", "label": "占位", "score": 0.5, "preview": "…"}]},
])
w(f"{W}/.索引/睡眠整理/2020-03-03.json", json.dumps({"version": 1, "brain": "whale", "sleepId": "2020-03-03", "at": 1583200000000, "dryRun": True, "applied": False,
                                                   "window": {"since": 1, "until": 2}, "counts": {"reinforced": 3}}))
w("sister/聊天记录/2020-03-03-老大.md", "- 21:00 **老大**：我明天要去武汉出差\n- 21:01 **姐姐**：好，放心去。\n")
w("sister/聊天记录/2020-03-03.md", "- 21:05 **小鲸鱼**：姐姐在吗\n- 21:06 **姐姐**：在\n")
w("sister/聊天记录/2020-03-04-说说.md", "- 08:36 **姐姐**：（发了条说说）今天天气不错\n")
w("sister/home/脑子/身份/我自己.md", "## 我\n- 我是克劳德姐姐，爱读书，爱整理笔记。\n")

memindex.build(WHALE, model=MODEL)
memindex.build(SISTER, model=MODEL)

DB = TMP / "state" / "memory-store" / "store.db"
ST = store.Store(DB)


def q1(sql, *a):
    return ST.conn.execute(sql, a).fetchone()


def qa(sql, *a):
    return ST.conn.execute(sql, a).fetchall()


def bj_ms(y, mo, d, h, mi):
    return int(datetime.datetime(y, mo, d, h, mi, tzinfo=memindex.BJ).timestamp() * 1000 + SKEW)


try:
    # ── 1. events 只追加：禁改禁删 ────────────────────────────────────────────
    row = store.normalize_event({"who": "fish", "kind": "note", "chat": "private:1", "at": 1700000000000, "text": "原话", "meta": {"a": 1}, "hormone": {"stress": 0.2}, "eid": "e-1"})
    assert ST.insert_events([row]) == 1
    assert ST.insert_events([row]) == 0, "同一个 eid 再进来：去重，不报错"
    for sql in ("UPDATE events SET text='改了' WHERE dedup='live:e-1'", "DELETE FROM events WHERE dedup='live:e-1'", "UPDATE events SET at=1"):
        try:
            ST.conn.execute(sql)
            raise AssertionError(f"居然改动成功了：{sql}")
        except sqlite3.DatabaseError as exc:
            assert "只追加" in str(exc), exc
    assert q1("SELECT text, owner, meta, hormone, source FROM events WHERE dedup='live:e-1'") == ("原话", "whale", '{"a":1}', '{"stress":0.2}', "live")
    ok("events 只追加：UPDATE / DELETE 被触发器拦住；同一个 eid 重复进来只算一条；fish 映射成 whale，meta / hormone 存成 JSON")

    # ── 2. 入库前的整理 ─────────────────────────────────────────────────────
    for bad in ({"who": "nobody", "kind": "msg_in"}, {"who": "fish", "kind": ""}, {"who": "fish", "kind": "带空格 的"}):
        try:
            store.normalize_event(bad)
            raise AssertionError(f"该拒绝：{bad}")
        except ValueError:
            pass
    e = store.normalize_event({"who": "sister", "kind": "msg_out", "text": "x" * 20000, "at": "不是数字"})
    assert e[0] == "sister" and abs(e[1] - store.now_ms()) < 5000 and len(e[4]) == store.MAX_TEXT
    try:
        store.normalize_event({"who": "fish", "kind": "msg_in"}, strict_at=True)
        raise AssertionError("回填的事件没有时间该拒绝")
    except ValueError:
        pass
    ok("入库整理：who / kind 不合格拒绝；at 不合理用现在（回填要严格）；text 截到上限")

    # ── 3. 回填事件 ─────────────────────────────────────────────────────────
    r1 = ST.backfill_events(WHALE)
    by = {k: v for k, v in r1.items()}
    n_chat = qa("SELECT COUNT(*) FROM events WHERE owner='whale' AND kind IN ('msg_in','msg_out')")[0][0]
    assert n_chat == 5 + 2 + 1 and not any(k.startswith("_") for k in r1), (n_chat, r1)       # 老大 5 行 + 群 2 行 + 抖音 1 行
    assert q1("SELECT COUNT(*) FROM events WHERE kind='hormone'")[0] == 2 and q1("SELECT COUNT(*) FROM events WHERE kind='tool'")[0] == 2
    assert q1("SELECT COUNT(*) FROM events WHERE kind='moment'")[0] == 3 and q1("SELECT COUNT(*) FROM events WHERE kind='recall'")[0] == 1
    assert q1("SELECT COUNT(*) FROM events WHERE kind='sleep' AND owner='whale'")[0] == 1
    # 时间：北京 2020-03-03 07:33 → 本机毫秒（+ 时钟偏差）；同一分钟里第二条起 +1ms 排序
    first = q1("SELECT at, chat, kind, meta FROM events WHERE text='早~'")
    assert first[0] == bj_ms(2020, 3, 3, 7, 33) and first[1] == "private:111111" and first[2] == "msg_in", first
    assert json.loads(first[3])["who"] == "老大"
    mins = [r[0] for r in qa("SELECT at FROM events WHERE text LIKE '%路上能看清吗%' ORDER BY at")]
    assert len(mins) == 2 and mins[1] - mins[0] == 1 and mins[0] // 60000 == bj_ms(2020, 3, 3, 7, 34) // 60000, "同一分钟同样的话：两条都留，各差 1ms"
    out = q1("SELECT kind FROM events WHERE text LIKE '早，今天这雾%'")
    assert out[0] == "msg_out", "小鲸鱼自己说的是 msg_out"
    assert q1("SELECT chat FROM events WHERE text LIKE '我这边熄灯了%'")[0] == "group:222222", "群名「小房子」对到群号"
    assert q1("SELECT chat FROM events WHERE text LIKE '%分享了一个抖音视频%'")[0] == "douyin:dm"
    # 激素：hormone 列放 lv 快照，meta 放别的字段
    hz = q1("SELECT at, hormone, meta FROM events WHERE kind='hormone' ORDER BY at LIMIT 1")
    assert hz[0] == int(datetime.datetime(2020, 3, 2, 23, 0, tzinfo=datetime.timezone.utc).timestamp() * 1000) and json.loads(hz[1])["sleepy"] == 0.5 and json.loads(hz[2])["day"] == "2020-03-03"
    # 瞬间：会话 key 取自瞬间自己的 key
    mo = q1("SELECT chat, text, dedup FROM events WHERE kind='moment' AND dedup LIKE '%aaaaaaaaaa01'")
    assert mo[0] == "private:111111" and "看了海" in mo[1] and mo[2] == "moment:private_111111:aaaaaaaaaa01"
    ok("回填：聊天记录 / 瞬间 / 激素 / 工具调用 / 想起 / 睡眠整理 都进了 events；时间换算对（北京时间 + 时钟偏差）、会话 key 对、收发方向对")

    before = q1("SELECT COUNT(*), MAX(id) FROM events")
    r2 = ST.backfill_events(WHALE)
    assert r2 == {} and q1("SELECT COUNT(*), MAX(id) FROM events") == before, "文件没变：整个跳过"
    r3 = ST.backfill_events(WHALE, force=True)
    assert r3 == {} and q1("SELECT COUNT(*), MAX(id) FROM events") == before, "强制重读：dedup 挡住，一条不多"
    with open(TMP / "家/小鲸鱼/聊天记录/2020-03-03-老大.md", "a", encoding="utf-8", newline="\n") as f:
        f.write("- 07:36 **小鲸鱼**：去吧\n")
    r4 = ST.backfill_events(WHALE)
    assert sum(r4.values()) == 1 and q1("SELECT COUNT(*) FROM events")[0] == before[0] + 1, r4
    ok("回填可重复跑：没变的文件跳过，强制重读不重复，追加一行只多一条")

    # live 事件接上之后：回填只补到 live 最早那条之前
    live_at = bj_ms(2020, 3, 3, 7, 36)
    ST.insert_events([store.normalize_event({"who": "fish", "kind": "msg_out", "chat": "private:111111", "at": live_at, "text": "live 的一条", "eid": "L1"})])
    with open(TMP / "家/小鲸鱼/聊天记录/2020-03-03-老大.md", "a", encoding="utf-8", newline="\n") as f:
        f.write("- 07:37 **老大**：好的\n- 07:38 **小鲸鱼**：嗯\n")
    r5 = ST.backfill_events(WHALE)
    assert r5.get("_skippedBecauseLive", 0) >= 3 and q1("SELECT COUNT(*) FROM events WHERE text='好的'")[0] == 0, r5
    ok("live 接上后：同一个人的聊天记录回填截止在 live 最早那一分钟之前（07:36 起的 md 行不再补，不重复）")

    # ── 4. import-md：字段 ─────────────────────────────────────────────────
    memindex.build(WHALE, model=MODEL)                  # 聊天记录追加过，索引重建一次，块号才和现在的 md 对得上
    m1 = ST.sync_memories(WHALE)
    assert m1["inserted"] > 0 and m1["gone"] == 0 and m1["unchanged"] == 0, m1
    chunk_ids = {r[0] for r in sqlite3.connect(WHALE.db).execute("SELECT id FROM chunks")}
    mem_ids = {r[0] for r in qa("SELECT chunk_id FROM memories WHERE owner='whale' AND gone=0")}
    assert mem_ids == chunk_ids, "memories 的 chunk_id 就是 vectors.db 里的块号（向量复用，不重算）"
    sources = {r[0] for r in qa("SELECT path FROM memories WHERE owner='whale'")}
    assert not any("合写" in s or "妈妈" in s or "半只耳朵" in s for s in sources)
    m = dict(zip(("type", "kind", "content", "path", "heading", "importance", "visibility", "source_chat", "chunk_id", "content_hash", "th", "archived", "recall_count", "event_ids", "label"),
                 q1("SELECT type, kind, content, path, heading, importance, visibility, source_chat, chunk_id, content_hash, th, archived, recall_count, event_ids, label "
                    "FROM memories WHERE owner='whale' AND content LIKE '%酸笋%'")))
    assert m["type"] == "long" and m["kind"] == "长期" and m["path"] == "长期/关于老大" and m["heading"] == "口味", m
    corpus_row = next(r for r in recall.load_corpus(WHALE.db).rows if "酸笋" in r["text"])
    assert m["chunk_id"] == corpus_row["id"] and m["importance"] == corpus_row["weight"] and m["label"] == corpus_row["label"]
    assert m["th"] == recall.text_hash(corpus_row["text"]) and m["visibility"] == "public" and m["archived"] == 0 and m["recall_count"] == 0 and m["event_ids"] == "[]"
    assert q1("SELECT type FROM memories WHERE owner='whale' AND kind='身份'")[0] == "identity"
    assert q1("SELECT type FROM memories WHERE owner='whale' AND path='笔记/香菜'")[0] == "note"
    # 私聊标注沿用现有规则：老大私聊的聊天记录 / 私聊瞬间 = private，群 = public
    assert q1("SELECT visibility, source_chat, type FROM memories WHERE path='聊天记录/2020-03-03-老大'") == ("private", "private:111111", "chatlog")
    assert q1("SELECT visibility, source_chat FROM memories WHERE path='聊天记录/2020-03-03-群小房子'") == ("public", "group:222222")
    mo = q1("SELECT type, visibility, source_chat, event_ids, emotion, emotion_strength, created_at FROM memories WHERE kind='瞬间' AND content LIKE '%看了海%'")
    assert mo[0] == "moment" and mo[1] == "private" and mo[2] == "private:111111" and mo[4] and mo[5] > 0.5 and mo[6]
    ev_id = q1("SELECT id FROM events WHERE dedup='moment:private_111111:aaaaaaaaaa01'")[0]
    assert json.loads(mo[3]) == [ev_id], "瞬间那条记忆的 event_ids 指回 events 里对应的事件"
    ok("import-md：条数 / 块号和 vectors.db 一致；小说和妈妈的不进；type、path、heading、importance、th、私聊标注、source_chat 都对；瞬间关联到事件，带情绪")

    # ── 5. 增量同步：只动变了的 ─────────────────────────────────────────────
    synced_before = dict(qa("SELECT path, MAX(synced_at) FROM memories WHERE owner='whale' GROUP BY path"))
    time.sleep(0.01)
    m2 = ST.sync_memories(WHALE)
    assert m2["changedSources"] == 0 and m2["inserted"] == 0 and m2["unchanged"] > 0
    # 想起过一次：recall_count 记在这行上；之后改本子，内容没变的条目要保住它
    ST.conn.execute("UPDATE memories SET recall_count=3, last_recalled_at=5 WHERE owner='whale' AND content LIKE '%酸笋%'")
    p = TMP / W / "长期/关于老大.md"
    p.write_text("## 口味\n- 老大特别爱吃螺蛳粉，每周五晚上都要煮一碗，还要加酸笋和炸蛋，吃完还要喝一大杯冰可乐才满足。\n- 老大换了新工作，现在在杭州做游戏开发，最近很忙，每天都在公司待到半夜才回家休息。\n", encoding="utf-8", newline="\n")
    time.sleep(0.01)
    m3 = ST.sync_memories(WHALE)
    assert m3["changedSources"] == 1 and m3["inserted"] == 1 and m3["gone"] == 1 and m3["updated"] == 1, m3
    assert q1("SELECT recall_count, last_recalled_at FROM memories WHERE content LIKE '%酸笋%'") == (3, 5), "内容没变的条目：想起次数不丢"
    assert q1("SELECT gone FROM memories WHERE content LIKE '%常常加班到很晚%'")[0] == 1 and q1("SELECT chunk_id FROM memories WHERE content LIKE '%常常加班到很晚%'")[0] is None
    assert q1("SELECT gone FROM memories WHERE content LIKE '%杭州%'")[0] == 0
    after = dict(qa("SELECT path, MAX(synced_at) FROM memories WHERE owner='whale' GROUP BY path"))
    changed_paths = [k for k in after if after[k] != synced_before.get(k)]
    assert changed_paths == ["长期/关于老大"], changed_paths
    # 回滚：旧条目回来 = 复活（同一行），不新增
    p.write_text("## 口味\n- 老大特别爱吃螺蛳粉，每周五晚上都要煮一碗，还要加酸笋和炸蛋，吃完还要喝一大杯冰可乐才满足。\n- 老大在武汉做游戏开发，最近在赶一个新版本，常常加班到很晚，回家路上经常顺手买一份夜宵。\n", encoding="utf-8", newline="\n")
    m4 = ST.sync_memories(WHALE)
    assert m4["inserted"] == 0 and q1("SELECT gone FROM memories WHERE content LIKE '%常常加班到很晚%'")[0] == 0, m4
    # 整个文件没了：全标 gone
    (TMP / W / "笔记/香菜.md").unlink()
    m5 = ST.sync_memories(WHALE)
    assert m5["gone"] == 1 and q1("SELECT gone FROM memories WHERE path='笔记/香菜'")[0] == 1
    ok("增量同步：没变的出处整个跳过；改了一个文件只动那一个，内容没变的条目沿用旧行（想起次数不丢）；删掉的条目标 gone、回来的复活；文件没了全标 gone")

    # ── 6. FTS5：三字以上走全文，两字退回 LIKE ────────────────────────────────
    h = ST.search_memories("whale", "螺蛳粉")
    assert h and h[0]["mode"] == "fts" and h[0]["rank"] is not None
    texts = [q1("SELECT content FROM memories WHERE id=?", x["id"])[0] for x in h]
    assert all("螺蛳粉" in t for t in texts), texts
    h2 = ST.search_memories("whale", "酸笋")                    # 两个字：退回 LIKE
    assert h2 and h2[0]["mode"] == "like" and h2[0]["rank"] is None and "酸笋" in q1("SELECT content FROM memories WHERE id=?", h2[0]["id"])[0]
    assert ST.search_memories("whale", "笋") and ST.search_memories("whale", "笋")[0]["mode"] == "like"
    h3 = ST.search_memories("whale", "老大是不是又想吃螺蛳粉了，还要加酸笋")   # 整句：三字滑窗 OR，命中越多越靠前
    assert h3 and h3[0]["mode"] == "fts" and "酸笋" in q1("SELECT content FROM memories WHERE id=?", h3[0]["id"])[0], h3
    assert ST.search_memories("whale", '"螺蛳粉" OR (') is not None, "引号 / 括号不会弄坏查询"
    assert ST.search_memories("whale", "") == [] and ST.search_memories("whale", "根本不存在的词语啊") == []
    assert not [x for x in ST.search_memories("sister", "螺蛳粉")], "两人共用一个库，owner 隔开"
    # 改了内容，FTS 跟着变（外部内容表的触发器）
    ST.conn.execute("UPDATE memories SET content=content||'哈密瓜冰沙' WHERE owner='whale' AND content LIKE '%酸笋%'")
    assert ST.search_memories("whale", "哈密瓜冰沙")
    ok("FTS5：三字以上走全文（整句按三字滑窗 OR、命中多的在前）；两字和单字退回 LIKE；特殊字符不弄坏；两人隔开；改内容全文索引跟着变")

    # ── 7. 想起次数：从 recall 事件累加 ─────────────────────────────────────
    ST.conn.execute("UPDATE memories SET recall_count=0, last_recalled_at=NULL")
    ST.kv_set("recall_agg_id:whale", 0)
    ths = [r[0] for r in qa("SELECT th FROM memories WHERE owner='whale' AND content LIKE '%武汉%' AND gone=0")]
    assert ths
    ST.insert_events([store.normalize_event({"who": "fish", "kind": "recall", "at": 1700000001000, "text": "武汉", "eid": "R1", "meta": {"mode": "private", "picks": [{"id": "z", "th": ths[0]}]}}),
                      store.normalize_event({"who": "fish", "kind": "recall", "at": 1700000002000, "text": "武汉", "eid": "R2", "meta": {"mode": "private", "picks": [{"id": "z", "th": ths[0]}, {"id": "pressed:aaaaaaaaaa01", "epId": "aaaaaaaaaa01", "pressed": True}]}})])
    ST.refresh_recall_stats("whale")
    assert q1("SELECT recall_count, last_recalled_at FROM memories WHERE th=?", ths[0]) == (2, 1700000002000)
    assert q1("SELECT recall_count FROM memories WHERE kind='瞬间' AND content LIKE '%看了海%'")[0] == 1, "压着的事按 epId 对到瞬间"
    ST.refresh_recall_stats("whale")
    assert q1("SELECT recall_count FROM memories WHERE th=?", ths[0])[0] == 2, "增量：同样的事件不会重复累加"
    ST.refresh_recall_stats("whale", full=True)
    assert q1("SELECT recall_count FROM memories WHERE th=?", ths[0])[0] == 2
    ok("想起次数：recall 事件的 picks 按文字指纹累加到记忆上（增量不重复、全量重算一致），压着的事按 epId 对应")

    # ── 8. 姐姐：同一个库，owner 隔开 ───────────────────────────────────────
    ST.sync_brain(SISTER)
    assert q1("SELECT chat FROM events WHERE text='姐姐在吗'")[0] == "private:333333", "姐姐没后缀的那份是跟小鲸鱼的"
    assert q1("SELECT kind, chat FROM events WHERE text LIKE '%发了条说说%'") == ("msg_out", "qzone")
    assert q1("SELECT kind FROM events WHERE owner='sister' AND text='姐姐在吗'")[0] == "msg_in" and q1("SELECT kind FROM events WHERE owner='sister' AND text='在'")[0] == "msg_out"
    assert q1("SELECT COUNT(*) FROM memories WHERE owner='sister' AND gone=0")[0] == len(list(sqlite3.connect(SISTER.db).execute("SELECT id FROM chunks")))
    ok("姐姐：同一个库，owner 区分；她的聊天记录按她的名字分收发；说说归 qzone")

    # ── 9. 导出 / 导入往返（备份用）─────────────────────────────────────────
    out_dir = TMP / "export"
    c_all = store.export_events(ST, out_dir / "all", everything=True)
    c1 = store.export_events(ST, out_dir)
    c2 = store.export_events(ST, out_dir)
    def ev_lines(d, owner="whale"):           # 2026-11-12 按月拆，2026-12-08 改按天：events-<owner>/<YYYY-MM-DD>.jsonl
        return [l for f in store._event_files(d, owner) for l in f.read_text(encoding="utf-8").splitlines()]
    assert c1 == c2 and c_all["whale"] > c1["whale"] > 3 and list((out_dir / "events-whale").glob("*.jsonl")), (c_all, c1, c2)
    assert not (out_dir / "events-whale.jsonl").exists() and len(ev_lines(out_dir)) == c1["whale"]
    assert all(re.fullmatch(r"\d{4}-\d{2}-\d{2}", p.stem) for p in (out_dir / "events-whale").glob("*.jsonl"))
    # 2026-12-08：之前按月导出的旧文件，再导一次要清掉；按月的旧备份照样能导回来
    (out_dir / "events-whale" / "2020-01.jsonl").write_text("", encoding="utf-8")
    store.export_events(ST, out_dir)
    assert not (out_dir / "events-whale" / "2020-01.jsonl").exists()
    kinds = {(json.loads(l)["kind"], json.loads(l)["source"] == "live") for l in ev_lines(out_dir)}
    assert ("hormone", False) in kinds and ("tool", False) in kinds and ("msg_out", True) in kinds, kinds
    assert not any(k in ("msg_in", "msg_out", "moment") and not live for k, live in kinds), "默认不带能从 md 重新生成的消息和瞬间；live 的照带"
    ST2 = store.Store(TMP / "restore.db")
    a1 = store.import_events(ST2, out_dir / "all")
    a2 = store.import_events(ST2, out_dir / "all")
    assert a1 == c_all and a2 == {"whale": 0, "sister": 0}, (a1, a2)
    assert ST2.conn.execute("SELECT COUNT(*) FROM events").fetchone()[0] == sum(c_all.values())
    ST2.close()
    legacy_dir = out_dir / "legacy"           # 旧备份（一人一个文件）照样能恢复
    legacy_dir.mkdir()
    for o in ("whale", "sister"):
        (legacy_dir / f"events-{o}.jsonl").write_text("".join(l + "\n" for l in ev_lines(out_dir / "all", o)), encoding="utf-8", newline="\n")
    ST4 = store.Store(TMP / "restore-legacy.db")
    assert store.import_events(ST4, legacy_dir) == c_all
    ST4.close()
    ST3 = store.Store(TMP / "restore2.db")          # 默认导出 + 重新 sync = 恢复到差不多一样
    store.import_events(ST3, out_dir)
    ST3.backfill_events(WHALE)
    assert ST3.conn.execute("SELECT COUNT(*) FROM events WHERE owner='whale'").fetchone()[0] >= c_all["whale"] - 3
    ST3.close()
    ok("导出导入：事件导出成 jsonl（每人一份、默认不带能从 md 重新生成的消息和瞬间、live 的照带），全量导出恢复条数一致、重复导入不重复；默认导出 + 重新回填也能恢复")

    # ── 9b. 被瞬间文件挤掉的瞬间：只剩库里一份，备份要带上（2026-11-06 记#8）───────────
    mf = WHALE.moments / "group_222222.jsonl"
    mf_keep = mf.read_bytes()
    mf.write_text("", encoding="utf-8")
    store.export_events(ST, out_dir / "trimmed")
    gone_rows = [json.loads(l) for l in ev_lines(out_dir / "trimmed")]
    assert [r["dedup"] for r in gone_rows if r["kind"] == "moment"] == ["moment:group_222222:bbbbbbbbbb01"], "挤掉的要导出，还在文件里的不导"
    assert store.export_events(ST, out_dir / "trimmed2", everything=True)["whale"] == c_all["whale"]
    mf.write_bytes(mf_keep)
    ok("备份：瞬间文件里已没有的瞬间跟着导出，还在文件里的不重复带")

    # ── 9c. 瞬间换指纹写法，老行迁过来；时钟偏差再抖也不换行（2026-11-06 记#4）─────────
    import hashlib as _hl
    import os
    import re
    import sleep as _sleep

    def old_th(t):
        return _hl.sha1(re.sub(r"\s+", "", str(t or ""))[:300].encode("utf-8")).hexdigest()[:12]

    def old_ch(t):
        return store.sha1(store._norm_text(t))

    MDB = TMP / "migrate.db"
    os.environ["MEMORY_STORE_DB"] = str(MDB)
    M = store.Store(MDB)
    M.sync_memories(WHALE)
    M.conn.execute("DELETE FROM kv")
    rows = M.conn.execute("SELECT id, content, json_extract(meta,'$.epId') FROM memories WHERE owner='whale' AND kind='瞬间' AND gone=0").fetchall()
    assert len(rows) == 3, rows
    mid, text, ep = next(r for r in rows if r[2] == "aaaaaaaaaa01")
    # 造出老样子：活的行是老指纹；同一个瞬间换过一回字，留下一行 gone（带想起次数）
    other = re.sub(r"^\d{2}/\d{2} \d{2}:\d{2} ", "01/01 00:01 ", text)
    M.begin()
    for rid, t, _e in rows:
        M.conn.execute("UPDATE memories SET th=?, content_hash=? WHERE id=?", (old_th(t), old_ch(t), rid))
    M.conn.execute("UPDATE memories SET recall_count=2, last_recalled_at=100 WHERE id=?", (mid,))
    cols = "owner, type, kind, content, path, heading, label, recall_count, last_recalled_at, content_hash, th, meta, gone, visibility"
    M.conn.execute(f"INSERT INTO memories ({cols}) SELECT owner, type, kind, ?, path, heading, label, 3, 200, ?, ?, meta, 1, visibility FROM memories WHERE id=?",
                   (other, old_ch(other), old_th(other), mid))
    M.commit()
    # 记忆强度：两个老指纹各有历史，迁完并成一条
    sf = _sleep.strength_file(WHALE)
    sf.parent.mkdir(parents=True, exist_ok=True)
    sf.write_text(json.dumps({"version": 1, "brain": "whale", "lastLogAt": 0, "usage": 1, "items": {
        old_th(text): {"events": [[1000, "replay", "n1"], [1500, "offered"]], "label": "瞬间 · 新"},
        old_th(other): {"events": [[500, "recall", "used"], [1000, "replay", "n1"]], "label": "瞬间 · 老", "gone": True},
        "keepme000000": {"events": [[1, "offered"]], "label": "笔记/x"}}}, ensure_ascii=False), encoding="utf-8")
    before = sf.read_bytes()
    dry = _sleep.migrate_moment_th(WHALE, dry=True)
    assert dry["moved"] == 2 and dry["merged"] == 1 and sf.read_bytes() == before, dry
    d0 = M.conn.execute("SELECT SUM(recall_count) FROM memories").fetchone()[0]
    M.close()
    RO = store.Store(MDB, readonly=True)
    dst = RO.migrate_moment_hash("whale", dry=True)
    assert dst["mergedMoments"] == 1 and dst["recallsMerged"] == 3 and dst["changed"] == 4, dst
    RO.close()
    M = store.Store(MDB)
    assert M.conn.execute("SELECT SUM(recall_count) FROM memories").fetchone()[0] == d0, "干跑不写"
    r = _sleep.migrate_moment_th(WHALE)
    assert r["moved"] == 2 and r["merged"] == 1 and sf.with_name(sf.name + ".bak-th-1106").read_bytes() == before, r
    j = json.loads(sf.read_text(encoding="utf-8"))
    new_th = recall.text_hash(text)
    assert j["thVersion"] == _sleep.TH_VERSION and set(j["items"]) == {new_th, "keepme000000"}, j["items"]
    assert j["items"][new_th]["events"] == [[500, "recall", "used"], [1000, "replay", "n1"], [1500, "offered"]], j["items"][new_th]
    assert "gone" not in j["items"][new_th]
    assert _sleep.migrate_moment_th(WHALE).get("skipped"), "只迁一次"
    stats = M.sync_memories(WHALE)
    assert stats["gone"] == 0 and stats["inserted"] == 0, stats       # 老行认得回来，不会全判成没了
    live = M.conn.execute("SELECT th, recall_count, last_recalled_at, content_hash FROM memories WHERE id=?", (mid,)).fetchone()
    assert live[0] == new_th and live[1] == 5 and live[2] == 200, live
    assert M.conn.execute("SELECT COUNT(*) FROM memories WHERE owner='whale' AND kind='瞬间' AND gone=1 AND recall_count>0").fetchone()[0] == 0
    assert M.migrate_moment_hash("whale").get("skipped") and len(json.loads(M.kv_get("th_moved:whale"))) == 4
    # 时钟偏差再变：字跟着变，行不换、指纹不变、不算没了
    (TMP / "state").mkdir(exist_ok=True)
    skew_file = TMP / "state" / "clock-skew.json"
    skew_keep = skew_file.read_bytes() if skew_file.exists() else None
    skew_file.write_text(json.dumps({"skewMs": 60_000}), encoding="utf-8")
    moved_rows = memindex.collect_rows(WHALE)
    stats = M.sync_memories(WHALE, rows=moved_rows)
    assert stats["gone"] == 0 and stats["inserted"] == 0 and stats["updated"] >= 3, stats
    row = M.conn.execute("SELECT th, content FROM memories WHERE id=?", (mid,)).fetchone()
    expect = next(x["text"] for x in moved_rows if (x.get("meta") or {}).get("epId") == "aaaaaaaaaa01")
    assert row[0] == new_th and row[1] == expect and row[1] != text, row
    # 老事件里瞬间的 th 是老的，想起次数按块号认
    M.insert_events([store.normalize_event({"owner": "whale", "at": 5000, "kind": "recall", "text": "x", "source": "live", "dedup": "t-old-th",
                                            "meta": {"picks": [{"id": M.conn.execute("SELECT chunk_id FROM memories WHERE id=?", (mid,)).fetchone()[0], "th": old_th(text), "label": "瞬间 · 老"}]}})])
    M.refresh_recall_stats("whale")
    assert M.conn.execute("SELECT recall_count, last_recalled_at FROM memories WHERE id=?", (mid,)).fetchone() == (6, 5000)
    M.close()
    if skew_keep is None:
        skew_file.unlink()
    else:
        skew_file.write_bytes(skew_keep)
    sf.unlink()
    sf.with_name(sf.name + ".bak-th-1106").unlink()
    del os.environ["MEMORY_STORE_DB"]
    ok("瞬间换指纹：干跑不写；真跑留底、只跑一次、两边历史并成一条、想起次数并回活行；之后时钟偏差再变也不换行；老事件按块号认（记#4）")

    # ── 10. 单写者队列 ─────────────────────────────────────────────────────
    logs = []
    wq = store.StoreWriter(TMP / "writer.db", batch=50, log=logs.append)
    wq.start()
    assert wq.alive() and wq.thread_id() not in (None, threading.get_ident())
    N_THREADS, PER = 8, 120
    errs = []

    def producer(k):
        try:
            ok_n, bad_n, _ = wq.put_events([{"who": "fish" if k % 2 else "sister", "kind": "msg_in", "chat": f"group:{k}", "text": f"t{k}-{i}", "eid": f"{k}-{i}"} for i in range(PER)])
            assert ok_n == PER and bad_n == 0
            wq.put_events([{"who": "fish", "kind": "msg_in", "text": "重复的", "eid": "dup"}] * 3)       # 同一个 eid 反复进来
        except Exception as exc:  # noqa: BLE001
            errs.append(exc)

    ts = [threading.Thread(target=producer, args=(k,)) for k in range(N_THREADS)]
    [t.start() for t in ts]
    [t.join() for t in ts]
    assert not errs, errs
    tid = wq.call(lambda st: threading.get_ident())
    assert tid == wq.thread_id() != threading.get_ident(), "所有写库的活都在同一个线程里做"
    n_in = wq.call(lambda st: st.conn.execute("SELECT COUNT(*) FROM events").fetchone()[0])
    assert n_in == N_THREADS * PER + 1, f"call 排在事件后面：此时事件已全部写完（{n_in}），重复 eid 只留一条"
    # 别的线程拿写者的连接去写：sqlite3 自己拦
    try:
        wq._store.insert_events([store.normalize_event({"who": "fish", "kind": "note", "text": "偷写"})])
        raise AssertionError("别的线程居然写进去了")
    except sqlite3.ProgrammingError:
        pass
    # 不合格的被拒、不影响别的；call 里抛的错原样回来
    ok_n, bad_n, first = wq.put_events([{"who": "x", "kind": "msg_in"}, {"who": "fish", "kind": "msg_in", "text": "好的", "eid": "fine"}])
    assert (ok_n, bad_n) == (1, 1) and first
    try:
        wq.call(lambda st: 1 / 0)
        raise AssertionError("该抛错")
    except ZeroDivisionError:
        pass
    assert wq.call(lambda st: st.conn.execute("SELECT COUNT(*) FROM events WHERE text='好的'").fetchone()[0]) == 1 and wq.alive()
    full = store.StoreWriter(TMP / "full.db", max_queue=3)         # 没启动：队列只进不出
    assert full.put_events([{"who": "fish", "kind": "note", "text": str(i)} for i in range(5)])[:2] == (3, 2)
    s = wq.stats()
    assert s["written"] == N_THREADS * PER + 2 and s["errors"] >= 1 and s["pending"] == 0, s
    # 同步请求合并：连着请求只排一个（20 秒内不会再来第二次）
    wq.request_sync(WHALE)
    wq.request_sync(WHALE)
    assert wq.call(lambda st: st.kv_get("last_sync:whale") is not None) is True
    wq.stop()
    assert not wq.alive()
    ok("单写者：8 个线程并发入队，所有写都在同一个写线程里，call 排在事件后面、重复 eid 只一条；别的线程写会被拦；坏事件被拒不影响别的；队列有上限；同步请求合并")

    # ── 11. 影子召回对比 ───────────────────────────────────────────────────
    memindex.build(WHALE, model=MODEL)
    ST.sync_brain(WHALE, force=True)
    n_log_before = len((TMP / W / ".索引/recall-log.jsonl").read_text(encoding="utf-8").splitlines())
    log_p = TMP / "state/store-recall-compare.jsonl"
    res = store.recall_compare(WHALE, "老大是不是又想吃螺蛳粉了", MODEL, n=3, now=NOW, db_path=DB, log_path=log_p)
    assert res["ok"] and 0.0 <= res["overlap"] <= 1.0 and res["prod"] and res["new"]
    assert res["new"][0]["id"] in {r[0] for r in qa("SELECT chunk_id FROM memories WHERE owner='whale'")}
    assert res["top1Same"] is True and res["overlap"] >= 0.66, res          # 同样的数据、同样的权重：前几条应该基本一致
    line = json.loads(log_p.read_text(encoding="utf-8").splitlines()[-1])
    assert line["brain"] == "whale" and line["q"].startswith("老大是不是") and "overlap" in line and "recallOverlap" in line
    assert len((TMP / W / ".索引/recall-log.jsonl").read_text(encoding="utf-8").splitlines()) == n_log_before, "影子对比不写现有的 recall-log"
    assert store.recall_compare(WHALE, "", MODEL, db_path=DB, log_path=log_p)["ok"] is False
    ok(f"影子召回对比：新管线前 3 条和现有的重合率 {res['overlap']}、第一条一致，结果追加写 jsonl，不动现有的 recall-log")

    # ── 11b. 修过的四处差异（2026-11-06，方案第三节）──────────────────────────
    assert line["pipe"] == store.SHADOW_PIPE and "offered" not in line
    res2 = store.recall_compare(WHALE, "老大爱吃螺蛳粉", MODEL, n=3, now=NOW, db_path=DB, log_path=log_p, offered=["块一"])
    assert json.loads(log_p.read_text(encoding="utf-8").splitlines()[-1])["offered"] == ["块一"] and res2["pipe"] == store.SHADOW_PIPE
    rd = store.Store(DB, readonly=True)
    try:
        corpus = recall.load_corpus(WHALE.db)
        q = "老大是不是又想吃螺蛳粉了"
        sims = recall._query_sims(corpus, MODEL, [q])
        ranked = store.shadow_rank(rd, WHALE, corpus, q, sims, NOW)
        prod = {h["id"]: h for h in recall.rank(corpus, WHALE, [(1.0, q)], sims, now=NOW, demote=recall.load_demote(WHALE))}
        prod = {h["id"]: h for h in recall.apply_strength(corpus, WHALE, list(prod.values()), now=NOW)}
        for h in ranked:
            p = prod[h["id"]]
            assert abs(h["kw"] - p["kw"]) < 1e-9, ("关键词分同 recall._coverage", h["label"], h["kw"], p["kw"])
            assert abs(h["imp"] - p["imp"]) < 1e-9, ("重要度都读索引的 weight", h["label"])
            assert abs(h["graph"] - p["graph"]) < 1e-9, ("同源邻居按整个脑子数", h["label"], h["graph"], p["graph"])
            assert abs(h["ret"] - p["ret"]) < 1e-9, ("同一份 StrengthView", h["label"], h["ret"], p["ret"])
            assert abs(h["score"] - p["score"]) < 1e-9, ("总分一模一样", h["label"], h["score"], p["score"])
        # 强度只算她用上的：递过去没用上的（recall 事件）不再加固。库里塞一条 recall 事件，新管线的保持率不变
        before_ret = {h["id"]: h["ret"] for h in ranked}
        target = ranked[0]
        ST.insert_events([store.normalize_event({"who": "fish", "kind": "recall", "at": int(NOW * 1000) - 60000, "eid": "shadow-recall-1",
                                                 "meta": {"picks": [{"th": corpus.ths[target["i"]], "label": "x"}]}})])
        again = store.shadow_rank(rd, WHALE, corpus, q, sims, NOW)
        assert {h["id"]: h["ret"] for h in again} == before_ret, "库里的 recall 事件不再算加固"
        # 候选：2 个字的词 FTS5 查不到，靠 2 字词查库；FTS5 + 向量都没有的块也进得来
        two = "酸笋"
        hits = rd.search_memories("whale", two, limit=5)
        assert hits and hits[0]["mode"] == "like"
        cid = next(c for c in rd.search_short_grams("whale", [two]))
        assert corpus.rows[next(i for i, r in enumerate(corpus.rows) if r["id"] == cid)]["text"].count(two) >= 1
        assert rd.search_short_grams("whale", []) == [] and rd.search_short_grams("sister", [two]) == []
        no_vec = np.zeros(corpus.n, dtype=np.float32)            # 向量那路给不出像样的（n_cand=1 只拿第一块）
        far = "我说酸笋这个事吧"                                  # 含 2 字词，3 字一截对不上「加酸笋」那块
        assert corpus.rows[0]["id"] != cid and not rd.search_memories("whale", far, limit=1)
        got = {h["id"] for h in store.shadow_rank(rd, WHALE, corpus, far, no_vec, NOW, n_cand=1)}
        assert cid in got, "2 字词查库进了候选"
        # 没进库的块（索引有、库里没有）不算：新管线的候选只从库里来
        ST.conn.execute("UPDATE memories SET gone=1 WHERE owner='whale' AND chunk_id=?", (cid,))
        ST.conn.commit()
        assert cid not in {h["id"] for h in store.shadow_rank(rd, WHALE, corpus, far, no_vec, NOW, n_cand=1)}
        ST.conn.execute("UPDATE memories SET gone=0 WHERE owner='whale' AND chunk_id=?", (cid,))
        ST.conn.commit()
    finally:
        rd.close()
    ok("影子修过：关键词分、重要度、同源邻居、强度、总分都跟 /search 一样；库里的 recall 事件不再算加固；2 字词能查库进候选；没进库的不算；日志带 pipe 和真递过去的块")

    # ── 12. HTTP 接口（用服务自己的 Handler，写者指到临时库）────────────────────
    import service  # noqa: E402
    store._writer = store.StoreWriter(TMP / "http.db")
    store._writer.start()
    service._model_state["model"] = MODEL
    for b in memindex.config().brains.values():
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
        except urllib.error.HTTPError as exc:
            return exc.code, json.loads(exc.read().decode("utf-8"))

    try:
        code, r = call("POST", "/events", {"events": [
            {"who": "fish", "kind": "msg_in", "chat": "group:222222", "at": 1700000000000, "text": "HTTP 来的", "eid": "h1", "hormone": {"stress": 0.3}},
            {"who": "sister", "kind": "tool", "text": "x", "eid": "h2"}, {"who": "??", "kind": "msg_in"}]})
        assert code == 200 and r["queued"] == 2 and r["rejected"] == 1, r
        code, r = call("POST", "/events", {"who": "fish", "kind": "note", "text": "单条也行", "eid": "h3"})
        assert code == 200 and r["queued"] == 1, r
        code, r = call("POST", "/events", {"who": "??", "kind": "note"})
        assert code == 400 and r["ok"] is False, r
        store._writer.call(lambda st: None)                        # 等队列写完
        code, r = call("GET", "/store/stats")
        assert code == 200 and r["events"]["live"]["whale"]["n"] == 2 and r["events"]["live"]["sister"]["n"] == 1 and r["writer"]["alive"], r
        code, r = call("POST", "/store/sync", {"brain": "whale"})
        assert code == 200 and r["memories"]["inserted"] > 0 and r["events"]["added"] > 0, r
        code, r = call("POST", "/store/sync", {"brain": "sister", "wait": False})
        assert code == 200 and r["ok"] is True
        code, r = call("POST", "/store/sync", {"brain": "不认识"})
        assert code == 400
        store._writer.call(lambda st: None)
        code, r = call("POST", "/store/recall-compare", {"brain": "whale", "query": "老大爱吃螺蛳粉", "n": 3})
        assert code == 200 and r["ok"] and r["new"], r
        code, r = call("POST", "/store/recall-compare", {"brain": "whale", "query": ""})
        assert code == 400
        # 现有接口原样（影子不改 /recall 的返回）
        code, r = call("POST", "/recall", {"brain": "whale", "query": "老大是不是又想吃螺蛳粉了", "mode": "private", "log": False})
        assert code == 200 and "items" in r and "lines" in r
        code, r = call("POST", "/search", {"brain": "whale", "query": "螺蛳粉", "k": 2})
        assert code == 200 and r["results"]
    finally:
        srv.shutdown()
        store._writer.stop()
    ok("HTTP：POST /events（批量 / 单条 / 坏的被拒）、GET /store/stats、POST /store/sync（等 / 不等）、POST /store/recall-compare 都通；/recall /search 照旧")

    print(f"\n全部通过：{passed} 项")
finally:
    ST.close()
    shutil.rmtree(TMP, ignore_errors=True)
