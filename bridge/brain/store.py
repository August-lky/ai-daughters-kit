"""
记忆存储（SQLite）第一阶段：事件日志 + 记忆镜像。2026-10-30 老大批：今天就迁，趁早。

两个人（小鲸鱼 whale / 姐姐 sister）共用一个库，owner 字段区分。位置：<root>/state/memory-store/store.db
（在脑子目录之外，brain-guard 不会当成脑子内容；备份见 scripts/backup-her.mjs 的「状态/记忆库」导出）。WAL。

这一阶段是**双轨并行**：.md 仍是记忆的真相来源，SQLite 是镜像 + 事件日志；她们的任何行为都不变，
也不改 /recall 的返回。几天后看影子召回对比（见下）再决定切换。

两张核心表
  events    只追加。触发器禁止 UPDATE / DELETE。每条消息、回复、工具调用、激素读数、想起、睡眠整理……
            字段：id、owner、at（本机毫秒，和瞬间 / 激素一样，没扣时钟偏差）、kind、chat、text、meta(JSON)、
            hormone(JSON 快照，可空)、source（live 或回填自哪个文件）、dedup（回填重复跑不重复插）。
            kind：msg_in msg_out tool hormone note recall sleep dream moment explore music watch …
  memories  从 .md / 瞬间 / 她 remember 过的事镜像出来的、会变的条目。切块、日期、私聊、权重全部复用 index.py 的
            collect_rows，不另写一套。字段：owner、type、content、path+heading（指回 .md 原处）、created_at、
            last_recalled_at、recall_count、importance、emotion、source_chat、visibility、event_ids、chunk_id
            （指回 vectors.db 的块，向量直接复用不重算）、archived、content_hash。
            条目从 .md 里消失不删行：gone=1（想起次数等历史还在，回来了会复活）。
  memories_fts  FTS5，trigram 分词（SQLite ≥3.34）。查询 3 个字以上走 FTS5，少于 3 个字退回 LIKE。

单写者：服务进程里所有写库都走 StoreWriter 这一个线程（队列，批量串行写）。sqlite3 连接就是在那个线程里建的，
别的线程拿去写会直接报错——这是故意的。读（统计、检索、影子对比）每次另开一个只读连接，WAL 下不挡写。

同步（sync）：事件回填（聊天记录 md、瞬间、激素、工具调用、想起、睡眠整理、逛过的……按文件 stat 判断变没变）
+ 记忆镜像（按每个出处的内容指纹，只动变了的）+ 想起次数。重建索引或睡眠整理后服务会顺手请求一次。
**live 事件接上之后**：同一个人的同一类事件，回填只补到 live 最早那条之前，不会重复。

影子召回对比（recall_compare）：FTS5 + 2 字词查库 + 现有向量出候选，打分同现有 recall（2026-11-06 修过，见 shadow_rank），前 N 条和现有的比重合率，
追加写 state/store-recall-compare.jsonl。usage_compare 再看两边不一样时她用上了哪一边。

用法（命令行）：
  python store.py sync [--brain whale|sister|all] [--force]     回填事件 + 镜像记忆 + 想起次数
  python store.py import-md [--brain …] [--force]               只镜像记忆
  python store.py backfill-events [--brain …] [--force]         只回填事件
  python store.py stats
  python store.py search "文字" [--brain whale]                  FTS5 / LIKE 检索（调试）
  python store.py migrate-moments --dry [--brain …]              瞬间换指纹写法（记#4）：只数不写；真跑由记忆服务起来时自己做
  python store.py export --out 目录 [--all]                      事件导出成 jsonl（备份用；默认不带能从 md 重新生成的消息和瞬间）
  python store.py import-events --in 目录                        从 jsonl 补回事件（恢复用，按 dedup 去重）
环境变量 MEMORY_STORE_DB 可改库位置（测试用）。
"""
import hashlib
import json
import os
import queue
import re
import sqlite3
import sys
import threading
import time
from collections import Counter, defaultdict, namedtuple
from datetime import datetime
from pathlib import Path

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))
import index as memindex  # noqa: E402
import recall as brain_recall  # noqa: E402

SCHEMA_VERSION = 1
OWNERS = ("whale", "sister")
WHO_MAP = {"fish": "whale", "whale": "whale", "sister": "sister"}
MAX_TEXT = 8000                 # 单条事件文字上限（客户端会先截到更短）
MAX_META_JSON = 20000
MAX_HORMONE_JSON = 8000
SYNC_MIN_GAP_S = 20.0           # 两次自动同步至少隔这么久（重建索引很频繁，聊天一条就重建一次）
TICK_EVERY_S = 600.0            # 没有重建也每 10 分钟同步一次（激素、想起这些文件不触发重建）
COMPARE_LOG_KEEP = 1000
# 镜像时从 md 算出来、要跟库里比对的列（跟 _memory_values 的键同名；全一样就不 UPDATE）
# 2026-11-06 记#4：content 也比——瞬间的 content_hash 不算开头的时间和后补的感受，这两样变了行不换，但字要跟上
_SYNC_COLS = ("type", "kind", "content", "heading", "label", "created_at", "importance",
              "source_chat", "visibility", "chunk_id", "meta", "th")
_MemRow = namedtuple("_MemRow", "gone emotion_missing cols")   # 库里现有的一行（比对用）

TYPE_OF = {"身份": "identity", "长期": "long", "人": "person", "日子": "daily", "最近": "short",
           "笔记": "note", "聊天记录": "chatlog", "瞬间": "moment", "记过的事": "remembered", "梦": "dream"}

SCHEMA = """
CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    owner TEXT NOT NULL CHECK (owner IN ('whale','sister')),
    at INTEGER NOT NULL,
    kind TEXT NOT NULL,
    chat TEXT NOT NULL DEFAULT '',
    text TEXT NOT NULL DEFAULT '',
    meta TEXT,
    hormone TEXT,
    source TEXT NOT NULL DEFAULT 'live',
    dedup TEXT NOT NULL,
    ingested_at INTEGER NOT NULL,
    UNIQUE (owner, dedup)
);
CREATE INDEX IF NOT EXISTS events_owner_at ON events (owner, at);
CREATE INDEX IF NOT EXISTS events_kind ON events (owner, kind, at);
CREATE INDEX IF NOT EXISTS events_chat ON events (chat, at);
CREATE TRIGGER IF NOT EXISTS events_no_update BEFORE UPDATE ON events
BEGIN SELECT RAISE(ABORT, 'events 只追加：不许改'); END;
CREATE TRIGGER IF NOT EXISTS events_no_delete BEFORE DELETE ON events
BEGIN SELECT RAISE(ABORT, 'events 只追加：不许删'); END;

CREATE TABLE IF NOT EXISTS memories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    owner TEXT NOT NULL CHECK (owner IN ('whale','sister')),
    type TEXT NOT NULL,
    kind TEXT NOT NULL,
    content TEXT NOT NULL,
    path TEXT NOT NULL,
    heading TEXT NOT NULL DEFAULT '',
    label TEXT NOT NULL DEFAULT '',
    created_at INTEGER,
    last_recalled_at INTEGER,
    recall_count INTEGER NOT NULL DEFAULT 0,
    importance REAL,
    emotion TEXT,
    emotion_strength REAL,
    source_chat TEXT NOT NULL DEFAULT '',
    visibility TEXT NOT NULL DEFAULT 'public',
    event_ids TEXT NOT NULL DEFAULT '[]',
    chunk_id TEXT,
    archived INTEGER NOT NULL DEFAULT 0,
    gone INTEGER NOT NULL DEFAULT 0,
    gone_at INTEGER,
    content_hash TEXT NOT NULL,
    th TEXT,
    meta TEXT,
    synced_at INTEGER
);
CREATE INDEX IF NOT EXISTS memories_owner ON memories (owner, gone, archived);
CREATE INDEX IF NOT EXISTS memories_path ON memories (owner, path);
CREATE INDEX IF NOT EXISTS memories_th ON memories (owner, th);
CREATE UNIQUE INDEX IF NOT EXISTS memories_chunk ON memories (owner, chunk_id) WHERE chunk_id IS NOT NULL;

CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts USING fts5(content, content='memories', content_rowid='id', tokenize='trigram');
CREATE TRIGGER IF NOT EXISTS memories_ai AFTER INSERT ON memories BEGIN
    INSERT INTO memories_fts(rowid, content) VALUES (new.id, new.content);
END;
CREATE TRIGGER IF NOT EXISTS memories_ad AFTER DELETE ON memories BEGIN
    INSERT INTO memories_fts(memories_fts, rowid, content) VALUES ('delete', old.id, old.content);
END;
CREATE TRIGGER IF NOT EXISTS memories_au AFTER UPDATE OF content ON memories BEGIN
    INSERT INTO memories_fts(memories_fts, rowid, content) VALUES ('delete', old.id, old.content);
    INSERT INTO memories_fts(rowid, content) VALUES (new.id, new.content);
END;

CREATE TABLE IF NOT EXISTS sync_files (owner TEXT NOT NULL, path TEXT NOT NULL, digest TEXT NOT NULL, n INTEGER, synced_at INTEGER, PRIMARY KEY (owner, path));
CREATE TABLE IF NOT EXISTS event_sources (owner TEXT NOT NULL, path TEXT NOT NULL, size INTEGER, mtime_ns INTEGER, n INTEGER, synced_at INTEGER, PRIMARY KEY (owner, path));
CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT);
"""


# ───────────────────────────── 小工具 ─────────────────────────────

def now_ms():
    return int(time.time() * 1000)


def sha1(s):
    return hashlib.sha1(str(s).encode("utf-8")).hexdigest()


def _dumps(obj):
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":"), default=str)


