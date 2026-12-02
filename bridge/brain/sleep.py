"""
睡眠回放 + 做梦（海马体 → 新皮层的记忆转存；快速眼动睡眠里把几段记忆拼在一起）。2026-10-30 老大批准，先做影子。

为什么要有它：脑子只进不出，记忆越攒越多，几周后想起的质量会被淹掉。人在睡觉时会整理记忆：白天的事回放一遍，
重要的加固，相似的合并，没人碰的慢慢淡掉；被想起得越多记得越牢（遗忘曲线 + 间隔强化）；做梦时把几段记忆拼在一起。

**现在全是影子**：只算、只记录，不删、不改她们的任何记忆文件。只写 .索引/ 下面的三样：
  .索引/记忆强度.json            每块记忆被加固的历史（想起 / 回放），强度随时现算
  .索引/睡眠整理/<日期>.json      一次「睡了一觉」的整理报告：加固了哪些、哪些可以合并、哪些该淡掉——只列不改
  .索引/梦/<日期>.json            梦的素材：从哪几段记忆拼出来的、几个元素、什么情绪；不写成散文、不调模型
以后要不要真的合并 / 归档、强度什么时候接进 recall 打分，由老大定（见 compare_scoring 和 workspace 里的汇报）。

一、记忆强度（遗忘曲线 + 间隔强化，FSRS 的简化版）
  稳定度 S（天，= 半衰期）：起点 S0 = 这一层的半衰期 ×（0.6 + 0.8 × 重要度）×（1 + 情绪强度）。
    2026-11-05（七之九）层按 Google「Sleep」的快慢谱分：当下（聊天原话、便签、日记碎碎念）14 天 → 经历（瞬间、日子、记过的事）90
    → 模式（笔记）240 → 信念（长期、人）365；身份不衰减。越往后写得越少、忘得越慢（LAYER_OF_KIND / LAYER_HALF_LIFE）。
  保持率 R = 0.5 ^ (距上次加固的天数 / S)。强度 = R × 降权系数（老大说「记错了」的，按 降权.json，跟 recall 一样 1 / 0.35 / 0.15）。
  每被加固一次：S ← S ×（1 + 增益 ×（1 − R）+ 底数）。
    想起（recall）：2026-11-05 起**只有她真用上的才算**——那段话在她接下来的回话里用到了（见「想起要算数」），或者是她自己搜出来的；
      自动递过去、她没用的记成 offered，只留着看，不加固（以前递一次算一次，越递越牢、越牢越递，滚雪球）。
      增益 2、底数 0.02：快忘了的时候用上，加固得最多（间隔效应）；刚想起又想起，几乎不加；同一段一天最多算一次。
    睡眠回放（replay）：增益 1、底数 0.35——当天的事夜里回放一遍，不管新旧都实打实加固一截；一晚最多一次。这是主要的加固途径。
  被说「记错了」之前的那几次想起不算加固（想起来的是错的）。
  身份/ 不衰减（强度恒为 1），也不参与合并、淡化。

二、睡眠回放（深睡 phase='deep'）
  ① 挑当天的：瞬间、聊天记录、日子（碎碎念 / 日记 / 札记）、记过的事。「当天」= 上一次整理之后（最多 36 小时；第一次是 24 小时）。
  ② 按 情绪强度 0.45 + 重要度 0.35 + 新鲜程度 0.20（+ 当天她用上过 0.10）排序，挑前面的加固（聊天原话最多占三分之一）。
     2026-11-05：名额从「15%、最多 15 条」放到「30%、最多 40 条」；另外温习几段快淡了的要紧旧事（重要或情绪强、保持率 < 0.6，最多 6 段）。
  ③ 合并候选：当天的每一块，在整个脑子里找 bge-small 向量余弦 ≥ 0.90 的（两块都是聊天原话的不算，原话是存档），连成组。
  ④ 淡化候选：整个脑子里强度 < 0.20、30 天没被加固过、重要度不高、不是压着的事的；老大说记错过的单独列。

三、做梦（快速眼动 phase='rem'）
  从当天情绪最强的一段出发，再从当天和以前的记忆里挑 1～3 段：语义上隔得远（余弦 < 0.55，跟已经挑上的每一段都远）、
  情绪上有关联（同一种情绪，或者同是好的 / 同是不好的）。每段抽几个元素（人、地方、作品、反复出现的话题词），
  记下出处（id、指纹、标签）。同一晚、同一个脑子拼出来的梦是确定的（随机数按 脑子 + 日期 定种子），重跑一样。

没有任何东西调模型（向量都是索引里现成的）；只读索引、recall-log、降权表、压着.json。

给以后的脑电波状态机（src/brainwave.js）留的接口：run_phase(ctx, 'deep' | 'rem')，可以分两次调（先深睡、后做梦），
报告按 sleepId 合并。HTTP：POST /sleep-replay {brain, dryRun:true, phases:["deep","rem"], sleepId?, save?}。

用法（命令行，调试用）：
  python sleep.py replay [--brain whale] [--no-save]
  python sleep.py strength [--brain whale]
  python sleep.py dreams [--brain whale]
  python sleep.py compare [--brain whale] "问句1" "问句2" …     # 强度接进打分以后，前几条会怎么变
  python sleep.py migrate-th --dry [--brain whale]              # 瞬间换指纹写法（记#4）：只数不写；真跑是记忆服务起来时自己做
"""
import bisect
import json
import random
import re
import threading
import time
from collections import Counter, defaultdict
from datetime import datetime, timedelta
from pathlib import Path

import graph as brain_graph
import index as memindex
import recall

VERSION = 1
TH_VERSION = 2                 # 记忆强度里的指纹写法：2 = 瞬间不算开头的时间（2026-11-06 记#4，见 migrate_moment_th）

# ───────────────────────────── 参数（改了跑 scripts/test-sleep-replay.py）─────────────────────────────
EMO_GAIN = 1.0                 # 情绪强度 1 的记忆，起点稳定度翻倍
S_MAX_DAYS = 3650.0            # 稳定度上限（十年）
# 2026-11-05（七之九）：想起只算她真用上的，底数 0.15 → 0.02；睡眠回放底数 0.05 → 0.35，成为主要的加固途径
GAIN = {"recall": 2.0, "replay": 1.0}      # 快忘了的时候用上，比回放涨得多
FLOOR = {"recall": 0.02, "replay": 0.35}   # 刚加固过又加固（R≈1）：用上只给一点点；夜里回放照样加固一截（巩固不看间隔）
REINFORCE_GAP_S = {"recall": 24 * 3600, "replay": 12 * 3600}   # 同一段：用上一天最多算一次，回放一晚最多一次
MASS_GAP_S = 30 * 60           # 老参数（10-30：30 分钟内同一种加固算一次），只留着给控制台显示；现在按 REINFORCE_GAP_S
UNKNOWN_AGE_DAYS = 30.0        # 没有日期的块，当它是 30 天前的（索引里目前没有这种）

# 分层的半衰期（天）：Google「Sleep」的快慢谱——当下 → 经历 → 模式 → 信念，越往后写得越少、忘得越慢
LAYER_HALF_LIFE = {"当下": 14, "经历": 90, "模式": 240, "信念": 365, "身份": None}
LAYER_OF_KIND = {"聊天记录": "当下", "最近": "当下", "瞬间": "经历", "日子": "经历", "记过的事": "经历",
                 "笔记": "模式", "长期": "信念", "人": "信念", "身份": "身份", "梦": "当下"}

WINDOW_DEFAULT_H = 24          # 第一次整理：往前看 24 小时
WINDOW_MAX_H = 36              # 两次整理隔得再久，也只往前看 36 小时
REPLAY_KINDS = {"瞬间", "聊天记录", "日子", "记过的事"}
REPLAY_W = {"emo": 0.45, "imp": 0.35, "fresh": 0.20, "recalled": 0.10}
REINFORCE_MIN, REINFORCE_MAX, REINFORCE_SHARE = 3, 40, 0.30
REINFORCE_MIN_SCORE = 0.40
CHAT_SHARE = 1 / 3             # 加固的名额里聊天原话最多占这么多
# 温习：每晚再挑几段快淡了的要紧旧事回放一遍（不是当天的）
REVIEW_KINDS = {"瞬间", "日子", "记过的事", "长期", "人"}   # 聊天原话是存档，不温习
REVIEW_MAX = 6
REVIEW_BELOW = 0.60            # 保持率低于这个才温习
REVIEW_MIN_IMP, REVIEW_MIN_EMO = 0.60, 0.50   # 重要度或情绪强度到这个数才算「要紧」

# 想起要算数（2026-11-05）：递过去之后她说的话里，有没有用到这段记忆里的原话
USE_WINDOW_S = 10 * 60         # 递过去之后 10 分钟内她发出去的话
USE_SETTLE_S = 12 * 60         # 递过去满 12 分钟才判（等她回完话），没满的下次再吸收
USE_CTX_S = 10 * 60            # 同一会话里别人刚说的、她自己刚才说过的，不算用上记忆（那是在接话）
USE_GRAM = 4                   # 按 4 个字一截比
USE_RARE = 4.0                 # 这一截的 2-gram 平均 IDF 至少这么多（× 语料规模系数）：「你说得对」「怎么知道」这类不算
USE_COVER = 6                  # 她的回话里被这些截盖住的字至少这么多（一句 6 字以上的原话，或两处 4 字的）
SELF_SEARCH_TOP = 3            # 她自己搜（memory_recall）的，前几条算想起
SELF_READ_MAX = 20             # 她自己翻一个本子，最多算这么多块（记#5）
USAGE_VERSION = 1              # 记忆强度.json 里老的 recall 事件按这个版本重判一遍（之前的都是「递过去就算」）

