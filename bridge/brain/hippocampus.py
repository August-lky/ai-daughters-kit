"""
海马体（2026-11-06 老大批：管记忆的几块收归一个真正的海马体，记、存、想起、睡觉整理都归它；SQLite 也放在它里面）。

第一步只「立器官」：不搬任何文件、不改任何记忆、不改想起的结果。这里把散在各处的海马体的活收成一张状态表，
记忆服务的 GET /hippocampus/status 原样给出去；控制台、神经图、以后开会的主会话都从这一个口子看。方案见
workspace/妈妈/方案-海马体-2026-11-06.md。

海马体的四部分，眼下各在哪（PARTS，接口里也带着，给人看、给以后的调用方认路）：
  encode       记：瞬间（桥接 episode-chatlog.js / scripts/moments-run.mjs → <脑子>/瞬间/*.jsonl）、
               经历库 L1～L5（scripts/experience-run.mjs --night → <脑子>/经历/）
  store        存：她们的本子（md，她们自己写、自己改，真本）、向量索引（.索引/vectors.db）、
               记忆库 SQLite（state/memory-store/store.db）：2026-11-26 两条标准都过（第一条对上 妹妹 86% / 姐姐 91%，不一样的那些新管线不比老的差），
               老大批「库当真本」——想起次数（只算真用上的）、事件以库为准；本子文字仍以 md 为准，强度仍由 sleep.py 的 记忆强度.json 算，想起照旧走 recall.py
  recall       想起：/recall（叫醒她时递过去的）、/search（她自己搜的），往会话里递的是 DSH 插件和 sister.mjs 的回忆块
  consolidate  睡觉整理：/sleep-replay（回放加固、温习、合并候选、淡化候选、梦）、遗忘曲线（记忆强度.json）

只读：这个文件不写任何文件。「她真用上了几次」要把今天递过去的跟她的回话比一遍（sleep.absorb_recall_log，
只在内存里算，跟 /strength 一样），所以 deep 版要几百毫秒到一两秒，服务里按脑子缓存 60 秒。

用法：python hippocampus.py [whale|sister] [--light]   打印一个人的状态（调试用）
"""
import json
import re
import sqlite3
import sys
import threading
import time
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))
import index as memindex  # noqa: E402
import recall  # noqa: E402
import sleep as brain_sleep  # noqa: E402

VERSION = 1
DAY_MS = 86400 * 1000
BJ_MS = 8 * 3600 * 1000
CACHE_S = 60.0                 # 服务里同一个脑子 60 秒内只算一回 deep
COMPARE_TAIL = 3000            # 双轨对比只看最近这么多行（文件本身 4MB 截短）
COMPARE_RECENT_H = 48          # 「最近」的对比率：两天内
STALE_COMPARE_H = 24           # 对比记录一天没新的，算没在跑

PARTS = {
    "encode": {"name": "记", "pieces": [
        {"key": "moments", "name": "瞬间", "where": "<脑子>/瞬间/*.jsonl", "by": "桥接 episode-chatlog.js、scripts/moments-run.mjs"},
        {"key": "experiences", "name": "经历库 L1～L5", "where": "<脑子>/经历/", "by": "scripts/experience-run.mjs --night"},
    ]},
    "store": {"name": "存", "pieces": [
        {"key": "notebooks", "name": "她们的本子（md，真本）", "where": "<脑子>/**/*.md、聊天记录/", "by": "她们自己写、自己改"},
        {"key": "vectors", "name": "向量索引", "where": "<脑子>/.索引/vectors.db", "by": "brain/index.py（记忆服务看着本子自动重建）"},
        {"key": "db", "name": "记忆库 SQLite（双轨）", "where": "state/memory-store/store.db", "by": "brain/store.py（记忆服务的写线程）"},
    ]},
    "recall": {"name": "想起", "pieces": [
        {"key": "offered", "name": "叫醒时递过去的", "where": "<脑子>/.索引/recall-log.jsonl", "by": "/recall（DSH 插件 dsh-fish-memory、sister.mjs 回忆块）"},
        {"key": "self", "name": "她自己搜的", "where": "<脑子>/.索引/search-log.jsonl", "by": "/search self:true（memory_recall）"},
    ]},
    "consolidate": {"name": "睡觉整理", "pieces": [
        {"key": "replay", "name": "睡眠回放、温习、合并 / 淡化候选、梦", "where": "<脑子>/.索引/睡眠整理/、梦/", "by": "/sleep-replay（brain/sleep.py）"},
        {"key": "strength", "name": "遗忘曲线（记忆强度）", "where": "<脑子>/.索引/记忆强度.json", "by": "brain/sleep.py"},
    ]},
}