def _json_or_none(obj, limit):
    """对象 → JSON 字符串；太大的换成带头部的截断说明。空返回 None。"""
    if obj is None or obj == {} or obj == []:
        return None
    s = _dumps(obj)
    if len(s) > limit:
        s = _dumps({"truncated": True, "chars": len(s), "head": s[: limit // 2]})
    return s


def _loads(s, default=None):
    try:
        return json.loads(s) if s else default
    except ValueError:
        return default


def _jload_file(p):
    try:
        return json.loads(Path(p).read_text(encoding="utf-8-sig"))
    except Exception:  # noqa: BLE001
        return None


def default_db_path():
    env = os.environ.get("MEMORY_STORE_DB")
    if env:
        return Path(env)
    return memindex.config().base / "state" / "memory-store" / "store.db"


def compare_log_path():
    return memindex.config().base / "state" / "store-recall-compare.jsonl"


def normalize_event(d, default_source="live", strict_at=False):
    """一条事件（字典）→ 入库用的元组。不合格抛 ValueError。
    owner 也可以用 who 给（fish / whale / sister）。at 不给或不合理就用现在。dedup 不给：有 eid 用 eid（客户端每条一个，
    spool 补发多少次都是同一条），没有就按内容算。"""
    owner = WHO_MAP.get(str(d.get("owner") or d.get("who") or "").strip().lower())
    if not owner:
        raise ValueError("owner / who 只认 whale、sister、fish")
    kind = str(d.get("kind") or "").strip()
    if not re.fullmatch(r"[A-Za-z][A-Za-z0-9_\-]{0,31}", kind):
        raise ValueError("kind 不合格（字母开头，最多 32 个字母数字下划线）")
    try:
        at = int(float(d.get("at")))
    except (TypeError, ValueError):
        at = 0
    if at <= 0:
        if strict_at:
            raise ValueError("回填的事件没有时间")
        at = now_ms()
    chat = str(d.get("chat") or "")[:200]
    text = str(d.get("text") or "")[:MAX_TEXT]
    meta = _json_or_none(d.get("meta"), MAX_META_JSON)
    hormone = _json_or_none(d.get("hormone"), MAX_HORMONE_JSON)
    source = str(d.get("source") or default_source)[:300]
    dedup = str(d.get("dedup") or "").strip()
    if not dedup:
        eid = str(d.get("eid") or "").strip()
        dedup = "live:" + (eid[:80] if eid else sha1(f"{owner}|{kind}|{chat}|{at}|{text}|{meta}")[:32])
    return (owner, at, kind, chat, text, meta, hormone, source, dedup[:200], now_ms())


# ───────────────────────────── 聊天名 → 会话 key ─────────────────────────────

class ChatResolver:
    """聊天记录文件名里的会话（老大 / 姐姐 / 群<群名> / 私聊<昵称> / 抖音<…> / 说说）→ 桥接用的会话 key
    （private:<QQ> / group:<群号> / douyin:dm …）。号码从 config.json 读（只读）；认不出的退回「类型:名字」。"""

    def __init__(self, root):
        root = Path(root)
        cfg = _jload_file(root / "config.json") or {}
        sis = _jload_file(root / "sister" / "config.json") or {}
        groups = _jload_file(root / "state" / "chatlog-groups.json") or {}
        self.owner_qq = str(cfg.get("ownerQQ") or sis.get("ownerQQ") or "")
        self.fish_qq = str(sis.get("fishQQ") or (cfg.get("snowluma") or {}).get("selfUin") or "")
        self.sister_qq = str(sis.get("selfQQ") or "")
        self.group_id = {}
        if isinstance(groups, dict):
            for gid, name in groups.items():
                if isinstance(name, str):
                    self.group_id.setdefault(name, str(gid))
        for src in (cfg.get("houseGroups"), sis.get("groupAliases")):
            if isinstance(src, dict):
                for gid, name in src.items():
                    if isinstance(name, str) and name:
                        self.group_id.setdefault(name, str(gid))
        # 2026-10-30 老大：群改过名的，旧名字也登记上（config.json 的 groupFormerNames：{"旧群名": "群号"}），
        # 不然改名前的聊天记录按名字记、之后按群号记，同一个群对不上
        former = cfg.get("groupFormerNames")
        if isinstance(former, dict):
            for name, gid in former.items():
                if isinstance(name, str) and name and re.fullmatch(r"\d{5,}", str(gid)):
                    self.group_id.setdefault(name, str(gid))

    def chat_for(self, suffix, brain_id="whale"):
        s = (suffix or "").strip()
        if not s:                                   # 姐姐的聊天记录里没有后缀的那份，是跟小鲸鱼的
            return f"private:{self.fish_qq}" if (brain_id == "sister" and self.fish_qq) else "private:小鲸鱼"
        if s == "老大":
            return f"private:{self.owner_qq}" if self.owner_qq else "private:老大"
        if s == "姐姐":
            return f"private:{self.sister_qq}" if self.sister_qq else "private:姐姐"
        if s == "说说":
            return "qzone"
        if s == "抖音老大":
            return "douyin:dm"
        if s.startswith("抖音"):
            return "douyin:friend:" + s[2:]
        if s.startswith("群"):
            name = s[1:]
            if re.fullmatch(r"\d{5,}", name):
                return "group:" + name
            return "group:" + self.group_id.get(name, name)
        if s.startswith("私聊"):
            return "private:" + s[2:]
        return "other:" + s


def chat_key_of_moment_stem(stem):
    """瞬间文件名（private_123 / group_456 / douyin_dm / douyin_friend_昵称__）→ 会话 key。"""
    if stem.startswith("private_"):
        return "private:" + stem[8:]
    if stem.startswith("group_"):
        return "group:" + stem[6:]
    if stem == "douyin_dm":
        return "douyin:dm"
    if stem.startswith("douyin_friend_"):
        return "douyin:friend:" + stem[14:].strip("_")
    return stem


# ───────────────────────────── 库 ─────────────────────────────

class Store:
    """一个库的连接。写库的方法只能在建连接的那个线程里调（sqlite3 自己会拦）。readonly=True 的是读连接。"""

    def __init__(self, path=None, readonly=False):
        self.path = Path(path) if path else default_db_path()
        self.readonly = readonly
        if readonly:
            if not self.path.exists():
                raise FileNotFoundError(f"记忆库还不存在：{self.path}")
        else:
            self.path.parent.mkdir(parents=True, exist_ok=True)
        self.conn = sqlite3.connect(str(self.path), timeout=30, isolation_level=None)
        self.conn.row_factory = None
        self.conn.execute("PRAGMA busy_timeout=30000")
        self._depth = 0
        if readonly:
            self.conn.execute("PRAGMA query_only=ON")
        else:
            self.conn.execute("PRAGMA journal_mode=WAL")
            self.conn.execute("PRAGMA synchronous=NORMAL")
            self.conn.executescript(SCHEMA)
            if int(self.conn.execute("PRAGMA user_version").fetchone()[0]) < SCHEMA_VERSION:
                self.conn.execute(f"PRAGMA user_version={SCHEMA_VERSION}")

    def close(self):
        try:
            self.conn.close()
        except sqlite3.Error:
            pass

    # ── 事务（可嵌套）──
    def begin(self):
        if self._depth == 0:
            self.conn.execute("BEGIN IMMEDIATE")
        self._depth += 1

    def commit(self):
        self._depth -= 1
        if self._depth == 0:
            self.conn.execute("COMMIT")

    def rollback(self):
        if self._depth:
            self._depth = 0
            try:
                self.conn.execute("ROLLBACK")
            except sqlite3.Error:
                pass

    class _Tx:
        def __init__(self, st):
            self.st = st

        def __enter__(self):
            self.st.begin()
            return self.st

        def __exit__(self, et, ev, tb):
            if et is None:
                self.st.commit()
            else:
                self.st.rollback()
            return False

    def tx(self):
        return Store._Tx(self)

    # ── kv ──
    def kv_get(self, k, default=None):
        r = self.conn.execute("SELECT v FROM kv WHERE k=?", (k,)).fetchone()
        return r[0] if r else default

    def kv_set(self, k, v):
        self.conn.execute("INSERT OR REPLACE INTO kv (k, v) VALUES (?, ?)", (k, str(v)))

    # ── 事件 ──
    def insert_events(self, rows):
        """rows：normalize_event 出来的元组列表。返回真正插进去的条数（dedup 撞上的不算）。"""
        if not rows:
            return 0
        before = self.conn.total_changes
        with self.tx():
            self.conn.executemany(
                "INSERT OR IGNORE INTO events (owner, at, kind, chat, text, meta, hormone, source, dedup, ingested_at) "
                "VALUES (?,?,?,?,?,?,?,?,?,?)", rows)
        return self.conn.total_changes - before

    def live_since(self, owner, kinds):
        r = self.conn.execute(
            f"SELECT MIN(at) FROM events WHERE owner=? AND source='live' AND kind IN ({','.join('?' * len(kinds))})",
            (owner, *kinds)).fetchone()
        return r[0] if r and r[0] else None

    # ── 记忆：镜像 .md / 瞬间 / 记过的事 ──
    def sync_memories(self, brain, rows=None, force=False):
        """把 index.collect_rows 的结果镜像进 memories。按出处（文件）的内容指纹，只动变了的；
        条目按内容指纹对上（内容一样就沿用那一行：想起次数、情绪不丢），对不上的新增，没了的标 gone。"""
        owner = brain.id
        self.migrate_moment_hash(owner)
        rows = memindex.collect_rows(brain) if rows is None else rows
        resolver = ChatResolver(brain.root)
        by_src = defaultdict(list)
        for r in rows:
            by_src[r["source"]].append(r)
        known = dict(self.conn.execute("SELECT path, digest FROM sync_files WHERE owner=?", (owner,)).fetchall())
        stats = {"sources": len(by_src), "changedSources": 0, "inserted": 0, "updated": 0, "gone": 0, "unchanged": 0}
        t = now_ms()
        with self.tx():
            for src, rs in by_src.items():
                dg = _digest_rows(rs)
                if not force and known.get(src) == dg:
                    stats["unchanged"] += len(rs)
                    continue
                stats["changedSources"] += 1
                ins, upd, gone, same = self._sync_source(owner, src, rs, resolver, t)
                stats["inserted"] += ins
                stats["updated"] += upd
                stats["gone"] += gone
                stats["unchanged"] += same
                self.conn.execute("INSERT OR REPLACE INTO sync_files (owner, path, digest, n, synced_at) VALUES (?,?,?,?,?)",
                                  (owner, src, dg, len(rs), t))
            for src in set(known) - set(by_src):          # 整个文件没了
                stats["gone"] += self._mark_gone(owner, src, t)
                self.conn.execute("DELETE FROM sync_files WHERE owner=? AND path=?", (owner, src))
            stats["linked"] = self._link_moment_events(owner)
        return stats

    def _sync_source(self, owner, src, rs, resolver, t):
        """一个出处（文件）的条目对上库里的行：内容一样的沿用旧行（想起次数、情绪不丢），对不上的新增，没了的标 gone。
        返回 (新增, 改了, 淡出, 没变)。
        2026-11-02：今天的群聊记录一个文件五千多条，以前群里来一句就整文件 UPDATE 一遍（连带全文索引触发器），
        日志里一直「更新 5018」。现在先跟库里那几列比，全一样就不写；块号也只腾要换的。"""
        pool, cur = self._rows_of_source(owner, src)
        matched, fresh = [], []
        for r in rs:
            v = _memory_values(r, resolver)
            ids = pool.get(v["content_hash"])
            if ids:
                matched.append((ids.pop(0), v, r))
            else:
                fresh.append((v, r))
        stale = [mid for ids in pool.values() for mid in ids]
        ci = _SYNC_COLS.index("chunk_id")
        moving = [mid for mid, v, _ in matched if cur[mid].cols[ci] != v["chunk_id"]]
        for mid in moving + stale:                   # 块号可能整体挪位（唯一索引），要换的先腾出来
            self.conn.execute("UPDATE memories SET chunk_id=NULL WHERE id=?", (mid,))
        upd = same = 0
        for mid, v, r in matched:
            row = cur[mid]
            if not row.gone and row.cols == tuple(v[c] for c in _SYNC_COLS):
                same += 1
            else:
                self._update_memory(mid, v, t)
                upd += 1
            if row.emotion_missing:
                self._fill_emotion(mid, r)
        for v, r in fresh:
            self._insert_memory(owner, src, v, r, t)
        gone = sum(self._mark_row_gone(mid, t) for mid in stale)   # 对不上的旧条目：标 gone（不删：想起次数这些历史留着）
        return len(fresh), upd, gone, same

    def _fill_emotion(self, mid, r):
        emo, strength = _emotion(r)
        self.conn.execute("UPDATE memories SET emotion=?, emotion_strength=? WHERE id=?",
                          (emo, strength, mid))

    def _mark_row_gone(self, mid, t):
        cur = self.conn.execute("UPDATE memories SET gone=1, gone_at=? WHERE id=? AND gone=0", (t, mid))
        return cur.rowcount

    def _rows_of_source(self, owner, src):
        """库里这个出处现有的行：pool 是 content_hash → [id]（没淡出的在前），cur 是 id → _MemRow。"""
        pool, cur = defaultdict(list), {}
        sql = (f"SELECT id, content_hash, gone, emotion_strength IS NULL, {', '.join(_SYNC_COLS)} "
               "FROM memories WHERE owner=? AND path=? ORDER BY gone, id")
        for mid, content_hash, gone, emotion_missing, *cols in self.conn.execute(sql, (owner, src)):
            pool[content_hash].append(mid)
            cur[mid] = _MemRow(bool(gone), bool(emotion_missing), tuple(cols))
        return pool, cur

    def _update_memory(self, mid, v, t):
        sets = ", ".join(f"{c}=?" for c in _SYNC_COLS)
        self.conn.execute(f"UPDATE memories SET {sets}, gone=0, gone_at=NULL, synced_at=? WHERE id=?",
                          (*(v[c] for c in _SYNC_COLS), t, mid))

    def _insert_memory(self, owner, src, v, r, t):
        emo, strength = _emotion(r)
        cols = ("owner", "path", "content_hash", "emotion", "emotion_strength",
                *_SYNC_COLS, "synced_at")
        vals = (owner, src, v["content_hash"], emo, strength,
                *(v[c] for c in _SYNC_COLS), t)
        marks = ", ".join("?" * len(cols))
        self.conn.execute(f"INSERT INTO memories ({', '.join(cols)}) VALUES ({marks})", vals)

    def _mark_gone(self, owner, src, t):
        self.conn.execute("UPDATE memories SET chunk_id=NULL WHERE owner=? AND path=?", (owner, src))
        return self.conn.execute("UPDATE memories SET gone=1, gone_at=? WHERE owner=? AND path=? AND gone=0", (t, owner, src)).rowcount

    def _link_moment_events(self, owner):
        """瞬间那一类记忆，把对应的事件 id 写进 event_ids。"""
        n = 0
        todo = self.conn.execute(
            "SELECT id, meta FROM memories WHERE owner=? AND kind='瞬间' AND gone=0 AND event_ids='[]'", (owner,)).fetchall()
        for mid, meta in todo:
            m = _loads(meta, {}) or {}
            if not (m.get("file") and m.get("epId")):
                continue
            r = self.conn.execute("SELECT id FROM events WHERE owner=? AND dedup=?", (owner, f"moment:{m['file']}:{m['epId']}")).fetchone()
            if r:
                self.conn.execute("UPDATE memories SET event_ids=? WHERE id=?", (_dumps([r[0]]), mid))
                n += 1
        return n

    # ── 2026-11-06 记#4：瞬间换了指纹写法，库里的老行跟上 ──
    def moment_th_plan(self, owner):
        """开头带时间标签的行（瞬间；别的块碰巧这样开头的也算）里，指纹变了的。返回 ([(行 id, 新 th, 新 content_hash)], {老 th: 新 th}, 统计)。只读。"""
        changes, moved = [], {}
        groups = defaultdict(list)
        stats = {"rows": 0, "changed": 0, "notMoment": 0}
        for mid, th, ch, content, gone, kind, path, meta in self.conn.execute(
                "SELECT id, th, content_hash, content, gone, kind, path, meta FROM memories WHERE owner=? "
                "AND content GLOB '[0-9][0-9]/[0-9][0-9] [0-9][0-9]:[0-9][0-9] *'", (owner,)):
            stats["rows"] += 1
            new_th, new_ch = brain_recall.text_hash(content), _content_hash(content)
            if new_th != th or new_ch != ch:
                changes.append((mid, new_th, new_ch))
                stats["changed"] += 1
                stats["notMoment"] += kind != "瞬间"
                if th and new_th != th:
                    moved[th] = new_th
            if kind == "瞬间":
                ep = (_loads(meta, {}) or {}).get("epId")
                if ep:
                    groups[(path, str(ep))].append((mid, bool(gone)))
        stats["groups"] = groups
        return changes, moved, stats

    def migrate_moment_hash(self, owner, dry=False):
        """老行换成新指纹；同一个瞬间因为换字留下的 gone 行，想起次数并回活着的那一行。只跑一次（kv 记着）。老 → 新的对照留在 kv，
        记忆强度那边（sleep.migrate_moment_th）用。dry 只数不写。"""
        flag = f"moment_th_v2:{owner}"
        if not dry and self.kv_get(flag):
            return {"skipped": True}
        changes, moved, stats = self.moment_th_plan(owner)
        groups = stats.pop("groups")
        counts = {mid: (rc or 0, at) for mid, rc, at in self.conn.execute(
            "SELECT id, recall_count, last_recalled_at FROM memories WHERE owner=? AND kind='瞬间' AND recall_count>0", (owner,))}
        merged = recalls = 0
        merges = []
        for rows in groups.values():
            live = [m for m, g in rows if not g]
            dead = [m for m, g in rows if g and m in counts]
            if live and dead:
                n = sum(counts[m][0] for m in dead)
                at = max([counts[m][1] or 0 for m in dead] + [(counts.get(live[0]) or (0, 0))[1] or 0])
                merges.append((live[0], n, at, dead))
                merged += 1
                recalls += n
        stats.update(movedTh=len(moved), mergedMoments=merged, recallsMerged=recalls)
        if dry:
            return stats
        with self.tx():
            for mid, new_th, new_ch in changes:
                self.conn.execute("UPDATE memories SET th=?, content_hash=? WHERE id=?", (new_th, new_ch, mid))
            for live, n, at, dead in merges:
                self.conn.execute("UPDATE memories SET recall_count=recall_count+?, last_recalled_at=? WHERE id=?", (n, at or None, live))
                self.conn.executemany("UPDATE memories SET recall_count=0 WHERE id=?", [(m,) for m in dead])
            old = _loads(self.kv_get(f"th_moved:{owner}", "{}"), {}) or {}
            self.kv_set(f"th_moved:{owner}", _dumps({**old, **moved}))
            self.kv_set(flag, _dumps({**stats, "at": now_ms()}))
        return stats

    def moment_th_map(self, owner):
        """老 th → 新 th：已经迁过的（kv）加上还没迁的行。"""
        old = _loads(self.kv_get(f"th_moved:{owner}", "{}"), {}) or {}
        return {**old, **self.moment_th_plan(owner)[1]}

    # ── 想起次数：从 recall 事件累加 ──
    def refresh_recall_stats(self, owner, full=False, brain=None):
        """想起次数。2026-11-26 老大批「库当真本」：recall_count 只算她**真用上的**（遗忘曲线那份 .索引/记忆强度.json 里的 recall 事件：
        递过去之后她回话用上了、或者她自己搜出来的），递过去没用上的（offered）不算。给了 brain 就按这个整份重算；
        没给（老调用）才退回从 recall 事件的 picks 累加（那是「递过去」的次数，11-14 校准时发现会把递了几千次没用的都算成想起过）。"""
        if brain is not None:
            used = self._used_from_strength(brain)
            if used is not None:
                with self.tx():
                    self.conn.execute("UPDATE memories SET recall_count=0, last_recalled_at=NULL WHERE owner=?", (owner,))
                    for th, (n, at) in used.items():
                        self.conn.execute("UPDATE memories SET recall_count=?, last_recalled_at=? WHERE owner=? AND th=? AND gone=0", (n, at, owner, th))
                    self.kv_set(f"recall_basis:{owner}", "used")
                return {"events": len(used), "basis": "used"}
        key = f"recall_agg_id:{owner}"
        last_id = 0 if full else int(self.kv_get(key, 0) or 0)
        agg = {}
        ep_agg = {}
        id_agg = {}
        max_id = last_id
        for eid, at, meta in self.conn.execute("SELECT id, at, meta FROM events WHERE owner=? AND kind='recall' AND id>? ORDER BY id", (owner, last_id)):
            max_id = max(max_id, eid)
            for p in (_loads(meta, {}) or {}).get("picks", []) or []:
                if p.get("id") and str(p.get("label") or "").startswith("瞬间"):
                    c = id_agg.setdefault(str(p["id"]), [0, 0])    # 记#4：瞬间认块号（稳的），老事件里的 th 是换写法之前的
                elif p.get("th"):
                    c = agg.setdefault(p["th"], [0, 0])
                elif p.get("epId") is not None:
                    c = ep_agg.setdefault(str(p["epId"]), [0, 0])
                else:
                    continue
                c[0] += 1
                c[1] = max(c[1], at)
        with self.tx():
            if full:
                self.conn.execute("UPDATE memories SET recall_count=0, last_recalled_at=NULL WHERE owner=?", (owner,))
            for th, (n, at) in agg.items():
                self.conn.execute("UPDATE memories SET recall_count=recall_count+?, last_recalled_at=MAX(COALESCE(last_recalled_at,0), ?) "
                                  "WHERE owner=? AND th=? AND gone=0", (n, at, owner, th))
            for cid, (n, at) in id_agg.items():
                self.conn.execute("UPDATE memories SET recall_count=recall_count+?, last_recalled_at=MAX(COALESCE(last_recalled_at,0), ?) "
                                  "WHERE owner=? AND chunk_id=? AND gone=0", (n, at, owner, cid))
            for ep, (n, at) in ep_agg.items():
                self.conn.execute("UPDATE memories SET recall_count=recall_count+?, last_recalled_at=MAX(COALESCE(last_recalled_at,0), ?) "
                                  "WHERE owner=? AND gone=0 AND kind='瞬间' AND json_extract(meta,'$.epId')=?", (n, at, owner, ep))
            self.kv_set(key, max_id)
        return {"events": len(agg) + len(ep_agg) + len(id_agg), "lastId": max_id}

    @staticmethod
    def _used_from_strength(brain):
        """记忆强度里每段她真用上的次数和最后一次（毫秒）：{th: (n, at)}。读不到 → None。"""
        try:
            j = json.loads((brain.index_dir / "记忆强度.json").read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return None
        out = {}
        for th, it in (j.get("items") or {}).items():
            evs = [e for e in (it.get("events") or []) if isinstance(e, list) and len(e) > 1 and e[1] == "recall"]
            if evs:
                out[th] = (len(evs), max(int(e[0]) for e in evs))
        return out

    # ── 事件回填 ──
    def backfill_events(self, brain, force=False):
        """从散落的源回填事件。每个源按（大小，修改时间）判断变没变，变了才重读；重读也不会重复（dedup）。
        live 事件接上之后，同一个人同一类事件只补 live 最早那条之前的。返回 {源: 新增条数}。"""
        owner = brain.id
        skew = memindex.clock_skew_ms(brain)
        resolver = ChatResolver(brain.root)
        out = {}
        skipped_live = 0
        cut_cache = {}
        for rel, path, group, parser in event_sources(brain, resolver, skew):
            try:
                stt = path.stat()
            except OSError:
                continue
            old = self.conn.execute("SELECT size, mtime_ns FROM event_sources WHERE owner=? AND path=?", (owner, rel)).fetchone()
            if not force and old and old[0] == stt.st_size and old[1] == stt.st_mtime_ns:
                continue
            evs = []
            for d in parser(path):
                d["owner"] = owner
                d["source"] = rel
                evs.append(d)
            cut = cut_cache.get(group)
            if group not in cut_cache:
                kinds = ("msg_in", "msg_out") if group == "msg" else (group,)
                cut = cut_cache[group] = self.live_since(owner, kinds)
            if cut:
                if group == "msg":
                    cut = cut // 60000 * 60000       # 聊天记录只到分钟
                keep = [d for d in evs if d["at"] < cut]
                skipped_live += len(evs) - len(keep)
                evs = keep
            rows = []
            for d in evs:
                try:
                    rows.append(normalize_event(d, default_source=rel, strict_at=True))
                except ValueError:
                    continue
            n = self.insert_events(rows)
            self.conn.execute("INSERT OR REPLACE INTO event_sources (owner, path, size, mtime_ns, n, synced_at) VALUES (?,?,?,?,?,?)",
                              (owner, rel, stt.st_size, stt.st_mtime_ns, len(rows), now_ms()))
            if n:
                out[rel] = n
        if skipped_live:
            out["_skippedBecauseLive"] = skipped_live
        return out

    def sync_brain(self, brain, force=False):
        """回填事件 → 镜像记忆 → 想起次数。返回汇总。"""
        t0 = time.time()
        ev = self.backfill_events(brain, force=force)
        mem = self.sync_memories(brain, force=force)
        rec = self.refresh_recall_stats(brain.id, full=force, brain=brain)
        summary = {"brain": brain.id, "tookMs": int((time.time() - t0) * 1000), "events": {"added": sum(v for k, v in ev.items() if not k.startswith("_")),
                   "sources": len([k for k in ev if not k.startswith("_")]), "skippedBecauseLive": ev.get("_skippedBecauseLive", 0)},
                   "memories": mem, "recall": rec}
        self.kv_set(f"last_sync:{brain.id}", _dumps({**summary, "at": now_ms()}))
        return summary

    # ── 读 ──
    def stats(self):
        c = self.conn
        ev_total = c.execute("SELECT COUNT(*) FROM events").fetchone()[0]
        by_owner_kind = defaultdict(dict)
        for o, k, n in c.execute("SELECT owner, kind, COUNT(*) FROM events GROUP BY owner, kind"):
            by_owner_kind[o][k] = n
        mem = {}
        for o, n, g in c.execute("SELECT owner, SUM(gone=0), SUM(gone=1) FROM memories GROUP BY owner"):
            mem[o] = {"active": int(n or 0), "gone": int(g or 0)}
        by_type = defaultdict(dict)
        for o, ty, n in c.execute("SELECT owner, type, COUNT(*) FROM memories WHERE gone=0 GROUP BY owner, type"):
            by_type[o][ty] = n
        last = {o: _loads(self.kv_get(f"last_sync:{o}"), None) for o in OWNERS}
        live = {o: c.execute("SELECT COUNT(*), MAX(at) FROM events WHERE owner=? AND source='live'", (o,)).fetchone() for o in OWNERS}
        size = self.path.stat().st_size if self.path.exists() else 0
        return {"db": str(self.path), "kb": size // 1024, "schema": SCHEMA_VERSION,
                "events": {"total": ev_total, "byOwnerKind": by_owner_kind,
                           "live": {o: {"n": v[0], "lastAt": v[1]} for o, v in live.items()}},
                "memories": mem, "memoriesByType": by_type, "lastSync": last}

    def search_memories(self, owner, query, limit=20, include_archived=False):
        """关键词检索：3 个字以上走 FTS5（trigram），少于 3 个字退回 LIKE。返回 [{id, chunk_id, rank|None, mode}]，好的在前。"""
        q = re.sub(r"\s+", "", str(query or ""))
        if not q:
            return []
        terms, short = query_terms(query)
        arch = "" if include_archived else " AND m.archived=0"
        if len(q) >= 3 and terms:
            match = " OR ".join('"%s"' % t for t in terms)
            try:
                rows = self.conn.execute(
                    "SELECT m.id, m.chunk_id, bm25(memories_fts) AS r FROM memories_fts JOIN memories m ON m.id=memories_fts.rowid "
                    f"WHERE memories_fts MATCH ? AND m.owner=? AND m.gone=0{arch} ORDER BY r LIMIT ?", (match, owner, limit)).fetchall()
            except sqlite3.OperationalError:
                rows = []
            return [{"id": i, "chunk_id": ch, "rank": r, "mode": "fts"} for i, ch, r in rows]
        likes = short or [q]
        cond = " OR ".join("m.content LIKE ? ESCAPE '\\'" for _ in likes)
        args = [f"%{_like_escape(s)}%" for s in likes]
        rows = self.conn.execute(
            f"SELECT m.id, m.chunk_id FROM memories m WHERE m.owner=? AND m.gone=0{arch} AND ({cond}) ORDER BY m.created_at DESC LIMIT ?",
            (owner, *args, limit)).fetchall()
        return [{"id": i, "chunk_id": ch, "rank": None, "mode": "like"} for i, ch in rows]

    def search_short_grams(self, owner, grams):
        """2 个字的词（人名、「冰粉」）：FTS5 的 trigram 查不了，全表扫这个人的记忆。返回含其中任一个词的 chunk_id 列表（英文按小写比）。"""
        grams = [str(g) for g in grams if g]
        if not grams:
            return []
        cond = " OR ".join("instr(lower(content), ?)>0" for _ in grams)
        rows = self.conn.execute(f"SELECT chunk_id FROM memories WHERE owner=? AND gone=0 AND archived=0 AND chunk_id IS NOT NULL AND ({cond})", (owner, *grams)).fetchall()
        return [r[0] for r in rows]


def _like_escape(s):
    return s.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def query_terms(query):
    """查询 → (FTS5 用的词, 太短的词)。中文连续字切 3 字滑窗；英文数字串 3 个字符以上整串；不够 3 的放进 short（走 LIKE）。
    最多 60 个词（OR 连起来，命中越多 bm25 越靠前）。"""
    terms, short = [], []
    for m in re.finditer(r"[一-鿿㐀-䶿]+|[A-Za-z0-9_]+", str(query or "")):
        s = m.group().lower()
        if len(s) < 3:
            short.append(s)
        elif re.fullmatch(r"[A-Za-z0-9_]+", s):
            terms.append(s)
        else:
            terms.extend(s[i:i + 3] for i in range(len(s) - 2))
    seen, out = set(), []
    for t in terms:
        if t not in seen:
            seen.add(t)
            out.append(t)
    return out[:60], short


def _digest_rows(rs):
    h = hashlib.sha1()
    for r in rs:
        h.update(f"{r['id']}|{r['heading']}|{round(float(r['date_ts'] or 0))}|{r.get('private', 0)}|{r.get('weight')}|{r['text']}\n".encode("utf-8"))
    return h.hexdigest()


def _norm_text(t):
    return re.sub(r"\s+", " ", str(t or "")).strip()


def _content_hash(text):
    """认「库里这行还是不是这段」。瞬间不算开头的时间和后补的感受（记#4，见 recall.stable_text）。"""
    return sha1(_norm_text(brain_recall.stable_text(text)))


_emotion_fn = None


def _emotion(r):
    """情绪标记：复用 sleep.emotion_of（睡眠整理用的同一套）。导不进来就空。"""
    global _emotion_fn
    if _emotion_fn is None:
        try:
            import sleep as brain_sleep
            _emotion_fn = brain_sleep.emotion_of
        except Exception:  # noqa: BLE001
            _emotion_fn = lambda _r: (None, 0.0)  # noqa: E731
    try:
        emo, st = _emotion_fn(r)
        return emo, float(st or 0.0)
    except Exception:  # noqa: BLE001
        return None, 0.0


def _memory_values(r, resolver):
    meta = r.get("meta") if isinstance(r.get("meta"), dict) else {}
    kind = r["kind"]
    src = r["source"]
    chat = ""
    if kind == "聊天记录":
        m = re.match(r"^\d{4}-\d{2}-\d{2}(?:-(.*))?$", src.rsplit("/", 1)[-1])
        chat = resolver.chat_for(m.group(1) if m else "")
    elif kind == "瞬间" and meta.get("file"):
        chat = chat_key_of_moment_stem(str(meta["file"]))
    d = float(r["date_ts"] or 0)
    return {
        "type": TYPE_OF.get(kind, "other"), "kind": kind, "content": r["text"], "heading": r.get("heading") or "", "label": r.get("label") or "",
        "created_at": int(d * 1000) if d else None, "importance": r.get("weight"), "source_chat": chat,
        "visibility": "private" if r.get("private") else "public", "chunk_id": r["id"],
        "content_hash": _content_hash(r["text"]), "th": brain_recall.text_hash(r["text"]),
        "meta": _json_or_none(meta or None, MAX_META_JSON),
    }


# ───────────────────────────── 事件源 ─────────────────────────────

def _rel(brain, p):
    try:
        return Path(os.path.relpath(p, brain.root)).as_posix()
    except ValueError:
        return Path(p).as_posix()


def _read_lines(path):
    try:
        return path.read_text(encoding="utf-8-sig", errors="replace").splitlines()
    except OSError:
        return []


def _jsonl(path):
    for line in _read_lines(path):
        line = line.strip().lstrip("﻿")
        if not line:
            continue
        try:
            obj = json.loads(line)
        except ValueError:
            continue
        if isinstance(obj, dict):
            yield line, memindex.strip_surrogates(obj)


def _iso_ms(s):
    try:
        return int(datetime.fromisoformat(str(s).replace("Z", "+00:00")).timestamp() * 1000)
    except Exception:  # noqa: BLE001
        return 0


def _to_ms(v):
    """数字（毫秒）或 ISO 字符串 → 毫秒；认不出是 0。"""
    try:
        return int(float(v))
    except (TypeError, ValueError):
        return _iso_ms(v)


def _bj_ms(day, hm, skew_ms):
    """聊天记录里的北京日期 + 钟点 → 本机毫秒（北京真实时间 + 时钟偏差，和别处存的本机毫秒一个口径）。"""
    y, mo, d = (int(x) for x in day.split("-"))
    hh, mm = (int(x) for x in hm.split(":"))
    return int(datetime(y, mo, d, hh, mm, tzinfo=memindex.BJ).timestamp() * 1000 + skew_ms)


CHATLOG_LINE = re.compile(r"^- (\d{2}:\d{2}) \*\*(.+?)\*\*：([\s\S]*)$")


def parse_chatlog(path, brain, resolver, skew_ms):
    m = re.match(r"^(\d{4}-\d{2}-\d{2})(?:-(.*))?$", path.stem)
    if not m:
        return
    day, suffix = m.group(1), m.group(2) or ""
    chat = resolver.chat_for(suffix, brain.id)
    per_min = Counter()
    occ = Counter()
    for line in _read_lines(path):
        p = CHATLOG_LINE.match(line)
        if not p:
            continue
        hm, who, text = p.group(1), p.group(2), p.group(3)
        try:
            base = _bj_ms(day, hm, skew_ms)
        except ValueError:
            continue
        n = per_min[hm]
        per_min[hm] += 1
        key = (hm, who, text)
        occ[key] += 1
        yield {"at": base + min(n, 999), "kind": "msg_out" if who == brain.name else "msg_in", "chat": chat, "text": text[:MAX_TEXT],
               "meta": {"who": who, "session": suffix, "precision": "minute"},
               "dedup": "chat:" + sha1(f"{brain.id}|{path.stem}|{hm}|{who}|{text}|{occ[key]}")[:28]}


def parse_moments(path):
    stem = path.stem
    for line, ep in _jsonl(path):
        them = [str(x) for x in (ep.get("them") or []) if x]
        me = [str(x) for x in (ep.get("me") or []) if x]
        if not them and not me:
            continue
        text = "；".join(them) + (("\n你：" + "；".join(me)) if me else "")
        ep_id = str(ep.get("id") or sha1(line)[:10])
        yield {"at": _to_ms(ep.get("at")), "kind": "moment", "chat": str(ep.get("key") or chat_key_of_moment_stem(stem)),
               "text": text, "meta": ep, "dedup": f"moment:{stem}:{ep_id}"}


# 2026-11-26 经历进库（老大「其他都接上」）：L1 经历（<脑子>/经历/经历.jsonl，只加不改的变更流）每个内容版本一条 experience 事件，
# at 是那件事发生的时候（经历里的北京钟点折成本机毫秒，跟聊天记录一个口径）；scene / shared 两种只改归属的不算。
# 叫醒时递过哪几条（经历/想起经历.jsonl，src/experience-recall.js 写）进 exp_offer 事件：只算「递过」，不算「想起」
# （想起次数 11-26 起只算她真用上的，见 refresh_recall_stats）。
EXP_CONTENT_OPS = ("add", "update", "merge")


def make_parse_experiences(skew_ms):
    def parse(path):
        for line, j in _jsonl(path):
            if j.get("op") not in EXP_CONTENT_OPS:
                continue
            it = j.get("item") or {}
            eid = str(it.get("id") or j.get("id") or "")
            if not eid:
                continue
            at = 0
            t0 = str((it.get("times") or [""])[0] or "")
            m = re.match(r"^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})", t0)
            if m:
                try:
                    at = _bj_ms(m.group(1), m.group(2), skew_ms)
                except ValueError:
                    at = 0
            at = at or _to_ms(it.get("createdAt")) or _to_ms(j.get("at"))
            meta = {"id": eid, "v": it.get("v") or j.get("v"), "op": j.get("op"), "type": it.get("type"), "weight": it.get("weight"),
                    "who": it.get("who") or [], "times": it.get("times") or [], "refs": len(it.get("refs") or []), "opAt": j.get("at")}
            yield {"at": at, "kind": "experience", "text": str(it.get("summary") or ""), "meta": meta,
                   "dedup": f"exp:{eid}:{meta['v']}:{j.get('op')}"}
    return parse


def parse_exp_offered(path):
    for line, j in _jsonl(path):
        ids = [str(x) for x in (j.get("ids") or []) if x]
        at = _to_ms(j.get("at"))
        if not ids or not at:
            continue
        yield {"at": at, "kind": "exp_offer", "text": "", "meta": {"ids": ids, "ownerPrivate": bool(j.get("ownerPrivate"))},
               "dedup": f"expoffer:{at}:{','.join(ids)}"}


def parse_hormones(path):
    for line, j in _jsonl(path):
        at = _iso_ms(j.get("at"))
        if not at:
            continue
        rest = {k: v for k, v in j.items() if k not in ("at", "lv")}
        yield {"at": at, "kind": "hormone", "text": "", "meta": rest, "hormone": j.get("lv") or {}, "dedup": "hormone:" + str(j.get("at"))}


def parse_tool_calls(path):
    occ = Counter()
    for line, j in _jsonl(path):
        at = _iso_ms(j.get("time"))
        if not at:
            continue
        occ[line] += 1
        tool = str(j.get("tool") or "")
        args = str(j.get("args") or "")
        text = tool + ((" " + args[:300]) if args and j.get("type") == "call" else "")
        yield {"at": at, "kind": "tool", "chat": str(j.get("key") or ""), "text": text,
               "meta": {"type": j.get("type"), "ok": j.get("ok"), "error": j.get("error"), "sessionId": j.get("sessionId")},
               "dedup": "tool:" + sha1(f"{line}|{occ[line]}")[:28]}


def parse_tool_errors(path):
    for line, j in _jsonl(path):
        yield {"at": _to_ms(j.get("at")), "kind": "tool", "text": str(j.get("name") or ""),
               "meta": {"type": "result", "ok": False, "error": str(j.get("why") or "")[:500]}, "dedup": "toolerr:" + sha1(line)[:28]}


def parse_recall_log(path):
    for line, j in _jsonl(path):
        meta = {"mode": j.get("mode"), "picks": j.get("picks")}
        for k in ("session", "friendBlocked"):      # 2026-11-06 记#1、记#9
            if j.get(k):
                meta[k] = j[k]
        yield {"at": _to_ms(j.get("at")), "kind": "recall", "text": str(j.get("q") or ""),
               "meta": meta, "dedup": "recall:" + sha1(line)[:28]}


def parse_sleep_report(path):
    j = _jload_file(path)
    if not isinstance(j, dict) or not j.get("at"):
        return
    meta = {k: j.get(k) for k in ("sleepId", "window", "counts", "dryRun", "applied", "recallLogAbsorbed", "version") if k in j}
    yield {"at": int(j["at"]), "kind": "sleep", "text": f"{j.get('sleepId') or path.stem} 睡眠整理", "meta": meta,
           "dedup": f"sleep:{j.get('sleepId') or path.stem}:{j['at']}"}


def parse_dream(path):
    j = _jload_file(path)
    if not isinstance(j, dict) or not j.get("at"):
        return
    frags = j.get("fragments") or []
    brief = "；".join(str(f.get("brief") or "")[:40] for f in frags if isinstance(f, dict))
    yield {"at": int(j["at"]), "kind": "dream", "text": f"梦：{brief}"[:600], "meta": j,
           "dedup": f"dream:{j.get('sleepId') or path.stem}:{j['at']}"}


def parse_explore(path):
    for line, j in _jsonl(path):
        at = _to_ms(j.get("at"))
        text = f"{j.get('title') or ''}：{j.get('impression') or j.get('text') or ''}"
        yield {"at": at, "kind": "explore", "text": text[:1500],
               "meta": {k: j.get(k) for k in ("kind", "source", "url", "why", "topics", "liked", "tell", "runId")},
               "dedup": "explore:" + sha1(line)[:28]}


def _by_who(brain, kind, text_of, at_of, extra):
    """共用文件里按 who 分流（小鲸鱼 fish / 姐姐 sister）。"""
    def parse(path):
        for line, j in _jsonl(path):
            if WHO_MAP.get(str(j.get("who") or "").lower()) != brain.id:
                continue
            at = at_of(j)
            if at:
                yield {"at": at, "kind": kind, "text": text_of(j)[:600], "meta": {k: j.get(k) for k in extra if k in j},
                       "dedup": f"{kind}:" + sha1(line)[:28]}
    return parse


def event_sources(brain, resolver, skew_ms):
    """这个人所有能回填事件的源：[(相对路径, 文件, 同类分组, 解析函数)]。同类分组用来配合 live 截止（见 backfill_events）。"""
    out = []
    root = Path(brain.root)
    for xdir, xkind in brain.extra:
        if xkind == "聊天记录" and xdir and xdir.exists():
            for f in sorted(xdir.glob("*.md")):
                out.append((_rel(brain, f), f, "msg", lambda p: parse_chatlog(p, brain, resolver, skew_ms)))
    if brain.moments.exists():
        for f in sorted(brain.moments.glob("*.jsonl")):
            out.append((_rel(brain, f), f, "moment", parse_moments))
    exp_dir = Path(brain.dir) / "经历"
    for name, group, parser in (("经历.jsonl", "experience", make_parse_experiences(skew_ms)), ("想起经历.jsonl", "exp_offer", parse_exp_offered)):
        f = exp_dir / name
        if f.exists():
            out.append((_rel(brain, f), f, group, parser))
    state = root / ("state" if brain.id == "whale" else "sister/state")
    horm = "hormones-fish" if brain.id == "whale" else "hormones-sister"
    if state.exists():
        for f in sorted(state.glob(f"{horm}*.jsonl")):
            out.append((_rel(brain, f), f, "hormone", parse_hormones))
    if brain.id == "whale":
        for name in ("tool-calls.jsonl.1", "tool-calls.jsonl"):
            f = root / "state" / name
            if f.exists():
                out.append((_rel(brain, f), f, "tool", parse_tool_calls))
        f = root / "state" / "explore-impressions.jsonl"
        if f.exists():
            out.append((_rel(brain, f), f, "explore", parse_explore))
    else:
        f = root / "sister" / "state" / "tool-errors.jsonl"
        if f.exists():
            out.append((_rel(brain, f), f, "tool", parse_tool_errors))
    f = root / "state" / "heard-music.jsonl"
    if f.exists():
        out.append((_rel(brain, f), f, "music", _by_who(brain, "music", lambda j: f"听了：{j.get('title') or ''}（{j.get('source') or ''}）",
                                                          lambda j: _to_ms(j.get("at")), ("source", "title", "start", "seconds", "facts"))))
    f = root / "state" / "bili-watch.jsonl"
    if f.exists():
        out.append((_rel(brain, f), f, "watch", _by_who(brain, "watch", lambda j: f"看了：{j.get('title') or ''}（{j.get('up') or ''}）",
                                                          lambda j: _to_ms(j.get("at")), ("kind", "bvid", "title", "up"))))
    if brain.recall_log.exists():
        out.append((_rel(brain, brain.recall_log), brain.recall_log, "recall", parse_recall_log))
    for sub, parser in (("睡眠整理", parse_sleep_report), ("梦", parse_dream)):
        d = brain.index_dir / sub
        if d.exists():
            for f in sorted(d.glob("*.json")):
                out.append((_rel(brain, f), f, "sleep" if sub == "睡眠整理" else "dream", parser))
    return out


# ───────────────────────────── 单写者 ─────────────────────────────

class StoreWriter:
    """服务里所有写库都走这一个线程。事件进内存队列，后台线程批量串行写；同步、导入这类大活用 call(fn) 排进同一个队列。
    sqlite3 连接是在写线程里建的，别的线程拿去写会直接报错。"""

    def __init__(self, db_path=None, batch=500, max_queue=50000, log=None):
        self.db_path = Path(db_path) if db_path else default_db_path()
        self.batch = batch
        self.max_queue = max_queue
        self.log = log or (lambda msg: None)
        self._q = queue.Queue()
        self._thread = None
        self._store = None
        self._tid = None
        self._ready = threading.Event()
        self._lock = threading.Lock()
        self._sync_pending = {}            # brain id → 排着的 Timer / True
        self._last_sync_done = {}
        self.written = 0
        self.batches = 0
        self.errors = 0
        self.last_error = ""

    # ── 生命周期 ──
    def start(self):
        if self._thread and self._thread.is_alive():
            return
        self._ready.clear()
        self._thread = threading.Thread(target=self._run, daemon=True, name="store-writer")
        self._thread.start()
        self._ready.wait(10)

    def stop(self, timeout=15):
        if not self._thread:
            return
        self._q.put(("stop",))
        self._thread.join(timeout)

    def alive(self):
        return bool(self._thread and self._thread.is_alive())

    def thread_id(self):
        return self._tid

    # ── 入口 ──
    def put_events(self, dicts):
        """入队，不阻塞。返回 (收了几条, 拒了几条, 第一个错误)。"""
        ok = bad = 0
        first = ""
        for d in dicts:
            try:
                row = normalize_event(d)
            except (ValueError, TypeError) as exc:
                bad += 1
                first = first or str(exc)
                continue
            if self._q.qsize() >= self.max_queue:
                bad += 1
                first = first or "队列满了"
                continue
            self._q.put(("ev", row))
            ok += 1
        return ok, bad, first

    def call(self, fn, timeout=300):
        """在写线程里执行 fn(store)，等结果。fn 里抛的错原样抛回来。排在它前面的事件会先写完。"""
        fut = _Future()
        self._q.put(("call", fn, fut))
        return fut.result(timeout)

    def submit(self, fn):
        """同 call，但不等。"""
        fut = _Future()
        self._q.put(("call", fn, fut))
        return fut

    def request_sync(self, brain, force=False):
        """请一次同步，不阻塞。排着的合并成一个；离上一次同步太近就晚点再做。"""
        with self._lock:
            if brain.id in self._sync_pending:
                return False
            gap = SYNC_MIN_GAP_S - (time.monotonic() - self._last_sync_done.get(brain.id, -1e9))
            if gap > 0:
                t = threading.Timer(gap, self._enqueue_sync, args=(brain, force))
                t.daemon = True
                self._sync_pending[brain.id] = t
                t.start()
            else:
                self._sync_pending[brain.id] = True
                self._enqueue_sync_locked(brain, force)
        return True

    def _enqueue_sync(self, brain, force):
        with self._lock:
            self._enqueue_sync_locked(brain, force)

    def _enqueue_sync_locked(self, brain, force):
        def job(store):
            with self._lock:
                self._sync_pending.pop(brain.id, None)
            try:
                s = store.sync_brain(brain, force=force)
                self.log(f"[{brain.id}] 记忆库同步：事件 +{s['events']['added']}，记忆 新增 {s['memories']['inserted']} / 更新 {s['memories']['updated']} / 淡出 {s['memories']['gone']}，{s['tookMs']}ms")
            except Exception as exc:  # noqa: BLE001 - 同步失败只记一笔，下次再来
                self.errors += 1
                self.last_error = f"同步 {brain.id} 失败：{type(exc).__name__}: {exc}"
                self.log(self.last_error)
            finally:
                with self._lock:
                    self._last_sync_done[brain.id] = time.monotonic()
        self.submit(job)

    def stats(self):
        return {"alive": self.alive(), "pending": self._q.qsize(), "written": self.written, "batches": self.batches,
                "errors": self.errors, "lastError": self.last_error, "db": str(self.db_path)}

    # ── 写线程 ──
    def _run(self):
        try:
            self._store = Store(self.db_path)
            self._tid = threading.get_ident()
        except Exception as exc:  # noqa: BLE001
            self.last_error = f"打开库失败：{exc}"
            self.errors += 1
            self._ready.set()
            return
        self._ready.set()
        st = self._store
        stopping = False
        while not stopping:
            item = self._q.get()
            evs, call = [], None
            while True:
                kind = item[0]
                if kind == "ev":
                    evs.append(item[1])
                elif kind == "call":
                    call = item
                elif kind == "stop":
                    stopping = True
                if call is not None or stopping or len(evs) >= self.batch:
                    break
                try:
                    item = self._q.get_nowait()
                except queue.Empty:
                    break
            if evs:
                self._flush(st, evs)
            if call is not None:
                _, fn, fut = call
                try:
                    fut.set(fn(st))
                except BaseException as exc:  # noqa: BLE001
                    self.errors += 1
                    self.last_error = f"{type(exc).__name__}: {exc}"
                    fut.set_error(exc)
        st.close()

    def _flush(self, st, evs):
        try:
            n = st.insert_events(evs)
            self.written += n
            self.batches += 1
        except Exception as exc:  # noqa: BLE001 - 写不进去也不能让线程退出
            self.errors += 1
            self.last_error = f"{type(exc).__name__}: {exc}"
            self.log(f"记忆库写入失败（{len(evs)} 条）：{self.last_error}")
            for row in evs:                       # 一批里有坏的，逐条再试一遍
                try:
                    self.written += st.insert_events([row])
                except Exception:  # noqa: BLE001
                    pass


class _Future:
    def __init__(self):
        self._ev = threading.Event()
        self._val = None
        self._err = None

    def set(self, v):
        self._val = v
        self._ev.set()

    def set_error(self, e):
        self._err = e
        self._ev.set()

    def result(self, timeout=None):
        if not self._ev.wait(timeout):
            raise TimeoutError("记忆库写线程没在时限内做完")
        if self._err is not None:
            raise self._err
        return self._val


_writer = None
_writer_lock = threading.Lock()


def get_writer(start=True, log=None):
    """进程里唯一的写者。"""
    global _writer
    with _writer_lock:
        if _writer is None:
            _writer = StoreWriter(log=log)
        if start:
            _writer.start()
        return _writer


def start_ticker(every=TICK_EVERY_S):
    """每隔一阵请求所有 brain 同步一次（激素、想起这些文件变了不会触发重建索引）。守护线程。"""
    def loop():
        time.sleep(60)
        while True:
            try:
                w = get_writer()
                for b in memindex.config().brains.values():
                    w.request_sync(b)
            except Exception:  # noqa: BLE001
                pass
            time.sleep(every)
    threading.Thread(target=loop, daemon=True, name="store-tick").start()


# ───────────────────────────── 影子召回对比 ─────────────────────────────

SHADOW_PIPE = 2         # 影子管线第几版。2 = 2026-11-06 修过四处差异；对比日志里没有这个数的行是老管线量的，不能跟修过的混着看
SHORT_GRAMS = 12        # 2 字词查库时，查询里最少见的几个（全表扫，别太多）


def _strength_view(brain, corpus, now):
    """和 /recall 同一份强度：recall.apply_strength 那个缓存（60 秒一换），没有就照它的做法建一份放进去。只读，不写盘。
    BRAIN_STRENGTH_IN_RECALL=0 关掉强度时返回 None，两边都用新鲜度。"""
    if not brain_recall.USE_STRENGTH:
        return None
    import sleep as brain_sleep
    key = (brain.id, brain.db)
    c = brain_recall._strength_cache.get(key)  # noqa: SLF001
    if c and now - c[0] <= brain_recall.STRENGTH_TTL_S and c[1] is corpus:
        return c[2]
    store = brain_sleep.load_strength_store(brain)
    brain_sleep.absorb_recall_log(brain, store, corpus)
    view = brain_sleep.StrengthView(brain, corpus, store, now)
    brain_recall._strength_cache[key] = (now, corpus, view)  # noqa: SLF001
    return view


def shadow_rank(rd, brain, corpus, query, sims, now, n_cand=80):
    """新管线的打分（2026-11-06 修过，方案第三节的四处差异）。「新」只新在候选从库里来，打分和 /search 一个算法：
    候选 = FTS5（3 字以上）+ 2 字词查库 + 向量前 n_cand，候选里没进库的块不算；
    关键词分 = recall._coverage（2 字一截、IDF 加权）；强度 = sleep.StrengthView（用上才加固）；重要度 = 索引的 weight；同源邻居按整个脑子数。
    返回按分数从高到低的 [{i, id, label, score, kw, cos, sem, imp, ret, graph, ...}]（i 是 corpus 下标）。"""
    import numpy as np
    owner = brain.id
    rows = corpus.rows
    idx_of = {r["id"]: i for i, r in enumerate(rows)}
    qgrams = brain_recall.grams(query)
    cov = brain_recall._coverage(corpus, qgrams)  # noqa: SLF001
    cand = set()
    for h in rd.search_memories(owner, query, limit=n_cand):
        i = idx_of.get(h["chunk_id"])
        if i is not None:
            cand.add(i)
    short = sorted((g for g in qgrams if len(g) == 2 and g in corpus.postings), key=corpus.idf, reverse=True)[:SHORT_GRAMS]
    by_short = [idx_of[c] for c in rd.search_short_grams(owner, short) if c in idx_of]
    cand.update(sorted(by_short, key=lambda i: -cov[i])[:n_cand])
    if len(sims):
        cand.update(int(i) for i in np.argsort(-sims)[:n_cand])
    if not cand:
        return []
    cids = [rows[i]["id"] for i in cand]
    mem = {}
    for k in range(0, len(cids), 400):
        part = cids[k:k + 400]
        for cid, mid in rd.conn.execute(
                f"SELECT chunk_id, id FROM memories WHERE owner=? AND gone=0 AND chunk_id IN ({','.join('?' * len(part))})", (owner, *part)):
            mem[cid] = mid
    # 同源邻居的种子在整个脑子里挑（跟 recall.rank 一样：话题最贴的前 5 块，有点贴的才算）
    sem_all = np.clip((sims - brain_recall.SEM_FLOOR) / (brain_recall.SEM_CEIL - brain_recall.SEM_FLOOR), 0.0, 1.0)
    pre_all = brain_recall.W_KW * np.asarray(cov) + brain_recall.W_SEM * sem_all
    seed_i = {int(i) for i in np.argsort(-pre_all, kind="stable")[:5] if pre_all[i] >= 0.10}
    seed_src = Counter(rows[i]["source"] for i in seed_i)
    view = _strength_view(brain, corpus, now)
    demote = brain_recall.load_demote(brain)
    base = []
    for i in cand:
        r = rows[i]
        if r["id"] not in mem:
            continue
        cos = float(sims[i])
        imp = float(r["weight"] if r.get("weight") is not None else memindex.importance_for(r["kind"], r["text"]))
        fresh = memindex.freshness(r["kind"], r["date_ts"], now, r["source"])
        ret = float(view.of(i)["retention"]) if view else fresh
        shared = seed_src.get(r["source"], 0) - (1 if i in seed_i else 0)
        graph = min(1.0, max(0, shared) / 3.0)
        n_dem = demote.get(corpus.ths[i], 0)
        pre = float(pre_all[i])
        # 跟 recall.rank + apply_strength 一样：降权乘在原分上，保持率替换新鲜度时不再乘
        score = (pre + brain_recall.W_IMP * imp + brain_recall.W_REC * fresh + brain_recall.W_GRAPH * graph) * brain_recall.demote_factor(n_dem) \
            - brain_recall.W_REC * fresh + brain_recall.W_REC * ret
        base.append({"i": i, "mid": mem[r["id"]], "id": r["id"], "label": r["label"], "text": r["text"], "kind": r["kind"], "source": r["source"],
                     "private": bool(r.get("private")), "kw": cov[i], "cos": cos, "sem": float(sem_all[i]), "imp": imp, "ret": ret, "graph": graph,
                     "demoted": n_dem, "meta": r.get("meta"), "date_ts": r["date_ts"], "pre": pre, "score": score,
                     "age_days": int(max(0.0, (now - float(r["date_ts"])) / 86400.0)) if r["date_ts"] else None})
    base.sort(key=lambda b: -b["score"])
    return base


def recall_compare(brain, query, model, n=5, now=None, db_path=None, log_path=None, write_log=True, offered=None):
    """影子对比：新管线（库里出候选，打分同现有）的前 n 条，和现有 recall 的结果比重合率。不改现有 /recall 的任何返回。
    两个对比：① 纯排序（search_hits，不卡门槛，和新管线的前 n 条）；② 实际会带进唤醒的（recall.recall，私聊规则，不写 recall-log、
    压着的事不浮）和新管线套同样门槛 / 排除后的结果。offered：这次 /recall 真递过去的块号，记进日志给 usage_compare 分开算。"""
    brain = brain if isinstance(brain, memindex.Brain) else memindex.get_brain(brain)
    now = now if now is not None else time.time()
    q = re.sub(r"\s+", " ", str(query or "")).strip()
    if not q:
        return {"ok": False, "error": "query 不能为空"}
    if not brain.db.exists():
        return {"ok": False, "error": "这个脑子还没有索引"}
    t0 = time.time()
    rd = Store(db_path, readonly=True)
    try:
        corpus = brain_recall.load_corpus(brain.db)
        sims = brain_recall._query_sims(corpus, model, [q])  # noqa: SLF001
        ranked = shadow_rank(rd, brain, corpus, q, sims, now)
        new_top = brain_recall.dedup(corpus, ranked, n)
        prod_top = brain_recall.search_hits(brain, q, k=n, model=model, now=now)
        rule = dict(brain_recall.RULES["private"])
        rule["k"] = n
        new_gated = []
        growth_seen = False
        # 跟 recall.recall 同样的门：没话题的句子（好的 / 晚安）什么都不想起，成长札记一次最多一条
        no_topic = sum(corpus.idf(g) for g in brain_recall.grams(q)) < brain_recall.TOPIC_MIN * corpus.scale
        for h in [] if no_topic else ranked:
            if h["score"] < rule["min_score"]:
                break
            if not brain_recall.passes_gate(h, rule) or brain_recall._excluded_for_recall(h, q, now):  # noqa: SLF001
                continue
            if "成长札记" in str(h.get("label") or ""):
                if growth_seen:
                    continue
                growth_seen = True
            new_gated.append(h)
        new_gated = brain_recall.dedup(corpus, new_gated, n)
        prod_recall = brain_recall.recall(brain, q, mode="private", k=n, model=model, now=now, pressed_prob=0, write_log=False)["items"]
    finally:
        rd.close()
    ids = lambda hs: [h["id"] for h in hs]  # noqa: E731
    a, b = ids(prod_top), ids(new_top)
    ga, gb = [it["id"] for it in prod_recall], ids(new_gated)
    res = {
        "ok": True, "brain": brain.id, "q": q, "n": n, "tookMs": int((time.time() - t0) * 1000),
        "overlap": round(len(set(a) & set(b)) / max(1, min(n, max(len(a), len(b)))), 3), "top1Same": bool(a and b and a[0] == b[0]),
        "prod": [{"id": h["id"], "label": h["label"], "score": round(h["score"], 3)} for h in prod_top],
        "new": [{"id": h["id"], "label": h["label"], "score": round(h["score"], 3), "kw": round(h["kw"], 3), "cos": round(h["cos"], 3),
                 "imp": round(h["imp"], 2), "ret": round(h["ret"], 3)} for h in new_top],
        "recallProd": ga, "recallNew": gb, "pipe": SHADOW_PIPE,
        "recallOverlap": round(len(set(ga) & set(gb)) / len(set(ga) | set(gb)), 3) if (ga or gb) else None,
    }
    if offered is not None:
        res["offered"] = [str(x) for x in offered]
    if write_log:
        try:
            _append_compare_log(log_path or compare_log_path(), {"at": now_ms(), "brain": brain.id, "q": brain_recall.mask_digits(q)[:60], **{k: v for k, v in res.items() if k not in ("ok", "brain", "q")}})
        except OSError:
            pass
    return res


def usage_compare(brain, now=None, log_path=None):
    """两边挑的不一样时，她接下来的回话用上了哪一边（方案第三节：换真本不能只看「跟老的一样」）。判法就是 sleep.UsageJudge，不调模型。
    只看修过的管线量的行（pipe ≥ SHADOW_PIPE）、满 12 分钟的（等她回完话）；比「实际会递过去的」两份（recallProd / recallNew）里各自独有的块。
    注意老的占便宜：老的挑的常常真递给她了，新的独有的她根本没看见。所以 offered / usedOffered 单列（这回真递过去的有几段、其中用上几段），
    校准时要看扣掉真递过去之后的数。块已经不在索引里的判不了，算 lost。只读，不写文件；判过的走 sleep 的缓存。
    返回 {rows, differ, waiting, lost, reachable, old: {picks, used, offered, usedOffered}, new: {同上}, wins: {old, new, both, neither}}。"""
    import sleep as brain_sleep
    brain = brain if isinstance(brain, memindex.Brain) else memindex.get_brain(brain)
    now = int(now if now is not None else now_ms())
    settle = now - brain_sleep.USE_SETTLE_S * 1000
    out = {"rows": 0, "differ": 0, "waiting": 0, "lost": 0, "reachable": None,
           "old": {"picks": 0, "used": 0, "offered": 0, "usedOffered": 0}, "new": {"picks": 0, "used": 0, "offered": 0, "usedOffered": 0},
           "wins": {"old": 0, "new": 0, "both": 0, "neither": 0}}
    if not brain.db.exists():
        return out
    rows = []
    for _line, j in _jsonl(Path(log_path) if log_path else compare_log_path()):
        if j.get("brain") == brain.id and int(j.get("pipe") or 0) >= SHADOW_PIPE:
            # 对比是想起之后才跑完的，记的是跑完的时间，往回扣掉花的工夫才是递过去那一刻
            at = int(j.get("at") or 0) - int(j.get("tookMs") or 0)
            if at > settle:
                out["waiting"] += 1
            else:
                rows.append((at, j))
    out["rows"] = len(rows)
    corpus = brain_recall.load_corpus(brain.db)
    idx_of = {r["id"]: i for i, r in enumerate(corpus.rows)}
    judge = brain_sleep.UsageJudge(brain, corpus)
    diffs = [(at, j) for at, j in rows if set(j.get("recallProd") or []) != set(j.get("recallNew") or [])]
    if diffs:
        judge.prepare(min(a for a, _j in diffs), max(a for a, _j in diffs))
    out["reachable"] = judge.reachable
    for at, j in diffs:
        a, b = set(j.get("recallProd") or []), set(j.get("recallNew") or [])
        offered = set(j.get("offered") or [])
        out["differ"] += 1
        judge.prepare(at, at)      # 别的线程可能把消息缓存换成了别的时间段（prepare 够用就不读库）
        won = {}
        for name, only in (("old", a - b), ("new", b - a)):
            side = out[name]
            won[name] = False
            for cid in only:
                i = idx_of.get(cid)
                if i is None:
                    out["lost"] += 1
                    continue
                used = judge.used(i, at)
                side["picks"] += 1
                side["used"] += int(used)
                side["offered"] += int(cid in offered)
                side["usedOffered"] += int(used and cid in offered)
                won[name] = won[name] or used
        out["wins"]["both" if won["old"] and won["new"] else "old" if won["old"] else "new" if won["new"] else "neither"] += 1
    return out


def _append_compare_log(p, entry):
    p = Path(p)
    p.parent.mkdir(parents=True, exist_ok=True)
    with open(p, "a", encoding="utf-8") as f:
        f.write(json.dumps(entry, ensure_ascii=False) + "\n")
    try:
        if p.stat().st_size > 4 * 1024 * 1024:
            keep = p.read_text(encoding="utf-8").splitlines()[-COMPARE_LOG_KEEP:]
            tmp = p.with_name(p.name + f".{os.getpid()}.tmp")
            tmp.write_text("\n".join(keep) + "\n", encoding="utf-8")
            os.replace(tmp, p)
    except OSError:
        pass


# ───────────────────────────── 导出 / 导入事件（备份用）─────────────────────────────

# 备份导出时默认不带的：从聊天记录 md / 瞬间 jsonl 回填来的消息和瞬间。那些文件本身就在备份里（永久保存、不轮转），
# 恢复后跑一遍 sync 就能重新生成；live 来的、以及会轮转 / 截断的源（激素、工具调用、想起、逛过的……）照常导出。
REGENERABLE_KINDS = ("msg_in", "msg_out", "moment")


def _moments_on_disk(owner):
    """这个人瞬间文件里现在还有的瞬间 → 事件的 dedup 集合。读不到脑子就是空的（那就全导，多带不丢）。"""
    out = set()
    try:
        brain = memindex.get_brain(owner)
        for f in Path(brain.moments).glob("*.jsonl"):
            for line, ep in _jsonl(f):
                out.add(f"moment:{f.stem}:{ep.get('id') or sha1(line)[:10]}")
    except Exception:  # noqa: BLE001
        return set()
    return out


def export_events(store, out_dir, everything=False):
    """事件导出成 jsonl（每人一个文件，按 id 排序，同样的库导出的内容逐字节相同）。备份走文本是因为二进制库没法按号码脱敏。
    默认不带 REGENERABLE_KINDS 里回填来的那部分（everything=True 全导）。
    2026-11-06 记#8：瞬间文件每个出处有上限（src/episodes.js perKey），挤掉的那些只剩库里一份，不算「能重新生成」，要导出来。"""
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    counts = {}
    regen = tuple(k for k in REGENERABLE_KINDS if k != "moment")
    skip = "" if everything else f" AND NOT (source!='live' AND kind IN ({','.join(repr(k) for k in regen)}))"
    # 2026-11-12 老大「按月拆」：一人一个文件到了 50MB（GitHub 单文件提醒线），改成 events-<owner>/<北京时间 YYYY-MM>.jsonl。
    # 2026-12-08 改成按天拆：events-<owner>/<北京时间 YYYY-MM-DD>.jsonl。按月时 11 月那份涨到 91MB（经历合并时沿用原来的时间，
    # 12 月了还往 11 月里写），快到 GitHub 100MB 硬上限；一天最多几 MB，补进旧日子的事件也只改那一天的小文件。
    # 旧的单文件 events-<owner>.jsonl、按月的 <YYYY-MM>.jsonl 导出时删掉；导入都认（同一个文件夹里的 *.jsonl 全读）。
    for owner in OWNERS:
        month_dir = out_dir / f"events-{owner}"
        month_dir.mkdir(parents=True, exist_ok=True)
        n = 0
        on_disk = set() if everything else _moments_on_disk(owner)
        files = {}
        try:
            for _id, at, kind, chat, text, meta, hormone, source, dedup in store.conn.execute(
                    f"SELECT id, at, kind, chat, text, meta, hormone, source, dedup FROM events WHERE owner=?{skip} ORDER BY id", (owner,)):
                if kind == "moment" and source != "live" and dedup in on_disk:
                    continue
                month = datetime.fromtimestamp((at or 0) / 1000, memindex.BJ).strftime("%Y-%m-%d")  # 名字沿用 month，实际是一天
                f = files.get(month)
                if f is None:
                    f = files[month] = open(month_dir / f"{month}.jsonl.tmp", "w", encoding="utf-8", newline="\n")
                f.write(_dumps({"at": at, "kind": kind, "chat": chat, "text": text, "meta": _loads(meta), "hormone": _loads(hormone),
                                "source": source, "dedup": dedup}) + "\n")
                n += 1
        finally:
            for f in files.values():
                f.close()
        for month in files:
            os.replace(month_dir / f"{month}.jsonl.tmp", month_dir / f"{month}.jsonl")
        for old in month_dir.glob("*.jsonl"):        # 这次没有的月份（库里已经没了）不留旧文件
            if old.stem not in files:
                old.unlink()
        legacy = out_dir / f"events-{owner}.jsonl"
        if legacy.exists():
            legacy.unlink()
        counts[owner] = n
    return counts


def _event_files(in_dir, owner):
    """导出的事件文件：旧版单文件 events-<owner>.jsonl，加上 events-<owner>/*.jsonl（按月或按天，按文件名排）。"""
    files = []
    legacy = in_dir / f"events-{owner}.jsonl"
    if legacy.exists():
        files.append(legacy)
    month_dir = in_dir / f"events-{owner}"
    if month_dir.is_dir():
        files.extend(sorted(month_dir.glob("*.jsonl")))
    return files


def import_events(store, in_dir):
    """从导出的 jsonl 补回事件（恢复用）。按 dedup 去重，重复跑不会重复。"""
    in_dir = Path(in_dir)
    added = {}
    for owner in OWNERS:
        files = _event_files(in_dir, owner)
        if not files:
            continue
        rows = []
        for f in files:
            for _line, j in _jsonl(f):
                j["owner"] = owner
                try:
                    rows.append(normalize_event(j, strict_at=True))
                except ValueError:
                    continue
                if len(rows) >= 2000:
                    added[owner] = added.get(owner, 0) + store.insert_events(rows)
                    rows = []
        added[owner] = added.get(owner, 0) + store.insert_events(rows)
    return added


# ───────────────────────────── HTTP（service.py 里一行接上）─────────────────────────────

def handle_http(method, path, qs, body, model=None):
    """返回 (状态码, 字典)；不认识的路径返回 None。写事件只入队（单写者），读用只读连接。永不抛错。"""
    try:
        if method == "POST" and path == "/events":
            items = body.get("events") if isinstance(body.get("events"), list) else [body]
            if not items or len(items) > 2000:
                return 400, {"ok": False, "error": "events 要 1～2000 条"}
            ok, bad, first = get_writer().put_events([x for x in items if isinstance(x, dict)])
            code = 200 if ok or not bad else 400
            return code, {"ok": bool(ok) or not bad, "queued": ok, "rejected": bad, "error": first}
        if method == "GET" and path == "/store/stats":
            w = get_writer()
            if not w.db_path.exists():
                return 503, {"ok": False, "error": "记忆库还没建好", "writer": w.stats()}
            rd = Store(w.db_path, readonly=True)
            try:
                return 200, {"ok": True, **rd.stats(), "writer": w.stats()}
            finally:
                rd.close()
        if method == "POST" and path == "/store/sync":
            b = memindex.config().resolve(body.get("brain"))
            if b is None:
                return 400, {"ok": False, "error": f"不认识的 brain：{body.get('brain')}"}
            w = get_writer()
            if body.get("wait") is False:
                return 200, {"ok": True, "queued": w.request_sync(b, force=bool(body.get("force")))}
            return 200, {"ok": True, **w.call(lambda st: st.sync_brain(b, force=bool(body.get("force"))))}
        if method == "POST" and path == "/store/recall-compare":
            b = memindex.config().resolve(body.get("brain"))
            if b is None:
                return 400, {"ok": False, "error": f"不认识的 brain：{body.get('brain')}"}
            if model is None:
                return 503, {"ok": False, "error": "embedding 模型还没加载好"}
            try:
                n = max(1, min(10, int(body.get("n") or 5)))
            except (TypeError, ValueError):
                n = 5
            r = recall_compare(b, str(body.get("query") or ""), model, n=n, db_path=get_writer().db_path)
            return (200 if r.get("ok") else 400), r
    except Exception as exc:  # noqa: BLE001
        return 500, {"ok": False, "error": f"{type(exc).__name__}: {exc}"}
    return None


# ───────────────────────────── 命令行 ─────────────────────────────

def _brains_arg(arg):
    cfg = memindex.config()
    if not arg or arg == "all":
        return list(cfg.brains.values())
    b = cfg.resolve(arg)
    if b is None:
        raise SystemExit(f"不认识的 brain：{arg}")
    return [b]


def _cli():
    argv = sys.argv[1:]
    cmd = argv[0] if argv else "stats"
    rest = argv[1:]

    def opt(name, default=None):
        if name in rest:
            i = rest.index(name)
            v = rest[i + 1] if i + 1 < len(rest) else default
            del rest[i:i + 2]
            return v
        return default

    def flag(name):
        if name in rest:
            rest.remove(name)
            return True
        return False

    brain_arg = opt("--brain")
    force = flag("--force")
    if cmd in ("sync", "import-md", "backfill-events"):
        st = Store()
        for b in _brains_arg(brain_arg):
            t0 = time.time()
            if cmd == "sync":
                print(json.dumps(st.sync_brain(b, force=force), ensure_ascii=False))
            elif cmd == "import-md":
                print(json.dumps({"brain": b.id, "memories": st.sync_memories(b, force=force), "tookMs": int((time.time() - t0) * 1000)}, ensure_ascii=False))
                st.refresh_recall_stats(b.id, full=force, brain=b)
            else:
                print(json.dumps({"brain": b.id, "events": st.backfill_events(b, force=force), "tookMs": int((time.time() - t0) * 1000)}, ensure_ascii=False))
        st.close()
    elif cmd == "stats":
        st = Store(readonly=True)
        print(json.dumps(st.stats(), ensure_ascii=False, indent=2))
        st.close()
    elif cmd == "search":
        st = Store(readonly=True)
        b = _brains_arg(brain_arg)[0]
        for h in st.search_memories(b.id, " ".join(rest), limit=10):
            row = st.conn.execute("SELECT label, substr(content,1,80) FROM memories WHERE id=?", (h["id"],)).fetchone()
            print(h["mode"], h["rank"], row)
        st.close()
    elif cmd == "migrate-moments":     # 2026-11-06 记#4：--dry 只数；真跑是记忆服务起来时写线程自己做，服务开着别手动真跑（单写者）
        dry = flag("--dry")
        st = Store(readonly=dry)
        for b in _brains_arg(brain_arg):
            print(json.dumps({"brain": b.id, "dry": dry, **st.migrate_moment_hash(b.id, dry=dry)}, ensure_ascii=False))
        st.close()
    elif cmd == "export":
        out = opt("--out")
        if not out:
            raise SystemExit("要 --out 目录")
        st = Store(readonly=True)
        print(json.dumps(export_events(st, out, everything=flag("--all")), ensure_ascii=False))
        st.close()
    elif cmd == "import-events":
        src = opt("--in")
        if not src:
            raise SystemExit("要 --in 目录")
        st = Store()
        print(json.dumps(import_events(st, src), ensure_ascii=False))
        st.close()
    else:
        print(__doc__)


if __name__ == "__main__":
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:  # noqa: BLE001
        pass
    _cli()