MERGE_COS = 0.90               # bge-small：随便两段的余弦中位数约 0.5，0.9 以上基本是同一件事换个说法
MERGE_MAX_GROUPS = 20
MERGE_MAX_MEMBERS = 6

FADE_BELOW = 0.20
FADE_QUIET_DAYS = 30
FADE_IMP_MAX = 0.75            # 重要度到这个数的（长期事实、答应过的）不进淡化候选
FADE_LIST = 30

DREAM_FAR_COS = 0.55           # 梦里拼在一起的几段，彼此余弦都要低于这个（隔得远）
DREAM_MIN_EMO = 0.35
DREAM_POOL_MAX = 4000          # 以前的记忆里最多看这么多块（等距抽样，确定性）
DREAM_N = (2, 4)
DREAM_KINDS = {"瞬间", "聊天记录", "日子", "记过的事", "长期", "人"}   # 经历过的事；笔记（学到的、工具用法）不进梦

# 不参与回放、合并、淡化的：身份（不衰减）、最近/ 的便签交接（天天在改）、笔记/工具集（用法说明，不是回忆）
def _protected(row):
    src = str(row.get("source") or "")
    return row["kind"] == "身份" or src.startswith("最近/") or src.startswith("笔记/工具集")


_lock = threading.Lock()


# ───────────────────────────── 小工具 ─────────────────────────────

def _read_json(p, default):
    try:
        return json.loads(Path(p).read_text(encoding="utf-8-sig"))
    except Exception:  # noqa: BLE001
        return default


def strength_file(brain):
    return brain.index_dir / "记忆强度.json"


def report_dir(brain):
    return brain.index_dir / "睡眠整理"


def dream_dir(brain):
    return brain.index_dir / "梦"


def bj_dt(ts, brain):
    """本机秒 → 北京时间 datetime（减掉时钟偏差）。"""
    return datetime.fromtimestamp(float(ts) - memindex.clock_skew_ms(brain) / 1000.0, tz=memindex.BJ)


def night_of(ts, brain):
    """这一觉算哪一晚：北京时间往前推 6 小时的日期（凌晨两点睡的算前一天晚上）。"""
    return (bj_dt(ts, brain) - timedelta(hours=6)).date().isoformat()


def _is_day_granular(date_ts):
    """聊天记录 / 日记的日期来自文件名或「## 2026-10-30」，是本机零点：只精确到天。瞬间、记过的事是精确到毫秒的。"""
    if not date_ts:
        return False
    d = datetime.fromtimestamp(float(date_ts))
    return d.hour == 0 and d.minute == 0 and d.second == 0


def _local_day(date_ts):
    return datetime.fromtimestamp(float(date_ts)).date()


def _brief(row, n=80):
    meta = row.get("meta") or {}
    return recall.clip(recall.mask_digits(meta.get("brief") or row["text"]), n)


def emotion_of(row):
    """一块记忆的情绪：(情绪 id 或 None, 强度 0~1)。瞬间看心情读数（变化幅度、写下的感受、起伏大），其余看字里的情绪词。
    聊天原话一大段，要两个以上情绪词才算（跟大脑页一样）。"""
    meta = row.get("meta") or {}
    mood = meta.get("mood") if isinstance(meta.get("mood"), dict) else None
    top = (mood or {}).get("top")
    emo, st = brain_graph.detect_emotion(f"{row['text']} {meta.get('brief', '')}", top, min_hits=2 if row["kind"] == "聊天记录" else 1)
    e = st * 0.75
    if mood:
        swing = max(abs(float(mood.get("d") or 0)) / 3.0, abs(float(mood.get("dd") or 0)) / 4.0)
        e = max(e, min(1.0, swing) * 0.9)
    if meta.get("felt"):
        e = max(e, 0.55)
    if meta.get("heavy"):
        e = max(e, 0.9)
    return emo, round(min(1.0, e), 3)


def importance_of(row):
    return float(row["weight"]) if row.get("weight") is not None else memindex.importance_for(row["kind"], row["text"])


# ───────────────────────────── 一、记忆强度 ─────────────────────────────

def layer_of(kind, rel=""):
    """这一块在快慢谱的哪一层。日子/ 里的日记、碎碎念是流水，算当下；不认识的种类算经历。"""
    if kind == "日子" and any(m in str(rel or "") for m in memindex.FAST_FADE_MARKERS):
        return "当下"
    return LAYER_OF_KIND.get(kind, "经历")


def half_life_of(kind, rel=""):
    return LAYER_HALF_LIFE[layer_of(kind, rel)]


def stability0(row, emo=None):
    """起点稳定度（天）。身份 = None（不衰减）。"""
    half = half_life_of(row["kind"], row.get("source") or "")
    if not half:
        return None
    if emo is None:
        emo = emotion_of(row)[1]
    return float(half) * (0.6 + 0.8 * importance_of(row)) * (1.0 + EMO_GAIN * float(emo))


def strength_at(row, events, now, demoted=None, emo=None):
    """按加固历史算此刻的强度。events：[(本机毫秒, 'recall'|'replay'|'offered', …)]；demoted：(次数, 最近一次的本机毫秒) 或 None。
    'offered' = 自动递过去她没用上，只数次数、不加固。返回 {strength, retention, stability, s0, lastAt, recalls, replays, offered, demoted}。"""
    s0 = stability0(row, emo)
    n_dem, dem_at = demoted or (0, 0)
    n_off = sum(1 for e in events or [] if len(e) > 1 and e[1] == "offered")
    if s0 is None:
        return {"strength": 1.0, "retention": 1.0, "stability": None, "s0": None, "lastAt": 0, "recalls": 0, "replays": 0, "offered": n_off, "demoted": 0}
    born = float(row["date_ts"]) if row.get("date_ts") else now - UNKNOWN_AGE_DAYS * 86400
    born = min(born, now)
    s, t_last = s0, born
    last_of = {}
    n_rec = n_rep = 0
    for ev in sorted(events or [], key=lambda e: e[0]):
        t = max(born, float(ev[0]) / 1000.0)
        typ = ev[1]
        if typ not in GAIN or t > now:
            continue
        if typ == "recall" and n_dem and ev[0] <= dem_at:
            continue                      # 想起来的是错的：不算加固
        if typ in last_of and t - last_of[typ] < REINFORCE_GAP_S[typ]:
            continue
        last_of[typ] = t
        r = 0.5 ** (max(0.0, t - t_last) / 86400.0 / s)
        s = min(S_MAX_DAYS, s * (1.0 + GAIN[typ] * (1.0 - r) + FLOOR[typ]))
        t_last = t
        if typ == "recall":
            n_rec += 1
        else:
            n_rep += 1
    ret = 0.5 ** (max(0.0, now - t_last) / 86400.0 / s)
    return {"strength": round(ret * recall.demote_factor(n_dem), 4), "retention": round(ret, 4), "stability": round(s, 2),
            "s0": round(s0, 2), "lastAt": int(t_last * 1000), "recalls": n_rec, "replays": n_rep, "offered": n_off, "demoted": int(n_dem)}


def load_strength_store(brain):
    j = _read_json(strength_file(brain), {})
    if not isinstance(j, dict) or not isinstance(j.get("items"), dict):
        j = {"version": VERSION, "brain": brain.id, "lastLogAt": 0, "items": {}, "thVersion": TH_VERSION}
    j.setdefault("lastLogAt", 0)
    return j


def migrate_moment_th(brain, dry=False):
    """2026-11-06 全身打通检查 记#4：瞬间的指纹不再算开头的时间（recall.stable_text），记忆强度和降权里的老指纹搬到新的上。
    老 → 新的对照从记忆库的行来（store.moment_th_map）：同一个瞬间因为时钟偏差换过几回字的，历史并到一条。
    只跑一次（thVersion 记着）；真跑前留底 记忆强度.json.bak-th-1106。记忆服务起来时自动跑；dry 只数不写。"""
    brain = brain if isinstance(brain, memindex.Brain) else memindex.get_brain(brain)
    if not strength_file(brain).exists():
        return {"ok": True, "brain": brain.id, "skipped": "没有记忆强度文件"}
    store = load_strength_store(brain)
    if int(store.get("thVersion") or 0) >= TH_VERSION:
        return {"ok": True, "brain": brain.id, "skipped": "已经迁过"}
    import store as brain_store
    if not brain_store.default_db_path().exists():
        return {"ok": False, "brain": brain.id, "error": "记忆库不在，先不迁"}
    rd = brain_store.Store(readonly=True)
    try:
        moved = rd.moment_th_map(brain.id)
    finally:
        rd.close()
    items = store["items"]
    before = len(items)
    n_moved = n_merged = 0
    for old in [t for t in items if moved.get(t) and moved[t] != t]:
        it = items.pop(old)
        new = moved[old]
        n_moved += 1
        tgt = items.get(new)
        if tgt is None:
            it.pop("gone", None)
            items[new] = it
            continue
        n_merged += 1
        seen = {json.dumps(e) for e in tgt.get("events") or []}
        tgt["events"] = sorted((tgt.get("events") or []) + [e for e in it.get("events") or [] if json.dumps(e) not in seen], key=lambda e: e[0])
        tgt.pop("gone", None)
    out = {"ok": True, "brain": brain.id, "dry": dry, "mapped": len(moved), "itemsBefore": before, "moved": n_moved, "merged": n_merged, "itemsAfter": len(items)}
    dem = _read_json(brain.demote, None)
    dem_items = (dem.get("items") or []) if isinstance(dem, dict) else []
    dem_changed = [it for it in dem_items if isinstance(it, dict) and moved.get(it.get("th"))]
    out["demoteMoved"] = len(dem_changed)
    if dry:
        return out
    store["thVersion"] = TH_VERSION
    bak = strength_file(brain).with_name(strength_file(brain).name + ".bak-th-1106")
    if not bak.exists():
        bak.write_bytes(strength_file(brain).read_bytes())
    recall._write_json_atomic(strength_file(brain), store)  # noqa: SLF001
    if dem_changed:
        dbak = Path(brain.demote).with_name(Path(brain.demote).name + ".bak-th-1106")
        if not dbak.exists():
            dbak.write_bytes(Path(brain.demote).read_bytes())
        for it in dem_changed:
            it["th"] = moved[it["th"]]
        recall._write_json_atomic(brain.demote, dem)  # noqa: SLF001
    return out