_AT_RE = re.compile(r'"at"\s*:\s*(\d{10,})')
_OP_RE = re.compile(r'"op"\s*:\s*"(\w+)"')


# ───────────────────────────── 小件 ─────────────────────────────

def day_start_ms(brain, now_ms):
    """北京时间「今天」从几点开始，按本机毫秒给（本机时钟有偏差，按 state/clock-skew.json 扣掉再算日界）。"""
    skew = int(memindex.clock_skew_ms(brain))
    real = now_ms - skew
    return (real + BJ_MS) // DAY_MS * DAY_MS - BJ_MS + skew


def _lines(p):
    try:
        return Path(p).read_text(encoding="utf-8").splitlines()
    except OSError:
        return []


def _at_of(line):
    m = _AT_RE.search(line[:200])
    return int(m.group(1)) if m else 0


def _read_json(p, default=None):
    try:
        return json.loads(Path(p).read_text(encoding="utf-8-sig"))
    except (OSError, ValueError):
        return default


def _size(p):
    try:
        return Path(p).stat().st_size
    except OSError:
        return 0


def _rate(xs):
    xs = [x for x in xs if x is not None]
    return round(sum(xs) / len(xs), 3) if xs else None


def _md_files(d, skip=(".索引", "归档")):
    out = []
    d = Path(d)
    if not d.exists():
        return out
    for p in d.rglob("*.md"):
        rel = p.relative_to(d).parts
        if rel and rel[0] in skip:
            continue
        out.append(p)
    return out


# ───────────────────────────── 记 ─────────────────────────────

def encode_part(brain, day0):
    """今天记了几件：瞬间（按 at）、经历库（L1 经历按 op 分新记 / 改说法 / 合并；场景、模式、信念只数现在有几条）。"""
    moments_today, moments_total, last = 0, 0, 0
    by_place = Counter()
    for f in sorted(Path(brain.moments).glob("*.jsonl")) if Path(brain.moments).exists() else []:
        for ln in _lines(f):
            if not ln.strip():
                continue
            at = _at_of(ln)
            moments_total += 1
            last = max(last, at)
            if at >= day0:
                moments_today += 1
                by_place["私聊" if f.stem.startswith(("private_", "douyin")) else "群里"] += 1
    exp_dir = brain.dir / "经历"
    ops, live, exp_last = Counter(), {}, 0
    for ln in _lines(exp_dir / "经历.jsonl"):
        if not ln.strip():
            continue
        at = _at_of(ln)
        m = _OP_RE.search(ln[:200])
        op = m.group(1) if m else "add"
        exp_last = max(exp_last, at)
        if at >= day0 and op in ("add", "update", "merge"):
            ops[op] += 1
        try:
            j = json.loads(ln)
        except ValueError:
            continue
        if j.get("id"):
            live[j["id"]] = not (j.get("item") or {}).get("dissolved")

    def count_live(name, key):
        seen = {}
        for ln in _lines(exp_dir / name):
            try:
                j = json.loads(ln)
            except ValueError:
                continue
            body = j.get(key) or j.get("item") or {}
            if j.get("id"):
                seen[j["id"]] = not body.get("dissolved")
        return sum(1 for v in seen.values() if v)

    return {
        "day0": day0,
        "moments": {"today": moments_today, "byPlace": dict(by_place), "total": moments_total, "lastAt": last or None},
        "experiences": {
            "today": {"add": ops["add"], "update": ops["update"], "merge": ops["merge"]},
            "total": sum(1 for v in live.values() if v), "lastAt": exp_last or None,
            "scenes": count_live("场景.jsonl", "scene"), "patterns": count_live("模式.jsonl", "pattern"), "beliefs": count_live("信念.jsonl", "belief"),
        },
    }


# ───────────────────────────── 想起 ─────────────────────────────

def recall_part(brain, day0, now, deep=True):
    """今天想起了几次：叫醒时递过去的（recall-log，有几次真递了东西、一共几段）、她自己搜的（search-log）；
    deep：递过去的里她真用上了几段（跟 /strength 同一个判法，满 12 分钟才判，没满的算「还没判」）。"""
    offered_calls, offered_empty, offered_picks, last = 0, 0, 0, 0
    for ln in _lines(brain.recall_log)[-recall.LOG_KEEP:]:
        at = _at_of(ln)
        if at < day0:
            continue
        try:
            n = len(json.loads(ln).get("picks") or [])
        except ValueError:
            continue
        last = max(last, at)
        if n:
            offered_calls += 1
            offered_picks += n
        else:
            offered_empty += 1
    self_calls, self_picks = 0, 0
    for ln in _lines(brain_sleep.search_log_file(brain)):
        at = _at_of(ln)
        if at < day0:
            continue
        try:
            self_picks += len(json.loads(ln).get("picks") or [])
        except ValueError:
            continue
        self_calls += 1
        last = max(last, at)
    out = {"offered": {"calls": offered_calls, "picks": offered_picks, "nothing": offered_empty},
           "self": {"calls": self_calls, "picks": self_picks}, "lastAt": last or None, "used": None}
    if deep and brain.db.exists():
        out["used"] = usage_today(brain, day0, now)
    return out


def usage_today(brain, day0, now):
    """今天递过去的段里她用上了几段、自己搜到的几段、回放了几段（只在内存里吸收，不写盘）。"""
    corpus = recall.load_corpus(brain.db)
    store = brain_sleep.load_strength_store(brain)
    pending = brain_sleep.absorb_recall_log(brain, store, corpus, now=now / 1000.0)
    c = Counter()
    for it in (store.get("items") or {}).values():
        for e in it.get("events") or []:
            if len(e) < 2 or int(e[0]) < day0:
                continue
            if e[1] == "recall":
                c["self" if len(e) > 2 and e[2] == "self" else "used"] += 1
            elif e[1] in ("offered", "replay"):
                c[e[1]] += 1
    judged = c["used"] + c["offered"]
    settle = int(now - brain_sleep.USE_SETTLE_S * 1000)
    waiting = 0
    for ln in _lines(brain.recall_log)[-recall.LOG_KEEP:]:
        at = _at_of(ln)
        if at > settle:
            try:
                waiting += len(json.loads(ln).get("picks") or [])
            except ValueError:
                pass
    return {"used": c["used"], "notUsed": c["offered"], "self": c["self"], "replay": c["replay"], "judged": judged,
            "rate": round(c["used"] / judged, 3) if judged else None, "waiting": waiting, "absorbed": pending}


# ───────────────────────────── 睡觉整理 ─────────────────────────────