def load_demoted(brain):
    """{指纹: (次数, 最近一次的本机毫秒)}。"""
    j = _read_json(brain.demote, {})
    out = {}
    for it in (j.get("items") or []) if isinstance(j, dict) else []:
        if isinstance(it, dict) and it.get("th"):
            out[str(it["th"])] = (int(it.get("n") or 1), int(it.get("at") or 0))
    return out


# ───────────────────────────── 想起要算数：她真用上了才算（2026-11-05，七之九）─────────────────────────────
# recall-log 里的是「递过去的」：桥接 / 姐姐叫醒她时自动附上的几段。递过去不等于她用上了。
# 判法（不调模型）：递过去之后 10 分钟内她发出去的话（记忆库 events 里的 msg_out），有没有用到这段记忆里的原话——
#   按 4 个字一截比，这一截要在记忆里、不在同一会话里别人刚说的话和她自己刚才说的话里（那是在接话），还得够少见
#   （2-gram 平均 IDF ≥ USE_RARE × 语料规模系数，「你说得对」这种家常话不算）；她的回话里被这些截盖住的字 ≥ 6 个才算用上。
#   表情包名、链接、@ 某人先去掉。拿 11-04 的真实数据调过：抽样看判成用上的基本都真用到了；改写了意思、没用原话的认不出来（宁可漏，不滚雪球）。
# 她自己搜的（memory_recall → /search 带 self:true，写 .索引/search-log.jsonl）：前 SELF_SEARCH_TOP 条直接算想起。

_USE_DROP_RE = re.compile(r"\[[^\[\]]{0,80}\]|https?://\S+|@\S+")
_USE_SEG_RE = re.compile(r"[一-鿿A-Za-z0-9]+")
_CJK1_RE = re.compile(r"[一-鿿]")
_used_cache = {}               # (brain.id, 指纹, 毫秒) → 用上没有；判过的不再判（强度视图每分钟重算一次）
_msg_cache = {}                # brain.id → (lo_ms, hi_ms, ats, rows)


def _use_text(t):
    t = _USE_DROP_RE.sub(" ", str(t or ""))
    return "\u0001".join(_USE_SEG_RE.findall(recall.mask_digits(t).lower()))


def search_log_file(brain):
    return brain.index_dir / "search-log.jsonl"


def log_self_search(brain, query, hits, now=None):
    """她自己搜（memory_recall）了：前 SELF_SEARCH_TOP 条记进 .索引/search-log.jsonl，下次吸收时算想起。hits 要有 text（或 th）。"""
    picks = []
    for h in (hits or [])[:SELF_SEARCH_TOP]:
        th = h.get("th") or (recall.text_hash(h["text"]) if h.get("text") else None)
        if th:
            picks.append({"th": th, "label": h.get("label") or "", "score": round(float(h.get("score") or 0), 3)})
    return _append_self_log(brain, query, picks, now=now)


def _source_of_path(brain, path):
    """工具给的路径 → 索引里的出处（长期/日常）。脑子里的相对路径、带「脑子/」、绝对路径都认；聊天记录认文件名。认不出返回 ''。"""
    s = str(path or "").strip().replace("\\", "/")
    if not s:
        return ""
    low = s.lower()
    if low.endswith(".jsonl") or low.endswith(".json"):
        return ""                                # 瞬间整个文件、状态文件：说不清她看的是哪一段
    if low.endswith(".md"):
        s = s[:-3]
    if re.match(r"^[A-Za-z]:/|^/", s):
        for base, prefix in [(brain.dir, "")] + [(d, kind + "/") for d, kind in brain.extra if d]:
            b = str(base).replace("\\", "/").rstrip("/") + "/"
            if s.lower().startswith(b.lower()):
                rel = s[len(b):]
                return prefix + (rel.rsplit("/", 1)[-1] if prefix else rel)
        return ""
    return s[len("脑子/"):] if s.startswith("脑子/") else s


def log_self_read(brain, items, how="read", query="", now=None):
    """2026-11-06 全身打通检查 记#5：她自己翻的也算想起——memory_read、memory_search、qq_recall、姐姐 Read 脑子里的文件。
    items：[{path, text?} | {epId} | {th}]。path + text：那个本子里含这段字的块；只有 path：整个本子她都看了，算里面的块（最多 SELF_READ_MAX 块）。
    身份、便签、工具集不算（本来就不衰减或不是回忆）。记进 .索引/search-log.jsonl，下次吸收时算 [毫秒,'recall','self']。返回记了几块。"""
    if not brain.db.exists():
        return 0
    corpus = recall.load_corpus(brain.db)
    picks, seen = [], set()

    def add(i):
        r = corpus.rows[i]
        th = corpus.ths[i]
        if th not in seen and not _protected(r):
            seen.add(th)
            picks.append({"th": th, "label": r.get("label") or "", "how": how})

    for it in items if isinstance(items, list) else []:
        if not isinstance(it, dict):
            continue
        if it.get("th"):
            if str(it["th"]) in corpus.th_set:
                add(corpus.ths.index(str(it["th"])))
        elif it.get("epId") is not None:
            i = corpus.by_ep.get(str(it["epId"]))
            if i is not None:
                add(i)
        elif it.get("path"):
            src = _source_of_path(brain, it["path"])
            if not src:
                continue
            idxs = [i for i, r in enumerate(corpus.rows) if r["source"] == src]
            frag = re.sub(r"\s+", "", str(it.get("text") or ""))[:80]
            if frag:
                idxs = [i for i in idxs if frag in re.sub(r"\s+", "", corpus.rows[i]["text"])]
            for i in idxs[:SELF_READ_MAX]:
                add(i)
    return _append_self_log(brain, query, picks[:(SELF_SEARCH_TOP if how == "search" else SELF_READ_MAX)], now=now)


def _append_self_log(brain, query, picks, now=None):
    if not picks:
        return 0
    p = search_log_file(brain)
    p.parent.mkdir(parents=True, exist_ok=True)
    with open(p, "a", encoding="utf-8") as f:
        f.write(json.dumps({"at": int((now if now is not None else time.time()) * 1000), "q": recall.mask_digits(str(query or ""))[:60], "picks": picks},
                           ensure_ascii=False) + "\n")
    try:
        if p.stat().st_size > 256 * 1024:
            keep = p.read_text(encoding="utf-8").splitlines()[-recall.LOG_KEEP:]
            tmp = p.with_name(p.name + ".tmp")
            tmp.write_text("\n".join(keep) + "\n", encoding="utf-8")
            tmp.replace(p)
    except OSError:
        pass
    return len(picks)


def _read_jsonl(p, n):
    try:
        lines = Path(p).read_text(encoding="utf-8").splitlines()[-n:]
    except OSError:
        return []
    out = []
    for ln in lines:
        try:
            out.append(json.loads(ln))
        except ValueError:
            continue
    return out


class UsageJudge:
    """「递过去的这段，她接下来的话里用上了没有」。消息从记忆库（state/memory-store/store.db）只读取；库不在就一律算没用上。"""

    def __init__(self, brain, corpus):
        self.brain, self.corpus = brain, corpus
        self.need = USE_RARE * corpus.scale
        self.reachable = None

    def prepare(self, lo_ms, hi_ms):
        """把 [lo, hi] 这段时间的消息读进来（前后各留出窗口）。"""
        lo, hi = int(lo_ms - USE_CTX_S * 1000), int(hi_ms + USE_WINDOW_S * 1000)
        c = _msg_cache.get(self.brain.id)
        if c and c[0] <= lo and hi <= c[1]:
            self.reachable = True
            return
        rows = None
        try:
            import store as brain_store
            if brain_store.default_db_path().exists():
                rd = brain_store.Store(readonly=True)
                try:
                    rows = rd.conn.execute("SELECT at, kind, chat, text FROM events WHERE owner=? AND kind IN ('msg_out','msg_in') AND at BETWEEN ? AND ? "
                                           "ORDER BY at", (self.brain.id, lo, hi)).fetchall()
                finally:
                    rd.close()
        except Exception:  # noqa: BLE001
            rows = None
        self.reachable = rows is not None
        if rows is not None:
            _msg_cache[self.brain.id] = (lo, hi, [r[0] for r in rows], rows)

    def _rarity(self, w):
        return sum(self.corpus.idf(w[k:k + 2]) for k in range(len(w) - 1)) / (len(w) - 1)

    def used(self, i, at_ms):
        th = self.corpus.ths[i]
        key = (self.brain.id, th, int(at_ms))
        if key in _used_cache:
            return _used_cache[key]
        if self.reachable is None:
            self.prepare(at_ms, at_ms)
        c = _msg_cache.get(self.brain.id)
        if not self.reachable or not c or not (c[0] <= at_ms - USE_CTX_S * 1000 and at_ms + USE_WINDOW_S * 1000 <= c[1]):
            return False                    # 没有消息可对：算没用上（不缓存，库回来了还能再判）
        _lo, _hi, ats, rows = c
        a = bisect.bisect_left(ats, at_ms - USE_CTX_S * 1000)
        b = bisect.bisect_right(ats, at_ms + USE_WINDOW_S * 1000)
        outs = [r for r in rows[a:b] if r[1] == "msg_out" and r[0] >= at_ms]
        res = False
        if outs:
            chats = {r[2] for r in outs}
            ctx = "\u0002".join(_use_text(r[3]) for r in rows[a:b] if r[2] in chats and (r[1] == "msg_in" or r[0] < at_ms))
            mem = _use_text(self.corpus.rows[i]["text"])
            cover = 0
            for r in outs:
                t = _use_text(r[3])
                cov = set()
                for k in range(len(t) - USE_GRAM + 1):
                    w = t[k:k + USE_GRAM]
                    if "\u0001" in w or len(_CJK1_RE.findall(w)) < 3 or w not in mem or w in ctx:
                        continue
                    if self._rarity(w) < self.need:
                        continue
                    cov.update(range(k, k + USE_GRAM))
                cover += len(cov)
                if cover >= USE_COVER:
                    res = True
                    break
        _used_cache[key] = res
        return res


def _th_of_pick(p, corpus):
    th = p.get("th")
    if not th and p.get("epId") is not None:
        idx = corpus.by_ep.get(str(p.get("epId")))
        th = corpus.ths[idx] if idx is not None else None
    # 2026-11-06 记#4：换指纹写法之前记的行，瞬间的 th 是老的；瞬间的块号是稳的（出处 + 瞬间编号），按块号认回来。
    # 只认瞬间：别的块号是按位置算的，隔了几天可能已经是别的字了
    elif str(p.get("label") or "").startswith("瞬间") and th not in corpus.th_set:
        idx = corpus.id_of.get(str(p.get("id") or ""))
        th = corpus.ths[idx] if idx is not None else th
    return th


def _migrate_usage(store, corpus, judge):
    """记忆强度.json 里 11-05 之前的 recall 事件都是「递过去就算」的：按现在的判法重判一遍，没用上的改记成 offered（时间、指纹都留着，以后还能再判）。"""
    if int(store.get("usage") or 0) >= USAGE_VERSION:
        return 0
    idx_of = {th: i for i, th in enumerate(corpus.ths)}
    # 盘上的 记忆强度.json 要到下一次睡眠整理才写回，这之前强度视图每分钟都会重读、重判一遍；判过的走缓存，只有没判过的才去读消息
    old = [(th, int(e[0])) for th, it in store["items"].items() if th in idx_of for e in it.get("events") or []
           if len(e) == 2 and e[1] == "recall" and (judge.brain.id, th, int(e[0])) not in _used_cache]
    if old:
        judge.prepare(min(a for _t, a in old), max(a for _t, a in old))
    n = 0
    for th, it in store["items"].items():
        evs = it.get("events") or []
        if not any(len(e) == 2 and e[1] == "recall" for e in evs):
            continue
        i = idx_of.get(th)
        out = []
        for e in evs:
            if len(e) == 2 and e[1] == "recall":
                out.append([e[0], "recall", "used"] if i is not None and judge.used(i, e[0]) else [e[0], "offered"])
                n += 1
            else:
                out.append(e)
        it["events"] = out
    store["usage"] = USAGE_VERSION
    return n


def warm_usage(brain):
    """把老的想起重判一遍、结果放进缓存（服务后台预热用；只读，不写盘）。索引还没有就什么都不做。"""
    if not brain.db.exists():
        return False
    corpus = recall.load_corpus(brain.db)
    absorb_recall_log(brain, load_strength_store(brain), corpus)
    return True


def absorb_recall_log(brain, store, corpus, now=None):
    """把 recall-log 里上次之后、已经满 USE_SETTLE_S 的「递过去」吸收进来：她用上了记 [毫秒,'recall','used']（加固），没用上记 [毫秒,'offered']（不加固）；
    search-log 里她自己搜的记 [毫秒,'recall','self']。老的没判过的 recall 事件顺手重判一遍。只改内存里的 store，写不写盘调用方定。返回吸收了几条。"""
    now = now if now is not None else time.time()
    settle = int((now - USE_SETTLE_S) * 1000)
    judge = UsageJudge(brain, corpus)
    _migrate_usage(store, corpus, judge)
    since = int(store.get("lastLogAt") or 0)
    todo = [e for e in recall._recent_log(brain, recall.LOG_KEEP) if since < int(e.get("at") or 0) <= settle]  # noqa: SLF001
    if todo:
        judge.prepare(min(int(e["at"]) for e in todo), max(int(e["at"]) for e in todo))
    idx_of = None
    n = 0
    latest = since
    for e in todo:
        at = int(e.get("at") or 0)
        latest = max(latest, at)
        for p in e.get("picks") or []:
            th = _th_of_pick(p, corpus)
            if not th:
                continue
            if idx_of is None:
                idx_of = {t: i for i, t in enumerate(corpus.ths)}
            i = idx_of.get(th)
            ev = [at, "recall", "used"] if i is not None and judge.used(i, at) else [at, "offered"]
            it = store["items"].setdefault(th, {"events": []})
            it.setdefault("events", []).append(ev)
            if p.get("label"):
                it["label"] = p["label"]
            n += 1
    store["lastLogAt"] = latest
    s_since = int(store.get("lastSearchAt") or 0)
    s_latest = s_since
    for e in _read_jsonl(search_log_file(brain), recall.LOG_KEEP):
        at = int(e.get("at") or 0)
        if at <= s_since or at > int(now * 1000):
            continue
        s_latest = max(s_latest, at)
        for p in e.get("picks") or []:
            if p.get("th"):
                it = store["items"].setdefault(p["th"], {"events": []})
                it.setdefault("events", []).append([at, "recall", "self"])
                if p.get("label"):
                    it["label"] = p["label"]
                n += 1
    store["lastSearchAt"] = s_latest
    return n


class StrengthView:
    """一个 brain 此刻的强度：索引里每一块 + 加固历史 + 降权表。"""

    def __init__(self, brain, corpus, store, now):
        self.brain, self.corpus, self.store, self.now = brain, corpus, store, now
        self.demoted = load_demoted(brain)
        self.emo = [emotion_of(r) for r in corpus.rows]
        self._cache = {}

    def of(self, i):
        if i not in self._cache:
            th = self.corpus.ths[i]
            it = self.store["items"].get(th) or {}
            self._cache[i] = strength_at(self.corpus.rows[i], it.get("events") or [], self.now, self.demoted.get(th), self.emo[i][1])
        return self._cache[i]

    def invalidate(self, i):
        self._cache.pop(i, None)


def _bins(values):
    edges = [0.0, 0.2, 0.4, 0.6, 0.8, 1.0001]
    out = []
    for lo, hi in zip(edges, edges[1:]):
        out.append({"from": lo, "to": min(1.0, round(hi, 1)), "n": sum(1 for v in values if lo <= v < hi)})
    return out


def _item_brief(row, st, extra=None):
    d = {"id": row["id"], "label": row["label"], "kind": row["kind"], "brief": _brief(row, 60), "private": bool(row.get("private")),
         "strength": st["strength"], "stability": st["stability"], "recalls": st["recalls"], "replays": st["replays"]}
    if st.get("offered"):
        d["offered"] = st["offered"]
    if st.get("demoted"):
        d["demoted"] = st["demoted"]
    if extra:
        d.update(extra)
    return d


def strength_summary(view, top=10):
    rows = view.corpus.rows
    vals, by_kind = [], defaultdict(list)
    for i, r in enumerate(rows):
        s = view.of(i)["strength"]
        if r["kind"] != "身份":
            vals.append(s)
        by_kind[r["kind"]].append(s)
    # 加固过的 = 真算数的想起或回放过（只是被递过去、没用上的不算）
    touched = [i for i in range(len(rows)) if view.of(i)["recalls"] or view.of(i)["replays"]]
    if top > 0:
        order = sorted((i for i, r in enumerate(rows) if r["kind"] != "身份"), key=lambda i: view.of(i)["strength"])
        most = sorted(touched, key=lambda i: -(view.of(i)["recalls"] + view.of(i)["replays"]))[:top]
    else:
        order, most = [], []
    return {
        "total": len(rows),
        "avg": round(sum(vals) / len(vals), 4) if vals else 0.0,
        "bins": _bins(vals),
        "byKind": {k: {"n": len(v), "avg": round(sum(v) / len(v), 4)} for k, v in sorted(by_kind.items())},
        "reinforced": len(touched),
        "demoted": sum(1 for i in range(len(rows)) if view.of(i)["demoted"]),
        "strongest": [_item_brief(rows[i], view.of(i)) for i in reversed(order[-top:])] if top > 0 else [],
        "weakest": [_item_brief(rows[i], view.of(i)) for i in order[:top]],
        "mostReinforced": [_item_brief(rows[i], view.of(i)) for i in most],
        "usage": usage_counts(view.store),
        "byLayer": {k: {"n": len(v), "avg": round(sum(v) / len(v), 4), "halfLife": LAYER_HALF_LIFE[k]}
                    for k, v in sorted(_by_layer(view).items(), key=lambda kv: list(LAYER_HALF_LIFE).index(kv[0]))},
    }