def consolidate_part(brain):
    """最近一觉整理了什么（加固、温习、合并候选、该淡化、梦），和遗忘曲线现在的样子（存下的概况，不现算）。"""
    meta = brain_sleep._last_report_meta(brain)  # noqa: SLF001
    last = None
    if meta:
        rep = _read_json(brain_sleep.report_dir(brain) / meta["file"], {}) or {}
        c = rep.get("counts") or {}
        last = {"sleepId": meta.get("sleepId"), "at": meta.get("at"),
                "reinforced": c.get("reinforced"), "reviewed": c.get("reviewed"), "mergeGroups": c.get("mergeGroups"),
                "fade": c.get("fade"), "demoted": c.get("demoted"), "dreams": c.get("dreamFragments"),
                "avgBefore": (rep.get("strengthBefore") or {}).get("avg"), "avgAfter": (rep.get("strengthAfter") or {}).get("avg")}
    j = _read_json(brain_sleep.strength_file(brain), {}) or {}
    s = j.get("summary") or {}
    bins = s.get("bins") or []
    strength = None
    if s:
        strength = {"total": s.get("total"), "avg": s.get("avg"), "reinforced": s.get("reinforced"), "demoted": s.get("demoted"),
                    "weak": bins[0].get("n") if bins else None, "byLayer": s.get("byLayer"), "usage": s.get("usage"),
                    "updatedAt": j.get("updatedAt") or None}
    return {"lastSleep": last, "strength": strength}


# ───────────────────────────── 存 ─────────────────────────────

def store_part(brain, day0, now, deep=True, db_path=None, compare_log=None):
    """库和本子各多大、双轨对得上多少。本子 = 脑子里的 md（不算 .索引、归档）+ 聊天记录；库 = store.db 里这个人的行。"""
    notes = _md_files(brain.dir)
    chat_dir = next((p for p, kind in brain.extra if kind == "聊天记录"), None)
    chats = list(Path(chat_dir).glob("*.md")) if chat_dir and Path(chat_dir).exists() else []
    out = {
        "notebooks": {"files": len(notes), "bytes": sum(_size(p) for p in notes)},
        "chatLogs": {"files": len(chats), "bytes": sum(_size(p) for p in chats)},
        "vectors": {"bytes": _size(brain.db)},
        "db": db_part(brain, day0, deep=deep, db_path=db_path),
        "compare": compare_part(brain, now, deep=deep, compare_log=compare_log),
    }
    return out


def _db_path(db_path=None):
    if db_path:
        return Path(db_path)
    try:
        import store as brain_store
        return brain_store.default_db_path()
    except Exception:  # noqa: BLE001
        return memindex.config().base / "state" / "memory-store" / "store.db"


def db_part(brain, day0, deep=True, db_path=None):
    """记忆库：整个文件多大（两个人共用一个库）；deep 时只读地数这个人的记忆条数、今天的事件数、最近一次同步。"""
    p = _db_path(db_path)
    out = {"exists": p.exists(), "bytes": _size(p), "walBytes": _size(p.with_name(p.name + "-wal")), "shared": True}
    if not deep or not p.exists():
        return out
    try:
        conn = sqlite3.connect(f"file:{p.as_posix()}?mode=ro", uri=True, timeout=5)
        try:
            conn.execute("PRAGMA busy_timeout=5000")
            act, gone = conn.execute("SELECT SUM(gone=0), SUM(gone=1) FROM memories WHERE owner=?", (brain.id,)).fetchone()
            ev_today = conn.execute("SELECT COUNT(*) FROM events WHERE owner=? AND at>=?", (brain.id, day0)).fetchone()[0]
            kinds = dict(conn.execute("SELECT kind, COUNT(*) FROM events WHERE owner=? AND at>=? GROUP BY kind", (brain.id, day0)).fetchall())
            row = conn.execute("SELECT v FROM kv WHERE k=?", (f"last_sync:{brain.id}",)).fetchone()
        finally:
            conn.close()
        last = None
        if row and row[0]:
            try:
                last = json.loads(row[0])
            except ValueError:
                last = None
        out.update(memories={"active": int(act or 0), "gone": int(gone or 0)}, eventsToday=int(ev_today or 0),
                   eventsTodayByKind=kinds, lastSync=(last or {}).get("at") if isinstance(last, dict) else None)
    except sqlite3.Error as exc:
        out["error"] = f"{type(exc).__name__}: {exc}"[:120]
    return out