def usage_counts(store):
    """加固历史里各种事件的次数：她用上的 / 自己搜的 / 递过去没用上的 / 睡眠回放。"""
    c = Counter()
    for it in (store.get("items") or {}).values():
        if it.get("gone"):
            continue
        for e in it.get("events") or []:
            if len(e) < 2:
                continue
            if e[1] == "recall":
                c["self" if len(e) > 2 and e[2] == "self" else "used"] += 1
            elif e[1] in ("offered", "replay"):
                c[e[1]] += 1
    return {"used": c["used"], "self": c["self"], "offered": c["offered"], "replay": c["replay"]}


def _by_layer(view):
    out = defaultdict(list)
    for i, r in enumerate(view.corpus.rows):
        out[layer_of(r["kind"], r.get("source") or "")].append(view.of(i)["strength"])
    return out


def _params():
    return {"emoGain": EMO_GAIN, "gain": GAIN, "floor": FLOOR, "gapHours": {k: v / 3600 for k, v in REINFORCE_GAP_S.items()}, "sMaxDays": S_MAX_DAYS,
            "demoteFactor": list(recall.DEMOTE_FACTOR), "halfLifeByLayer": LAYER_HALF_LIFE, "layerOfKind": LAYER_OF_KIND,
            "fastFade": {"markers": list(memindex.FAST_FADE_MARKERS), "layer": "当下"},
            "usage": {"windowMin": USE_WINDOW_S // 60, "settleMin": USE_SETTLE_S // 60, "gram": USE_GRAM, "rare": USE_RARE, "cover": USE_COVER,
                      "selfSearchTop": SELF_SEARCH_TOP, "version": USAGE_VERSION},
            "review": {"max": REVIEW_MAX, "below": REVIEW_BELOW, "minImp": REVIEW_MIN_IMP, "minEmo": REVIEW_MIN_EMO},
            "reinforce": {"min": REINFORCE_MIN, "max": REINFORCE_MAX, "share": REINFORCE_SHARE, "minScore": REINFORCE_MIN_SCORE}}


def strength_overview(brain, now=None, top=10, ids=None):
    """GET /strength：只读。recall-log 里还没吸收的想起只在内存里算进去，不写盘。"""
    brain = brain if isinstance(brain, memindex.Brain) else memindex.get_brain(brain)
    now = now if now is not None else time.time()
    if not brain.db.exists():
        return {"ok": False, "error": "这个脑子还没有索引", "brain": brain.id}
    corpus = recall.load_corpus(brain.db)
    store = load_strength_store(brain)
    pending = absorb_recall_log(brain, store, corpus, now=now)
    view = StrengthView(brain, corpus, store, now)
    out = {"ok": True, "brain": brain.id, "at": int(now * 1000), "updatedAt": int(_read_json(strength_file(brain), {}).get("updatedAt") or 0),
           "pendingRecalls": pending, "params": _params(), "wiredIntoRecall": bool(recall.USE_STRENGTH),
           "lastReplay": _last_report_meta(brain), **strength_summary(view, top=top)}
    if ids:
        want = set(ids)
        out["items"] = {r["id"]: view.of(i)["strength"] for i, r in enumerate(corpus.rows) if r["id"] in want}
    return out


def save_strength_store(brain, store, view):
    store["version"] = VERSION
    store["brain"] = brain.id
    store["updatedAt"] = int(view.now * 1000)
    store["params"] = _params()
    # 给控制台和人看的：每条带上此刻的强度（真正的依据是 events，强度随时现算）
    idx_of = {th: i for i, th in enumerate(view.corpus.ths)}
    for th, it in store["items"].items():
        i = idx_of.get(th)
        if i is None:
            it["gone"] = True              # 这段文字被她改了或删了；历史留着，指纹对不上就不再起作用
            continue
        it.pop("gone", None)
        st = view.of(i)
        r = view.corpus.rows[i]
        it.update(id=r["id"], label=r["label"], kind=r["kind"], strength=st["strength"], stability=st["stability"])
    if len(store["items"]) > 5000:      # 只留最近加固过的 5000 条
        keep = sorted(store["items"].items(), key=lambda kv: -max([e[0] for e in kv[1].get("events") or [[0]]]))[:5000]
        store["items"] = dict(keep)
    store["summary"] = {k: v for k, v in strength_summary(view, top=5).items() if k in ("total", "avg", "bins", "byKind", "byLayer", "usage", "reinforced", "demoted")}
    recall._write_json_atomic(strength_file(brain), store)  # noqa: SLF001


# ───────────────────────────── 二、睡眠回放（深睡）─────────────────────────────

def _last_report_meta(brain, exclude=None):
    """最近一次整理（按报告里的时间，不按文件名：午睡之类自己起的 sleepId 排不了序）。只看最近改过的 60 份。"""
    best = None
    for f in _recent_files(report_dir(brain), 60):
        if exclude and f.stem == exclude:
            continue
        j = _read_json(f, None)
        if isinstance(j, dict) and j.get("at") and (best is None or j["at"] > best["at"]):
            best = {"sleepId": j.get("sleepId") or f.stem, "at": j["at"], "file": f.name, "window": j.get("window")}
    return best


def _recent_files(d, n):
    if not d.exists():
        return []
    files = []
    for f in d.glob("*.json"):
        try:
            files.append((f.stat().st_mtime, f))
        except OSError:
            continue
    return [f for _m, f in sorted(files, key=lambda x: x[0], reverse=True)[:n]]


def replay_window(brain, now, sleep_id):
    """「当天」从哪儿算起：同一个 sleepId 重跑就沿用它原来的窗口；否则从上一次整理的时候算，最多 36 小时，第一次 24 小时。"""
    same = _read_json(report_dir(brain) / f"{sleep_id}.json", None)
    if isinstance(same, dict) and isinstance(same.get("window"), dict) and same["window"].get("since"):
        since = float(same["window"]["since"]) / 1000.0
    else:
        prev = _last_report_meta(brain, exclude=sleep_id)
        since = now - WINDOW_DEFAULT_H * 3600
        if prev and prev.get("at"):
            since = max(float(prev["at"]) / 1000.0, now - WINDOW_MAX_H * 3600)
    since = min(since, now - 3600)       # 至少看一小时
    return since, now


def day_candidates(ctx):
    """当天的瞬间 / 聊天 / 日子 / 记过的事，按情绪、重要度、新鲜程度打好分（从高到低）。"""
    corpus, view, since, until = ctx["corpus"], ctx["view"], ctx["since"], ctx["until"]
    since_day = bj_dt(since, ctx["brain"]).date()
    today = bj_dt(until, ctx["brain"]).date()
    # 当天她用上过的（真算数的想起，不是只递过去的）
    recalled = {th for th, it in ctx["store"]["items"].items()
                if any(len(e) > 1 and e[1] == "recall" and since * 1000 <= float(e[0]) <= until * 1000 for e in it.get("events") or [])}
    out = []
    span = max(1.0, until - since)
    for i, r in enumerate(corpus.rows):
        if r["kind"] not in REPLAY_KINDS or _protected(r) or not r["date_ts"]:
            continue
        ts = float(r["date_ts"])
        if _is_day_granular(ts):
            d = _local_day(ts)
            if not (since_day <= d <= today):
                continue
            fresh = 1.0 if d == today else 0.6
        else:
            if not (since <= ts <= until):
                continue
            fresh = 0.5 + 0.5 * (ts - since) / span
        emo_id, emo = view.emo[i]
        imp = importance_of(r)
        if r.get("private"):
            imp = min(1.0, imp + 0.1)     # 私聊里的事更贴身
        was_recalled = corpus.ths[i] in recalled
        score = REPLAY_W["emo"] * emo + REPLAY_W["imp"] * imp + REPLAY_W["fresh"] * fresh + (REPLAY_W["recalled"] if was_recalled else 0.0)
        out.append({"i": i, "score": round(score, 4), "emo": emo, "emotion": emo_id, "imp": round(imp, 3), "fresh": round(fresh, 3),
                    "recalledToday": was_recalled})
    out.sort(key=lambda c: (-c["score"], -float(corpus.rows[c["i"]]["date_ts"] or 0)))
    return out


def pick_reinforce(cands, corpus):
    k = max(REINFORCE_MIN, min(REINFORCE_MAX, round(len(cands) * REINFORCE_SHARE)))
    chat_cap = max(1, int(k * CHAT_SHARE))
    picked, n_chat, seen = [], 0, []
    for c in cands:
        if len(picked) >= k:
            break
        if c["score"] < REINFORCE_MIN_SCORE:
            break
        r = corpus.rows[c["i"]]
        if r["kind"] == "聊天记录":
            if n_chat >= chat_cap:
                continue
        g = corpus.gsets[c["i"]]
        if any(recall.overlap(g, o) >= recall.DEDUP_SIMILARITY for o in seen):
            continue                       # 几乎一样的两段只加固一段（另一段进合并候选）
        picked.append(c)
        seen.append(g)
        if r["kind"] == "聊天记录":
            n_chat += 1
    return picked


class _UF:
    def __init__(self):
        self.p = {}

    def find(self, x):
        self.p.setdefault(x, x)
        while self.p[x] != x:
            self.p[x] = self.p[self.p[x]]
            x = self.p[x]
        return x

    def union(self, a, b):
        ra, rb = self.find(a), self.find(b)
        if ra != rb:
            self.p[max(ra, rb)] = min(ra, rb)


def merge_candidates(ctx, cands):
    """当天的每一块在整个脑子里找几乎一样的（余弦 ≥ 0.90），连成组。两块都是聊天原话的不算；身份 / 最近 / 工具集不碰。"""
    import numpy as np
    corpus, view = ctx["corpus"], ctx["view"]
    rows = corpus.rows
    if not cands or corpus.mat.shape[0] < 2:
        return []
    ok = np.array([not _protected(r) for r in rows], dtype=bool)
    src_idx = [c["i"] for c in cands]
    uf, pair_cos = _UF(), {}
    for s in range(0, len(src_idx), 256):
        block = src_idx[s:s + 256]
        sims = corpus.mat[block] @ corpus.mat.T
        for bi, i in enumerate(block):
            row_s = sims[bi]
            row_s[i] = 0.0
            hits = np.nonzero((row_s >= MERGE_COS) & ok)[0]
            for j in hits:
                j = int(j)
                if rows[i]["kind"] == "聊天记录" and rows[j]["kind"] == "聊天记录":
                    continue
                uf.union(i, j)
                pair_cos[(min(i, j), max(i, j))] = float(row_s[j])
    groups = defaultdict(set)
    for (a, b) in pair_cos:
        groups[uf.find(a)].update((a, b))
    out = []
    for members in groups.values():
        mem = sorted(members)
        if len(mem) < 2:
            continue
        # 留哪一段：不是聊天原话的 > 重要度高的 > 强度高的 > 字多的
        keep = max(mem, key=lambda i: (rows[i]["kind"] != "聊天记录", importance_of(rows[i]), view.of(i)["strength"], len(rows[i]["text"])))
        # 连通分量会一环扣一环地串远（A 像 B、B 像 C，A 和 C 未必像）：只留跟「留下的那段」本身也够像的
        to_keep = corpus.mat[mem] @ corpus.mat[keep]
        mem = [i for i, c in zip(mem, to_keep) if i == keep or float(c) >= MERGE_COS - 0.03]
        if len(mem) < 2:
            continue
        cos_in = [float(corpus.mat[i] @ corpus.mat[keep]) for i in mem if i != keep]
        top = sorted(mem, key=lambda i: (i != keep, -view.of(i)["strength"]))[:MERGE_MAX_MEMBERS]
        kinds = {rows[i]["kind"] for i in mem}
        if "聊天记录" in kinds and len(kinds) > 1:
            note = "聊天原话和记下来的说的是同一件事：原话可以只当存档，留记下来的那条"
        elif max(cos_in) >= 0.97:
            note = "几乎一模一样，可以只留一条"
        else:
            note = "说的差不多是同一件事，可以并成一条"
        out.append({"keep": rows[keep]["id"], "maxCos": round(max(cos_in), 3), "minCos": round(min(cos_in), 3), "size": len(mem), "note": note,
                    "members": [_item_brief(rows[i], view.of(i), {"keep": i == keep}) for i in top]})
    out.sort(key=lambda g: (-g["maxCos"], -g["size"]))
    return out[:MERGE_MAX_GROUPS]