def compare_part(brain, now, deep=True, compare_log=None):
    """双轨对比（store.recall_compare 写的 state/store-recall-compare.jsonl）：第一条对得上的比例、前 5 条重合、
    实际会递过去的那几条重合；全部（最近 COMPARE_TAIL 行里）、最近两天、修过四处差异之后（fixed，11-14 校准看这份）各算一份。
    deep：两边不一样时她用上了哪一边（store.usage_compare，只读）。"""
    p = Path(compare_log) if compare_log else memindex.config().base / "state" / "store-recall-compare.jsonl"
    rows = []
    for ln in _lines(p)[-COMPARE_TAIL:]:
        try:
            j = json.loads(ln)
        except ValueError:
            continue
        if j.get("brain") == brain.id:
            rows.append(j)

    def agg(rs):
        return {"n": len(rs), "top1Same": _rate([1.0 if r.get("top1Same") else 0.0 for r in rs]),
                "overlap": _rate([r.get("overlap") for r in rs]), "recallOverlap": _rate([r.get("recallOverlap") for r in rs])}

    recent = [r for r in rows if int(r.get("at") or 0) >= now - COMPARE_RECENT_H * 3600 * 1000]
    last = max((int(r.get("at") or 0) for r in rows), default=0)
    out = {"all": agg(rows), "recent": agg(recent), "recentHours": COMPARE_RECENT_H, "lastAt": last or None,
           "running": bool(last and now - last < STALE_COMPARE_H * 3600 * 1000)}
    try:
        import store as brain_store
        out["fixed"] = agg([r for r in rows if int(r.get("pipe") or 0) >= brain_store.SHADOW_PIPE])
        if deep:
            out["usage"] = brain_store.usage_compare(brain, now=now, log_path=p)
    except Exception as exc:  # noqa: BLE001 - 这一小块坏了不拖累上面的比例
        out["usageError"] = f"{type(exc).__name__}: {exc}"[:160]
    return out


# ───────────────────────────── 合起来 ─────────────────────────────

def status(brain, now=None, deep=True, db_path=None, compare_log=None):
    """一个人的海马体此刻的样子。brain：memindex.Brain 或名字；now：本机毫秒。哪一块读不到，那一块给 {"error": …}，不抛。"""
    brain = brain if isinstance(brain, memindex.Brain) else memindex.get_brain(brain)
    now = int(now if now is not None else time.time() * 1000)
    day0 = day_start_ms(brain, now)
    t0 = time.time()
    out = {"ok": True, "version": VERSION, "brain": brain.id, "name": brain.name, "at": now, "day0": day0, "deep": bool(deep)}

    def part(key, fn):
        try:
            out[key] = fn()
        except Exception as exc:  # noqa: BLE001 - 一块坏了不拖累别的块
            out[key] = {"error": f"{type(exc).__name__}: {exc}"[:160]}

    part("encode", lambda: encode_part(brain, day0))
    part("recall", lambda: recall_part(brain, day0, now, deep=deep))
    part("consolidate", lambda: consolidate_part(brain))
    part("store", lambda: store_part(brain, day0, now, deep=deep, db_path=db_path, compare_log=compare_log))
    out["tookMs"] = int((time.time() - t0) * 1000)
    return out


_cache = {}
_cache_lock = threading.Lock()


def status_cached(brain, deep=True, max_age_s=CACHE_S, **kw):
    """服务里用：同一个脑子 deep 版 60 秒内只算一回（控制台每分钟问一次，两个人一起问）。"""
    key = (brain.id, bool(deep))
    with _cache_lock:
        hit = _cache.get(key)
        if hit and time.time() - hit[0] < max_age_s:
            return {**hit[1], "cachedMs": int((time.time() - hit[0]) * 1000)}
    r = status(brain, deep=deep, **kw)
    with _cache_lock:
        _cache[key] = (time.time(), r)
    return r


if __name__ == "__main__":
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:  # noqa: BLE001
        pass
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    print(json.dumps(status(memindex.get_brain(args[0] if args else None), deep="--light" not in sys.argv), ensure_ascii=False, indent=2))