def fade_candidates(ctx):
    """整个脑子里该淡掉的：强度 < 0.20、30 天没被加固过、重要度不高、不是压着的事。老大说记错过的单独列。只列不改。"""
    corpus, view, now = ctx["corpus"], ctx["view"], ctx["until"]
    rows = corpus.rows
    pressed = ctx["pressed"]
    weak, wrong = [], []
    quiet_ms = (now - FADE_QUIET_DAYS * 86400) * 1000
    for i, r in enumerate(rows):
        if _protected(r):
            continue
        st = view.of(i)
        if st["demoted"]:
            wrong.append(i)
            continue
        if st["strength"] >= FADE_BELOW or importance_of(r) >= FADE_IMP_MAX:
            continue
        if (r.get("meta") or {}).get("epId") in pressed:
            continue
        if (st["recalls"] or st["replays"]) and st["lastAt"] >= quiet_ms:
            continue
        weak.append(i)
    weak.sort(key=lambda i: view.of(i)["strength"])
    by_kind = Counter(rows[i]["kind"] for i in weak)
    return {
        "total": len(weak), "byKind": dict(by_kind), "threshold": FADE_BELOW,
        "items": [_item_brief(rows[i], view.of(i), {"ageDays": int(max(0, now - float(rows[i]["date_ts"] or now)) // 86400)}) for i in weak[:FADE_LIST]],
        "demoted": [_item_brief(rows[i], view.of(i), {"note": "老大说记错过，等她把本子改对；改了文字就自动解除"}) for i in wrong[:FADE_LIST]],
        "note": "强度低只是不再优先想起；要不要真的挪进 归档/，老大定",
    }


# ───────────────────────────── 梗本复习（2026-10-30 老大：新学的梗当晚复习一遍）─────────────────────────────
# 梗本在各自脑子的 长期/梗本.json（src/meme-book.js 管，Node 写）。这里只读它：这一觉的窗口里新学的梗，各记一次「复习」，
# 写进 .索引/梗本复习.json（影子原则：只写 .索引/，不碰梗本本身）；梗本那边读这份文件，把复习算进强度。

def meme_book_file(brain):
    return brain.dir / "长期" / "梗本.json"


def meme_replay_file(brain):
    return brain.index_dir / "梗本复习.json"


def meme_review(ctx):
    """这一觉的窗口（since, until]里新学的梗 → 复习一遍。只算，不写；返回 {learned, reviewed:[{id, trigger}], events:{id:[ms,'replay',sleepId]}}。"""
    brain = ctx["brain"]
    j = _read_json(meme_book_file(brain), {})
    since_ms, until_ms = int(ctx["since"] * 1000), int(ctx["until"] * 1000)
    reviewed, events = [], {}
    for it in (j.get("items") or []) if isinstance(j, dict) else []:
        if not isinstance(it, dict) or not it.get("id"):
            continue
        at = int(it.get("learnedAt") or 0)
        if since_ms <= at <= until_ms:
            reviewed.append({"id": str(it["id"]), "trigger": str(it.get("trigger") or "")[:40]})
            events[str(it["id"])] = [until_ms, "replay", ctx["sleepId"]]
    return {"learned": len(reviewed), "reviewed": reviewed, "events": events}


def save_meme_replay(brain, review, sleep_id):
    """把这一觉的复习记进 .索引/梗本复习.json：同一个 sleepId 重跑会替换自己上次的那条；已经不在梗本里的条目顺手清掉。"""
    if not review or not review.get("events"):
        return False
    f = meme_replay_file(brain)
    cur = _read_json(f, {})
    items = cur.get("items") if isinstance(cur, dict) and isinstance(cur.get("items"), dict) else {}
    book = _read_json(meme_book_file(brain), {})
    alive = {str(it.get("id")) for it in ((book.get("items") if isinstance(book, dict) else None) or []) if isinstance(it, dict)}
    out = {}
    for mid, evs in items.items():
        if mid in alive and mid not in review["events"]:
            out[mid] = [e for e in evs if isinstance(e, list)][-20:]
    for mid, ev in review["events"].items():
        kept = [e for e in (items.get(mid) or []) if isinstance(e, list) and not (len(e) > 2 and e[2] == sleep_id)]
        out[mid] = (kept + [ev])[-20:]
    recall._write_json_atomic(f, {"version": 1, "brain": brain.id, "items": out})  # noqa: SLF001
    return True


def review_candidates(ctx, skip):
    """温习：不是当天的、快淡了（保持率 < REVIEW_BELOW）、要紧（重要度或情绪强）的旧事，按 要紧程度 排；几乎一样的只取一段。
    老大说记错过的、压着的事不温习（压着的事有它自己浮上来的路）。"""
    corpus, view = ctx["corpus"], ctx["view"]
    pressed = ctx["pressed"]
    since_ts = ctx["since"]
    out = []
    for i, r in enumerate(corpus.rows):
        if i in skip or r["kind"] not in REVIEW_KINDS or _protected(r) or layer_of(r["kind"], r.get("source") or "") == "当下":
            continue                      # 日记、碎碎念是流水，跟聊天原话一样不温习
        if r.get("date_ts") and float(r["date_ts"]) >= since_ts:
            continue
        if (r.get("meta") or {}).get("epId") in pressed:
            continue
        st = view.of(i)
        if st["demoted"] or st["retention"] >= REVIEW_BELOW:
            continue
        imp, emo = importance_of(r), view.emo[i][1]
        if imp < REVIEW_MIN_IMP and emo < REVIEW_MIN_EMO:
            continue
        out.append({"i": i, "score": round(0.5 * imp + 0.5 * emo, 4), "emo": emo, "emotion": view.emo[i][0], "imp": round(imp, 3), "ret": st["retention"]})
    out.sort(key=lambda c: (-c["score"], c["ret"]))
    picked, seen = [], []
    for c in out:
        if len(picked) >= REVIEW_MAX:
            break
        g = corpus.gsets[c["i"]]
        if any(recall.overlap(g, o) >= recall.DEDUP_SIMILARITY for o in seen):
            continue
        picked.append(c)
        seen.append(g)
    return picked


def _replay_one(ctx, i, t_ms):
    """给第 i 块记一次这一晚的回放（同一个 sleepId 重跑替换自己）。返回 (之前, 之后)。"""
    corpus, view = ctx["corpus"], ctx["view"]
    before = view.of(i)
    it = ctx["store"]["items"].setdefault(corpus.ths[i], {"events": []})
    evs = [e for e in it.get("events") or [] if not (e[1] == "replay" and len(e) > 2 and e[2] == ctx["sleepId"])]
    evs.append([t_ms, "replay", ctx["sleepId"]])
    it["events"] = evs
    view.invalidate(i)
    return before, view.of(i)


def deep_phase(ctx):
    corpus, view = ctx["corpus"], ctx["view"]
    cands = day_candidates(ctx)
    ctx["cands"] = cands
    picked = pick_reinforce(cands, corpus)
    reinforced = []
    t_ms = int(ctx["until"] * 1000)
    for c in picked:
        i = c["i"]
        before, after = _replay_one(ctx, i, t_ms)
        reinforced.append(_item_brief(corpus.rows[i], after, {
            "score": c["score"], "emotion": c["emotion"], "emo": c["emo"], "imp": c["imp"], "fresh": c["fresh"], "recalledToday": c["recalledToday"],
            "before": before["strength"], "after": after["strength"], "stabilityBefore": before["stability"], "stabilityAfter": after["stability"]}))
    reviewed = []
    for c in review_candidates(ctx, {c["i"] for c in cands}):
        before, after = _replay_one(ctx, c["i"], t_ms)
        reviewed.append(_item_brief(corpus.rows[c["i"]], after, {
            "score": c["score"], "emotion": c["emotion"], "emo": c["emo"], "imp": c["imp"],
            "before": before["strength"], "after": after["strength"], "stabilityBefore": before["stability"], "stabilityAfter": after["stability"]}))
    merges = merge_candidates(ctx, cands)
    fades = fade_candidates(ctx)
    memes = meme_review(ctx)
    ctx["memeReplay"] = memes
    return {
        "phase": "deep", "label": "深睡：回放、加固、找合并和淡化",
        "candidates": len(cands), "candidatesByKind": dict(Counter(corpus.rows[c["i"]]["kind"] for c in cands)),
        "reinforced": reinforced, "reviewed": reviewed, "merge": merges, "fade": fades,
        "memes": {"learned": memes["learned"], "reviewed": memes["reviewed"]},
    }


# ───────────────────────────── 三、做梦（快速眼动）─────────────────────────────


def _sample_text(corpus):
    """找话题词用的语料样本（等距抽样，确定性），连成一大段用 str.count 数。"""
    key = id(corpus)
    hit = getattr(_sample_text, "_c", None)
    if hit and hit[0] == key:
        return hit[1], hit[2]
    n = corpus.n
    step = max(1, n // 3000)
    texts = [corpus.rows[i]["text"] for i in range(0, n, step)]
    blob = "\u0001".join(texts)
    _sample_text._c = (key, blob, len(texts))
    return blob, len(texts)


def dream_elements(row, corpus, max_topics=2):
    """一段记忆里的几个元素：人（老大）、地方、作品（《》）、反复出现过的话题词（2～4 字，在整个脑子里出现过几次、但不到处都有）。"""
    text = recall.mask_digits(row["text"])
    out = []
    seen = set()

    def add(word, kind):
        if word and word not in seen:
            seen.add(word)
            out.append({"word": word, "kind": kind})

    if any(a in text for a in brain_graph.OWNER_ALIASES):
        add("老大", "人")
    for name in ("小鲸鱼", "姐姐", "妈妈"):
        if name in text and row.get("person") != name:
            add(name, "人")
    for p in brain_graph.PLACES:
        if p in text:
            add(p, "地方")
    for m in brain_graph.WORK_RE.finditer(text):
        add(f"《{m.group(1)}》", "作品")
    blob, n_docs = _sample_text(corpus)
    hi = max(3, int(n_docs * 0.04))
    scored = []
    for seg in brain_graph.CJK_RE.findall(re.sub(r"^\s*-?\s*\d{1,2}:\d{2}\s+\S+?[：:]", " ", text, flags=re.M)):
        for size in (4, 3, 2):
            for k in range(len(seg) - size + 1):
                w = seg[k:k + size]
                if w in seen or w in brain_graph.STOP_WORDS or w[0] in brain_graph.EDGE_STOP or w[-1] in brain_graph.EDGE_STOP:
                    continue
                if not brain_graph._topic_shape_ok(w):  # noqa: SLF001
                    continue
                if any(len(corpus.postings.get(w[x:x + 2], ())) < 2 for x in range(len(w) - 1)):
                    continue
                scored.append(w)
    picked = []
    for n_tried, w in enumerate(dict.fromkeys(scored)):
        if len(picked) >= max_topics * 6 or n_tried >= 400:     # 一段最多数 400 个词（每个要在样本里数一遍）
            break
        df = blob.count(w)
        if not (2 <= df <= hi):
            continue
        # 句子碎片：往左 / 往右多带一个字，几乎每次都还是同一个说法（「天第一百」总是「明天第一百」），说明它只是长说法中间切出来的
        k = text.find(w)
        lft = text[k - 1] if k > 0 and brain_graph.CJK_RE.fullmatch(text[k - 1]) else ""
        rgt = text[k + len(w)] if k + len(w) < len(text) and brain_graph.CJK_RE.fullmatch(text[k + len(w)]) else ""
        if (lft and blob.count(lft + w) >= 0.8 * df) or (rgt and blob.count(w + rgt) >= 0.8 * df):
            continue
        picked.append((w, df))
    picked.sort(key=lambda x: (-len(x[0]), x[1]))
    n_top = 0
    for w, _df in picked:
        if n_top >= max_topics:
            break
        if any(w in o["word"] or o["word"] in w for o in out):
            continue
        add(w, "话题")
        n_top += 1
    return out[:6]


def _emo_rel(a, b):
    """两种情绪有没有关联：同一种 1.0；同是好的 / 同是不好的 0.6；否则 0。"""
    if not a or not b:
        return 0.0
    if a == b:
        return 1.0
    va, vb = brain_graph.EMOTION_VALENCE.get(a, 0), brain_graph.EMOTION_VALENCE.get(b, 0)
    return 0.6 if va * vb > 0 else 0.0


def rem_phase(ctx):
    """拼一个梦：当天情绪最强的一段做种子，再从当天和以前的记忆里挑语义远、情绪近的 1～3 段。"""
    corpus, view = ctx["corpus"], ctx["view"]
    rows = corpus.rows
    rng = random.Random(f"{ctx['brain'].id}:{ctx['sleepId']}")
    cands = ctx.get("cands")
    if cands is None:
        cands = day_candidates(ctx)
        ctx["cands"] = cands
    today_set = {c["i"] for c in cands}
    seeds = [c for c in cands if c["emotion"] and c["emo"] >= DREAM_MIN_EMO]
    if not seeds:
        return {"phase": "rem", "label": "快速眼动：做梦", "dream": None, "note": "当天没有情绪够强的记忆，这一觉没做梦"}
    seeds.sort(key=lambda c: (-c["emo"], -c["score"]))
    seed = seeds[0]["i"]
    # 候选池：当天的 + 以前的（有情绪的、不受保护的；以前的太多就等距抽样）
    pool_old = [i for i, r in enumerate(rows) if i not in today_set and r["kind"] in DREAM_KINDS and not _protected(r)
                and view.emo[i][0] and view.emo[i][1] >= DREAM_MIN_EMO]
    if len(pool_old) > DREAM_POOL_MAX:
        step = len(pool_old) / DREAM_POOL_MAX
        pool_old = [pool_old[int(k * step)] for k in range(DREAM_POOL_MAX)]
    pool = [c["i"] for c in seeds if c["i"] != seed] + pool_old
    n_want = rng.randint(DREAM_N[0], DREAM_N[1])
    chosen = [seed]
    while len(chosen) < n_want and pool:
        mat_c = corpus.mat[chosen]
        sims = corpus.mat[pool] @ mat_c.T                # pool × chosen
        far = sims.max(axis=1)
        weights = []
        for k, i in enumerate(pool):
            if far[k] >= DREAM_FAR_COS or any(rows[i]["source"] == rows[c]["source"] for c in chosen):
                weights.append(0.0)
                continue
            rel = max(_emo_rel(view.emo[i][0], view.emo[c][0]) for c in chosen)
            if rel <= 0:
                weights.append(0.0)
                continue
            old_bonus = 1.3 if (i not in today_set and all(c in today_set for c in chosen)) else 1.0   # 至少拉一段以前的进来
            weights.append(rel * view.emo[i][1] * (1.0 - float(far[k])) * old_bonus)
        tot = float(sum(weights))
        if tot <= 0:
            break
        x = rng.random() * tot
        acc = 0.0
        pick = None
        for k, wgt in enumerate(weights):
            acc += wgt
            if wgt > 0 and acc >= x:
                pick = pool[k]
                break
        if pick is None:
            break
        chosen.append(pick)
        pool = [i for i in pool if i != pick]
    if len(chosen) < 2:
        return {"phase": "rem", "label": "快速眼动：做梦", "dream": None, "note": "找不到语义够远、情绪又挨得上的另一段，这一觉没做梦"}
    frags, all_el, emos = [], [], Counter()
    for i in chosen:
        r = rows[i]
        emo_id, emo = view.emo[i]
        els = dream_elements(r, corpus)
        when = recall.ago_text(max(0.0, (ctx["until"] - float(r["date_ts"])) / 86400.0)) if r["date_ts"] else ""
        frags.append({"id": r["id"], "th": corpus.ths[i], "label": r["label"], "kind": r["kind"], "source": r["source"],
                      "today": i in today_set, "when": when, "private": bool(r.get("private")),
                      "emotion": emo_id, "emotionLabel": next((e["label"] for e in brain_graph.EMOTIONS if e["id"] == emo_id), ""),
                      "emotionStrength": emo, "brief": _brief(r, 80), "elements": [e["word"] for e in els]})
        for e in els:
            all_el.append({**e, "from": r["id"]})
        if emo_id:
            emos[emo_id] += 1
    links = []
    for a in range(len(chosen)):
        for b in range(a + 1, len(chosen)):
            ia, ib = chosen[a], chosen[b]
            links.append({"a": rows[ia]["id"], "b": rows[ib]["id"], "cos": round(float(corpus.mat[ia] @ corpus.mat[ib]), 3),
                          "emotion": round(_emo_rel(view.emo[ia][0], view.emo[ib][0]), 2)})
    val = [brain_graph.EMOTION_VALENCE.get(f["emotion"], 0) for f in frags if f["emotion"]]
    tone = sum(val) / len(val) if val else 0.0
    dream = {
        "version": VERSION, "brain": ctx["brain"].id, "sleepId": ctx["sleepId"], "at": int(ctx["until"] * 1000),
        "atText": bj_dt(ctx["until"], ctx["brain"]).strftime("%m/%d %H:%M"), "phase": "rem",
        "seed": rows[seed]["id"], "fragments": frags, "elements": all_el,
        "emotions": [{"id": k, "label": next((e["label"] for e in brain_graph.EMOTIONS if e["id"] == k), k), "n": n} for k, n in emos.most_common()],
        "tone": round(tone, 2), "toneText": "偏暖" if tone > 0.3 else ("偏沉" if tone < -0.3 else "说不清"),
        "links": links, "shown": False,
        "note": "梦的素材：从这几段记忆拼出来的元素和情绪，没写成散文；还没给她看",
    }
    return {"phase": "rem", "label": "快速眼动：做梦", "dream": dream}


# ───────────────────────────── 一次「睡了一觉」─────────────────────────────

PHASES = ("deep", "rem")


def make_context(brain, now=None, sleep_id=None):
    brain = brain if isinstance(brain, memindex.Brain) else memindex.get_brain(brain)
    now = now if now is not None else time.time()
    sleep_id = re.sub(r"[^\w\-一-鿿]", "_", str(sleep_id or night_of(now, brain)))[:40]
    corpus = recall.load_corpus(brain.db)
    store = load_strength_store(brain)
    absorbed = absorb_recall_log(brain, store, corpus, now=now)
    since, until = replay_window(brain, now, sleep_id)
    view = StrengthView(brain, corpus, store, until)
    pj = _read_json(brain.pressed, {})
    pressed = {str(x.get("id")) for x in (pj.get("items") or []) if isinstance(x, dict)} if isinstance(pj, dict) else set()
    return {"brain": brain, "now": now, "sleepId": sleep_id, "corpus": corpus, "store": store, "view": view, "since": since, "until": until,
            "absorbed": absorbed, "pressed": pressed}


def run_phase(ctx, phase):
    """给脑电波状态机的接口：一次跑一个阶段。"""
    if phase == "deep":
        return deep_phase(ctx)
    if phase == "rem":
        return rem_phase(ctx)
    raise ValueError(f"不认识的阶段：{phase}（有：{'、'.join(PHASES)}）")


def sleep_replay(brain, now=None, phases=PHASES, sleep_id=None, save=True):
    """跑一次整理，返回报告。save=True 时写 .索引/ 下的影子文件（记忆强度、睡眠整理报告、梦）；任何时候都不碰记忆文件。"""
    brain = brain if isinstance(brain, memindex.Brain) else memindex.get_brain(brain)
    if not brain.db.exists():
        return {"ok": False, "error": "这个脑子还没有索引", "brain": brain.id}
    phases = [p for p in (phases or PHASES) if p in PHASES] or list(PHASES)
    with _lock:
        t0 = time.time()
        ctx = make_context(brain, now=now, sleep_id=sleep_id)
        before = strength_summary(ctx["view"], top=0)
        results = [run_phase(ctx, p) for p in phases]
        after = strength_summary(ctx["view"], top=0)
        rep_path = report_dir(brain) / f"{ctx['sleepId']}.json"
        old = _read_json(rep_path, {}) if save else {}
        merged_phases = {p.get("phase"): p for p in (old.get("phases") or []) if isinstance(p, dict)}
        dream = None
        for r in results:
            if r["phase"] == "rem":
                dream = r.pop("dream", None)
                r["dreamFile"] = f"梦/{ctx['sleepId']}.json" if dream else None
                r["fragments"] = [{"id": f["id"], "label": f["label"], "emotion": f["emotionLabel"], "today": f["today"]} for f in (dream or {}).get("fragments", [])]
            merged_phases[r["phase"]] = r
        deep = merged_phases.get("deep") or {}
        rem = merged_phases.get("rem") or {}
        report = {
            "version": VERSION, "brain": brain.id, "name": brain.name, "sleepId": ctx["sleepId"],
            "at": int(ctx["until"] * 1000), "atText": bj_dt(ctx["until"], brain).strftime("%Y-%m-%d %H:%M"),
            "dryRun": True, "applied": False,
            "window": {"since": int(ctx["since"] * 1000), "until": int(ctx["until"] * 1000),
                       "sinceText": bj_dt(ctx["since"], brain).strftime("%m/%d %H:%M"), "untilText": bj_dt(ctx["until"], brain).strftime("%m/%d %H:%M")},
            "recallLogAbsorbed": ctx["absorbed"],
            "counts": {
                "candidates": deep.get("candidates", 0), "reinforced": len(deep.get("reinforced") or []), "reviewed": len(deep.get("reviewed") or []),
                "mergeGroups": len(deep.get("merge") or []), "fade": (deep.get("fade") or {}).get("total", 0),
                "demoted": len((deep.get("fade") or {}).get("demoted") or []),
                "dreamFragments": len(rem.get("fragments") or []),
            },
            "strengthBefore": {k: before[k] for k in ("avg", "bins", "reinforced")},
            "strengthAfter": {k: after[k] for k in ("avg", "bins", "reinforced")},
            "phases": [merged_phases[p] for p in PHASES if p in merged_phases],
            "note": "影子整理：只列不改。加固只记在 .索引/记忆强度.json；合并、淡化只是候选，真的合并 / 归档老大定",
            "tookMs": int((time.time() - t0) * 1000),
            "saved": bool(save),
        }
        if save:
            save_strength_store(brain, ctx["store"], ctx["view"])
            save_meme_replay(brain, ctx.get("memeReplay"), ctx["sleepId"])
            recall._write_json_atomic(rep_path, report)  # noqa: SLF001
            if dream:
                recall._write_json_atomic(dream_dir(brain) / f"{ctx['sleepId']}.json", dream)  # noqa: SLF001
        report["dream"] = dream
        return {"ok": True, **report}


def recent_dreams(brain, n=5):
    """GET /dreams：最近的几个梦（新的在前）。只读。"""
    brain = brain if isinstance(brain, memindex.Brain) else memindex.get_brain(brain)
    out = []
    for f in _recent_files(dream_dir(brain), 60):
        j = _read_json(f, None)
        if isinstance(j, dict):
            out.append({**j, "file": f.name})
    out.sort(key=lambda j: -float(j.get("at") or 0))
    return {"ok": True, "brain": brain.id, "dreams": out[:max(1, n)]}


# ───────────────────────────── 强度接进打分以后会怎么变（只给老大看，不改 recall.py）─────────────────────────────

def compare_scoring(brain, queries, model, now=None, k=5):
    """同样的问句，现在的打分（新鲜度 W_REC × fresh）vs 换成强度（W_REC × 保持率）的前 k 条。
    降权在原分数里已经乘过了，所以这里用保持率（不含降权），免得乘两次。"""
    brain = brain if isinstance(brain, memindex.Brain) else memindex.get_brain(brain)
    now = now if now is not None else time.time()
    corpus = recall.load_corpus(brain.db)
    store = load_strength_store(brain)
    absorb_recall_log(brain, store, corpus)
    view = StrengthView(brain, corpus, store, now)
    out = []
    for q in queries:
        sims = recall._query_sims(corpus, model, [q])  # noqa: SLF001
        hits = recall.rank(corpus, brain, [(1.0, q)], sims, now=now, demote=recall.load_demote(brain))
        cur = recall.dedup(corpus, hits, k)
        alt = []
        for h in hits[:300]:
            ret = view.of(h["i"])["retention"]
            alt.append({**h, "score": h["score"] - recall.W_REC * h["fresh"] + recall.W_REC * ret, "ret": ret})
        alt.sort(key=lambda h: -h["score"])
        new = recall.dedup(corpus, alt, k)
        out.append({"q": q,
                    "now": [{"label": h["label"], "score": round(h["score"], 3), "fresh": round(h["fresh"], 3)} for h in cur],
                    "withStrength": [{"label": h["label"], "score": round(h["score"], 3), "retention": round(h["ret"], 3)} for h in new]})
    return out


def _cli():
    import sys
    argv = sys.argv[1:]
    cmd = argv[0] if argv else "strength"
    rest = argv[1:]
    brain = None
    if "--brain" in rest:
        i = rest.index("--brain")
        brain = rest[i + 1] if i + 1 < len(rest) else None
        rest = rest[:i] + rest[i + 2:]
    if cmd == "replay":
        r = sleep_replay(brain, save="--no-save" not in rest)
        print(json.dumps(r, ensure_ascii=False, indent=1)[:20000])
    elif cmd == "migrate-th":          # 2026-11-06 记#4：--dry 只数；真跑由记忆服务起来时自己做
        for b in ([brain] if brain else list(memindex.config().brains)):
            print(json.dumps(migrate_moment_th(b, dry="--dry" in rest), ensure_ascii=False))
    elif cmd == "strength":
        print(json.dumps(strength_overview(brain), ensure_ascii=False, indent=1))
    elif cmd == "dreams":
        print(json.dumps(recent_dreams(brain), ensure_ascii=False, indent=1))
    elif cmd == "compare":
        from fastembed import TextEmbedding
        print(json.dumps(compare_scoring(brain, rest, TextEmbedding(memindex.MODEL)), ensure_ascii=False, indent=1))
    else:
        print(__doc__)


if __name__ == "__main__":
    try:
        import sys as _s
        _s.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:  # noqa: BLE001
        pass
    _cli()
