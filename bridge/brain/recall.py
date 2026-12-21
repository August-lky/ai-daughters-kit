"""
按话题想起：打分、想起、降权、睡前整理建议、压在心里的事。service.py 只管 HTTP，规则都在这里。

2026-10-29 大脑方案下半（老大：记忆统一，不拆；私聊只标注不过滤）。参照「鱼的记忆」里 astrbot_plugin_memory_brain 的
engine.py，机制照着重写，不调模型：
  打分 = 关键词 0.46 + 语义 0.18 + 重要度 0.14 + 新鲜度 0.11 + 同源邻居 0.11（engine 里的「图谱」这一路，我们没有实体图，
        改成「同一本子里已经有话题接近的段落」），再乘降权表，最后本地去重（两段话 2-gram 重合 ≥0.82 只留一段）。
  关键词那一路：engine 用全文检索的名次，我们用「带 IDF 的 2-gram 覆盖率」（专有名词、外号、歌名靠它），
        覆盖到 50% 就算满分；语义那一路：bge-small 的余弦值里「不相干」也有 0.3～0.45，所以把 0.35～0.80 拉成 0～1。

想起（/recall）：用「这句 + 前两句」去搜。私聊带 2 条；群里带 1 条，门槛更高（关键词 / 语义都要更贴）。
  不收：身份/（每次都带着）、最近/ 的便签和交接（唤醒里已经有）、本会话当天的聊天记录和 30 分钟内的瞬间（就在眼前）、
  跟这句话一字不差的（自己回声）。别的会话当天的聊天记录照样能想起（2026-10-30，见 _excluded_for_recall）。小说本来就不进索引（见 index.py 的 is_novel_path）。
  结果带出处；来自私聊的标「（私聊里的）」——只标注，不过滤，说不说她自己掂量。
  每次想起的写进 .索引/recall-log.jsonl，老大说「记错了」时 /demote 从里面取最近一次，写进 .索引/降权.json。

没有任何东西调模型；也不写她的本子（只写 .索引/ 下面的日志和降权表）。
"""
import hashlib
import json
import math
import os
import random
import re
import time
from collections import Counter, defaultdict
from pathlib import Path

import index as memindex

# ───────────────────────────── 参数（按评估集调；改了跑 scripts/test-brain-recall.py）─────────────────────────────
W_SEM = 0.18
W_KW = 0.46
W_IMP = 0.14
W_REC = 0.11
W_GRAPH = 0.11
# 2026-10-30 老大批：打分里的「新鲜度」换成睡眠回放算的「保持率」（brain/sleep.py：被想起会加固、按遗忘曲线淡）。
# 记忆都还新的时候两者几乎一样；关掉就设环境变量 BRAIN_STRENGTH_IN_RECALL=0。
USE_STRENGTH = os.environ.get("BRAIN_STRENGTH_IN_RECALL", "1") != "0"
W_MOOD_SHADOW = 0.05       # 2026-11-10 心情相合的想起（影子）：假如接上，这一项最多加减多少分
STRENGTH_TTL_S = 60
KW_FULL = 0.50            # 关键词覆盖到这个比例就算满分
IDF_ENOUGH = 14.0         # 命中的词的 IDF 权重加起来到这个数才算证据够（约三个不常见的词；按 1200 块的语料算，小语料按 ln(块数) 等比缩）
TOPIC_MIN = 16.0          # 「这句 + 前两句」所有词的 IDF 权重加起来不到这个数（好的 / 哈哈 / 晚安 / 嗯嗯 这类），没有话题可想，直接什么都不想起
IDF_REF_CHUNKS = 1200
SEM_FLOOR, SEM_CEIL = 0.35, 0.80
DEDUP_SIMILARITY = 0.82
DEMOTE_FACTOR = (1.0, 0.35, 0.15)   # 被降权 0 / 1 / ≥2 次后分数乘多少
PART_WEIGHTS = (1.0, 0.6, 0.4)      # 这句 / 前一句 / 前两句 在关键词那一路的权重

RULES = {
    # 门槛是拿真索引里十几句试问法手调的（2026-10-29）；recall-log 攒几天后用真实情况再调，调之前后各跑一遍 test-brain-recall.py
    "private": {"k": 2, "min_score": 0.30, "kw_gate": 0.20, "cos_gate": 0.55},   # 10-29 按真实分数调：相关旧记忆一般 0.28~0.4
    "group": {"k": 1, "min_score": 0.40, "kw_gate": 0.30, "cos_gate": 0.65},
}
PRESSED_PROB = 0.35        # 话题相近时，压着的事浮上来的概率
PRESSED_COOLDOWN_H = 6     # 同一件压着的事，浮上来过之后多久内不再浮
PRESSED_GATE = {"kw": 0.12, "cos": 0.50}  # 2026-10-30：要比私聊平常的门槛（kw 0.20 / cos 0.55）松——压着的事就是靠它浮上来；原来比平常还严，等于没用
RECENT_MOMENT_MIN = 30     # 这么近的瞬间就在眼前，不再「想起」
# recall-log 留多少行。2026-11-06 全身打通检查 记#13：原来 400 行（文件过 512KB 才裁），一天两三百行，睡一觉才吸收进强度，
# 两晚没睡就判不到最早那些。放到约 7 天的量
LOG_KEEP = 2000
LOG_MAX_BYTES = 2 * 1024 * 1024
# 心翻旧事（recall 的 purpose="heart"，2026-11-06 记#17，见 _heart_recall）。门槛跟私聊一样，条数最多 3
HEART_RULE = {"k": 3, "min_score": 0.30, "kw_gate": 0.20, "cos_gate": 0.55}
HEART_SCOPES = ("own", "all")
# 2026-11-11 记小事带时间（借 memory-brain 的思路，不抄代码）：话里点了「昨天上午」「11月8号晚上」这种时段，
# 那段时间里的事加分；私聊里时段对得上、有准确几点的（瞬间、梦、记过的事、本子里带几点的条目）话题不沾边也能想起来
W_WHEN = 0.12
# 北京时间几点算哪一段（想起来时说「昨天傍晚 17:42」）
PERIOD_OF_HOUR = ((5, "凌晨"), (8, "早上"), (12, "上午"), (13, "中午"), (17, "下午"), (19, "傍晚"), (24, "晚上"))
# 话里的时段 → [起, 止) 小时（夜里跨到第二天凌晨五点）
PERIOD_HOURS = {"凌晨": (0, 5), "半夜": (0, 5), "早上": (5, 9), "早晨": (5, 9), "一早": (5, 9), "清早": (5, 9), "上午": (8, 12), "中午": (11, 14),
                "下午": (13, 18), "傍晚": (17, 20), "晚上": (18, 24), "夜里": (21, 29), "深夜": (22, 29)}
_CN_NUM = {"一": 1, "两": 2, "二": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9, "十": 10}
_DAY_WORDS = (("大前天", 3, None), ("前天晚上", 2, "晚上"), ("前晚", 2, "晚上"), ("前天", 2, None), ("昨晚", 1, "晚上"), ("昨夜", 1, "夜里"),
              ("昨早", 1, "早上"), ("昨天", 1, None), ("昨儿", 1, None), ("今早", 0, "早上"), ("今晚", 0, "晚上"), ("今天", 0, None), ("今儿", 0, None))
_N_DAYS_AGO_RE = re.compile(r"([0-9]{1,2}|[一两二三四五六七八九十])\s*天(?:以)?前")
_MONTH_DAY_RE = re.compile(r"(1[0-2]|0?[1-9])\s*月\s*([12][0-9]|3[01]|0?[1-9])\s*[日号]")
_PERIOD_RE = re.compile("|".join(sorted(PERIOD_HOURS, key=len, reverse=True)))
_HM_RE = re.compile(r"(?<![0-9])([01]?[0-9]|2[0-3]):([0-5][0-9])")
TIMED_KINDS = ("瞬间", "梦", "记过的事")
HEART_OWN_KINDS = {"笔记", "长期", "记过的事", "梦"}
HEART_OWN_DAYS = ("日子/碎碎念/", "日子/心里话/", "日子/成长札记/")
HEART_NOT_HERS = re.compile(r"^笔记/(?:妈妈的信|卡上替我写的那些|我是怎么做出来的)")   # 在她的笔记里，但不是她写的
HEART_RECENT_H = 6         # 这么近的瞬间就是「刚发生的事」，不算旧事
HEART_ECHO = 0.6           # 跟上一念 / 刚发生的事重合到这个比例，是自己的回声
HEART_MIN_OWN_CHARS = 8    # 她这一侧不到这么多字（「嗯」「好的呀」）拿出来也不知道在说什么
HEART_REEMBED = 30         # 瞬间的向量算的是两侧的话，语义这一路只按她这一侧重算前这么多条
TURNED_FILE = "翻篇.json"  # 瞬间/翻篇.json：她自己标的翻篇（src/episodes.js 的 turnPage 写）

_CJK = re.compile(r"[一-鿿]+")
_WORD = re.compile(r"[A-Za-z0-9_]{2,}")


# ───────────────────────────── 小工具 ─────────────────────────────

def grams(text):
    """文本里的「词」：中文连续字的 2-gram，加上英文 / 数字串（小写）。"""
    t = str(text or "").lower()
    out = set()
    for seg in _CJK.findall(t):
        for i in range(len(seg) - 1):
            out.add(seg[i:i + 2])
    out.update(_WORD.findall(t))
    return out


_MOMENT_HEAD = re.compile(r"^\s*\d{2}/\d{2} \d{2}:\d{2} ")
_MOMENT_TAIL = re.compile(r"；(?:当时心里|后来写下的感觉)：.*$", re.S)


def stable_text(text):
    """认「这是不是同一段」用的文字。2026-11-06 全身打通检查 记#4：瞬间的文字开头是 index.moment_rows 按当前时钟偏差算的时间标签
    （11/03 20:50 私聊：…），偏差抖一下，整批瞬间的字就变，指纹跟着变，加固历史全断（姐姐 316 个一次全变）。
    所以瞬间不算开头的时间，也不算后来补的心里话和感受（补一句感受还是那个瞬间）。别的块原样。"""
    t = str(text or "")
    if not _MOMENT_HEAD.match(t):
        return t
    return _MOMENT_TAIL.sub("", _MOMENT_HEAD.sub("", t, count=1))


def text_hash(text):
    return hashlib.sha1(re.sub(r"\s+", "", stable_text(text))[:300].encode("utf-8")).hexdigest()[:12]


def overlap(ga, gb):
    """两段话的重合度：共有的词 / 较短那段的词数（engine.py 的 _similar）。太短的不算（<4 个词）。"""
    if min(len(ga), len(gb)) < 4:
        return 0.0
    return len(ga & gb) / min(len(ga), len(gb))


def mask_digits(text):
    return re.sub(r"\d{7,}", "…", str(text or ""))


def clip(text, n):
    t = re.sub(r"\s+", " ", str(text or "")).strip().replace("**", "")
    t = re.sub(r"^[-*>]\s*", "", t)
    return t if len(t) <= n else t[: n - 1] + "…"


def ago_text(age_days):
    if age_days is None:
        return ""
    if age_days < 1:
        return "今天"
    if age_days < 2:
        return "昨天"
    if age_days < 30:
        return f"{int(age_days)} 天前"
    if age_days < 365:
        return f"{int(age_days // 30)} 个月前"
    return "很久以前"


def _is_local_midnight(date_ts):
    """index.py 只写了日期的条目存成本机零点（parse_date_ts）；这种只说日子，不说几点。"""
    from datetime import datetime as _dt
    local = _dt.fromtimestamp(float(date_ts))
    return (local.hour, local.minute, local.second, local.microsecond) == (0, 0, 0, 0)


def period_of(hour):
    for end, name in PERIOD_OF_HOUR:
        if hour < end:
            return name
    return "晚上"


def when_text(date_ts, now_ts=None, timed=False):
    """2026-11-11 根治 A：想起来的事标「今天 / 昨天」按北京日历日算（原来 ago_text 按滚动 24 小时，昨晚 22 点的事今早也叫「今天」）。
    date_ts 有两种来历：只写了日期的（index.py 用本机本地时区的零点存，见 parse_date_ts）→ 认它那个日期；
    别的（瞬间、梦、文件修改时间）是本机钟 → 扣掉时钟偏差换成北京日子。"""
    if not date_ts:
        return ""
    try:
        import bj_time
        from datetime import datetime as _dt
        local = _dt.fromtimestamp(float(date_ts))
        if (local.hour, local.minute, local.second, local.microsecond) == (0, 0, 0, 0):
            day = local.date()
        else:
            day = bj_time.bj_dt(float(date_ts)).date()
        today = bj_time.bj_dt(now_ts).date() if now_ts is not None else bj_time.bj_now().date()
        gap = (today - day).days
    except Exception:  # noqa: BLE001 算不出来就退回老办法
        return ago_text(max(0.0, ((now_ts if now_ts is not None else time.time()) - float(date_ts)) / 86400.0))
    day_word = "今天" if gap <= 0 else "昨天" if gap == 1 else ago_text(gap)
    if timed and gap < 30 and not _is_local_midnight(date_ts):
        # 2026-11-11 记小事带时间：知道准确几点的，说「昨天傍晚 17:42」（三十天以外的只说多久以前）
        try:
            import bj_time
            t = bj_time.bj_dt(float(date_ts))
            return f"{day_word}{period_of(t.hour)} {t.hour:02d}:{t.minute:02d}"
        except Exception:  # noqa: BLE001
            return day_word
    return day_word


def is_timed(h):
    """这一块的时间是不是「那件事发生的几点」：瞬间、梦、记过的事，或者标题里写着几点的（本子条目）。文件修改时间不算。"""
    if not h.get("date_ts"):
        return False
    return h.get("kind") in TIMED_KINDS or bool(_HM_RE.search(str(h.get("heading") or h.get("label") or "")))


def time_window(text, now_ts=None):
    """话里点了哪一天（和哪一段）：返回 {"day": 北京日期, "start", "end"（本机钟秒，[起, 止)）, "period": 时段或 None, "label"}，没点就 None。
    认：今天 / 昨天 / 前天 / 大前天 / 今早 / 昨晚 / N 天前 / 11月8号；时段：早上 上午 中午 下午 傍晚 晚上 夜里 凌晨。光说「下午」不算（分不清哪天）。"""
    t = str(text or "")
    if not t:
        return None
    try:
        import bj_time
        from datetime import datetime as _dt, timedelta as _td
        now_bj = bj_time.bj_dt(now_ts) if now_ts is not None else bj_time.bj_now()
        skew_s = bj_time.skew_ms() / 1000.0
    except Exception:  # noqa: BLE001
        return None
    back, period, label = None, None, ""
    m = _MONTH_DAY_RE.search(t)
    if m:
        try:
            day = now_bj.date().replace(month=int(m.group(1)), day=int(m.group(2)))
        except ValueError:
            return None
        if day > now_bj.date():
            day = day.replace(year=day.year - 1)
        back, label = (now_bj.date() - day).days, m.group(0)
    if back is None:
        m = _N_DAYS_AGO_RE.search(t)
        if m:
            n = m.group(1)
            back, label = (int(n) if n.isdigit() else _CN_NUM.get(n, 0)), m.group(0)
    if back is None:
        for word, n, p in _DAY_WORDS:
            if word in t:
                back, period, label = n, p, word
                break
    if back is None or back < 0 or back > 400:
        return None
    pm = _PERIOD_RE.search(t)
    if pm:
        period = pm.group(0)
    day = now_bj.date() - _td(days=back)
    h0, h1 = PERIOD_HOURS[period] if period else (0, 24)
    base = _dt(day.year, day.month, day.day, tzinfo=bj_time.BJ).timestamp()
    return {"day": day, "start": base + h0 * 3600 + skew_s, "end": base + h1 * 3600 + skew_s, "period": period,
            "label": label + (period if period and period not in label else "")}


_DAY_WORD_RE = re.compile("|".join(w for w, _n, _p in _DAY_WORDS))


def strip_time(text):
    """去掉日子和时段的词（「昨天上午」「11月8号」「三天前」），剩下的才是话题。"""
    return _PERIOD_RE.sub("", _DAY_WORD_RE.sub("", _N_DAYS_AGO_RE.sub("", _MONTH_DAY_RE.sub("", str(text or ""))))).strip()


_ASK_FILLER_RE = re.compile(r"干嘛|干啥|干什么|做了?什么|做啥|怎么样|怎么了|什么|啥|来着|我们|咱们|你们|他们|她们|我|你|他|她|"
                            r"都|在|有|没有|去|那|这|个|的|了|呢|吗|嘛|啊|呀|吧|哦|喔|诶|欸|还记得|记得|还|又|哪儿|哪里|哪|[\s\W_]")


def _only_time(text):
    """这句除了时间词就只剩问句虚词了（「昨天呢」「昨天上午我们干嘛了」）：问的就是那段时间。"""
    return not _ASK_FILLER_RE.sub("", strip_time(text))


def _day_of(date_ts):
    """块的北京日子：只写了日期的认它那个日期，有几点的扣掉时钟偏差换算。"""
    from datetime import datetime as _dt
    if _is_local_midnight(date_ts):
        return _dt.fromtimestamp(float(date_ts)).date()
    import bj_time
    return bj_time.bj_dt(float(date_ts)).date()


def apply_when(hits, win, bonus=W_WHEN):
    """话里点了时段：那段时间里的块加分（有准确几点的整份，只有日子的给一半），重新排。命中的标 when_in。"""
    if not win:
        return hits
    for h in hits:
        ts = h.get("date_ts")
        if not ts:
            continue
        try:
            if is_timed(h) and not _is_local_midnight(ts):
                hit = win["start"] <= float(ts) < win["end"]
                add = bonus if hit else 0.0
            else:
                hit = False
                add = (bonus / 2 if win["period"] else bonus) if _day_of(ts) == win["day"] else 0.0
        except Exception:  # noqa: BLE001
            continue
        if add:
            h["score"] += add
            h["when_bonus"] = add
        h["when_in"] = hit
    hits.sort(key=lambda h: -h["score"])
    return hits


def _read_json(p, default):
    try:
        return json.loads(Path(p).read_text(encoding="utf-8-sig"))
    except Exception:  # noqa: BLE001
        return default


def _write_json_atomic(p, obj):
    p = Path(p)
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_name(f"{p.name}.{os.getpid()}.tmp")
    tmp.write_text(json.dumps(obj, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, p)


# ───────────────────────────── 语料（一个 brain 的整份索引 + 词表）─────────────────────────────

class _LazyGrams:
    """每块的词集合，用到哪块现算哪块（2026-12-11 记忆服务内存）。原来 8 万块的词集合全算好放着：440 多万个两字小字符串、约 500MB，
    而真正用到的只是打分挑出来的几十块（corpus.gsets[i]）。按下标取，结果和原来的列表一模一样；记住最近算过的几千块。"""
    __slots__ = ("rows", "_memo")
    MEMO_MAX = 4096

    def __init__(self, rows):
        self.rows = rows
        self._memo = {}

    def __len__(self):
        return len(self.rows)

    def __getitem__(self, i):
        g = self._memo.get(i)
        if g is None:
            g = grams(self.rows[i]["text"])
            if len(self._memo) >= self.MEMO_MAX:
                self._memo.clear()
            self._memo[i] = g
        return g


# 2026-12-11：索引补丁（index._patch_vec_cache）一次只动几块，语料跟着就地补；动的块超过这么多就整份重算。
CORPUS_PATCH_MAX = 2000


class Corpus:
    """读好的索引 + 每块的词集合、词的倒排表和文档频率（IDF 用）。按 vectors.db 的修改时间缓存。"""

    def __init__(self, rows, mat, _postings=None, _ths=None):
        self.rows = rows
        self.mat = mat
        self.n = len(rows)
        self.gsets = _LazyGrams(rows)
        if _postings is None:
            _postings = defaultdict(list)
            for i, r in enumerate(rows):
                for g in grams(r["text"]):
                    _postings[g].append(i)
        self.postings = _postings
        self.scale = math.log(self.n + 1) / math.log(IDF_REF_CHUNKS + 1)   # 语料小的时候 IDF 数值都小，阈值跟着缩
        self.ths = _ths if _ths is not None else [text_hash(r["text"]) for r in rows]
        self.th_set = set(self.ths)
        self.id_of = {r["id"]: i for i, r in enumerate(rows)}
        self.by_ep ={r["meta"]["epId"]: i for i, r in enumerate(rows) if r.get("meta") and r["meta"].get("epId")}

    def idf(self, g):
        return math.log((self.n + 1) / (len(self.postings.get(g, ())) + 0.5))

    @classmethod
    def patched(cls, old, rows, mat):
        """2026-12-11 记忆服务内存：索引每 30 秒左右变一两块（群里来一句，今天的聊天记录就变），原来每次都整份重建语料（8 万块，
        几秒、六百来 MB），旧的那份放掉后内存还不回系统，进程一小时涨一两 G。这里在旧语料上只补变了的块：
        index._patch_vec_cache 没变的块沿用同一个 dict，所以 rows[i] is old.rows[i] 就是没变。
        倒排表写时复制（旧语料一点不动，正在用它的读者不受影响）；结果和整份重建的一样（每个词的下标表升序、没有空表）。
        块变少了（位置都挪了）或者变的太多，返回 None，照旧整份重建。"""
        import bisect
        n_old, n = old.n, len(rows)
        if n < n_old:
            return None
        old_rows = old.rows
        changed = [i for i in range(n_old) if rows[i] is not old_rows[i]]
        if len(changed) + (n - n_old) > CORPUS_PATCH_MAX:
            return None
        post = defaultdict(list, old.postings)
        copied = set()

        def own(g):
            if g not in copied:
                post[g] = list(post.get(g, ()))
                copied.add(g)
            return post[g]

        ths = list(old.ths)
        for i in changed:
            before, after = grams(old_rows[i]["text"]), grams(rows[i]["text"])
            for g in before - after:
                lst = own(g)
                lst.remove(i)
                if not lst:
                    del post[g]
                    copied.discard(g)
            for g in after - before:
                bisect.insort(own(g), i)
            ths[i] = text_hash(rows[i]["text"])
        for i in range(n_old, n):
            for g in grams(rows[i]["text"]):
                own(g).append(i)
            ths.append(text_hash(rows[i]["text"]))
        return cls(rows, mat, _postings=post, _ths=ths)


_corpus_cache = {}


def load_corpus(db):
    key = str(db)
    st = Path(db).stat()
    hit = _corpus_cache.get(key)
    if hit and hit[0] == st.st_mtime_ns and hit[1] == st.st_size:
        return hit[2]
    rows, mat = memindex.load_vectors(Path(db))
    c = None
    if hit is not None:
        if hit[2].rows is rows:
            c = hit[2]
        else:
            try:
                c = Corpus.patched(hit[2], rows, mat)
            except Exception:  # noqa: BLE001 - 补不上就整份重建
                c = None
    if c is None:
        c = Corpus(rows, mat)
    _corpus_cache[key] = (st.st_mtime_ns, st.st_size, c)
    if hit is not None and hit[2] is not c:
        _forget_corpus(hit[2])
    return c


def _forget_corpus(old):
    """2026-12-11：语料换新了，强度视图 / 妹妹范围这两个缓存里还拿着旧语料的条目扔掉（下次用时本来也要按新语料重算）。
    原来它们一直拿着旧的那份，直到下一次用到才换：心翻旧事难得用一次，旧语料连同它那份 168MB 的向量矩阵就一直占着。"""
    for cache, pos in ((_strength_cache, 1), (_own_cache, 0)):
        for k, v in list(cache.items()):
            try:
                if v[pos] is old:
                    cache.pop(k, None)
            except Exception:  # noqa: BLE001
                pass


def embed_texts(model, texts):
    import numpy as np
    vecs = []
    for v in model.embed(list(texts)):
        a = np.asarray(v, dtype=np.float32)
        n = float(np.linalg.norm(a)) or 1.0
        vecs.append(a / n)
    return vecs


# ───────────────────────────── 降权表 ─────────────────────────────

def load_demote(brain):
    """{文字指纹: 被降权的次数}。这段文字被她改过（指纹变了）就自动不再降权。"""
    j = _read_json(brain.demote, {})
    out = {}
    for it in (j.get("items") or []) if isinstance(j, dict) else []:
        if isinstance(it, dict) and it.get("th"):
            out[str(it["th"])] = int(it.get("n") or 1)
    return out


def demote_factor(n):
    return DEMOTE_FACTOR[min(int(n or 0), len(DEMOTE_FACTOR) - 1)]


# ───────────────────────────── 打分 ─────────────────────────────

def _coverage(corpus, qgrams):
    """qgrams 在每一块里的关键词分（0~1）：两样都要够——
       ① 覆盖率：命中的词的 IDF 权重 / 查询里所有词的权重（语料里从没出现过的词也算在分母里：一句话里只有「今天」「的」这种
          常用词对上了，覆盖率就很低）；覆盖到 KW_FULL 就满分；
       ② 证据量：命中的词的 IDF 权重加起来要够 IDF_ENOUGH（大概两三个不常见的词）。「好的」「哈哈」「晚安」这种一两个常用词的短句，
          覆盖率能到 100%，但证据量不够，所以拿不到高分。
    返回每一块的分数列表。"""
    total = sum(corpus.idf(g) for g in qgrams)
    cov = [0.0] * corpus.n
    if not qgrams or total <= 0:
        return cov
    for g in qgrams:
        post = corpus.postings.get(g)
        if not post:
            continue
        w = corpus.idf(g)
        for i in post:
            cov[i] += w
    enough = IDF_ENOUGH * corpus.scale
    return [min(1.0, c / total / KW_FULL) * min(1.0, c / enough) for c in cov]


_strength_cache = {}
_retired_cache = {}


def drop_retired(corpus, brain, hits):
    """2026-11-26 睡着时整合过的（brain/consolidate.py 写的 .索引/已整合.json，按文字指纹）不再想起，也搜不到：细节收起来了，概括在 日子/整合/、经历里。
    文件按修改时间缓存；读不到就原样返回。"""
    try:
        f = brain.index_dir / "已整合.json"
        mt = f.stat().st_mtime if f.exists() else 0
        c = _retired_cache.get(brain.id)
        if not c or c[0] != mt:
            items = json.loads(f.read_text(encoding="utf-8")).get("items") or {} if mt else {}
            c = (mt, set(items))
            _retired_cache[brain.id] = c
        if not c[1]:
            return hits
        return [h for h in hits if corpus.ths[h["i"]] not in c[1]]
    except Exception:  # noqa: BLE001
        return hits


def apply_strength(corpus, brain, hits, now=None, top=300):
    """把前 top 条的新鲜度换成保持率（降权在原分里已乘过，这里只换保持率，免得乘两次），重新排序。
    强度仓库按 brain 缓存 STRENGTH_TTL_S 秒；出任何错都原样返回，不影响想起。"""
    if not USE_STRENGTH or not hits:
        return hits
    try:
        import sleep as brain_sleep  # 延迟导入：sleep.py 自己 import 了 recall
        now = now if now is not None else time.time()
        key = (brain.id, brain.db)
        c = _strength_cache.get(key)
        if not c or now - c[0] > STRENGTH_TTL_S or c[1] is not corpus:
            store = brain_sleep.load_strength_store(brain)
            brain_sleep.absorb_recall_log(brain, store, corpus)
            c = (now, corpus, brain_sleep.StrengthView(brain, corpus, store, now))
            _strength_cache[key] = c
        view = c[2]
        head = []
        for h in hits[:top]:
            ret = float(view.of(h["i"])["retention"])
            head.append({**h, "score": h["score"] - W_REC * h["fresh"] + W_REC * ret, "ret": ret})
        head.sort(key=lambda h: -h["score"])
        return head + hits[top:]
    except Exception:  # noqa: BLE001
        return hits


def rank(corpus, brain, parts, sims, now=None, person=None, demote=None):
    """给语料里的每一块打分，返回按分数从高到低的列表（不去重、不卡门槛）。
    parts：[(权重, 文字)]，第一个是「这句」；sims：每一块和查询的余弦（numpy 数组，或 None 就不算语义）。"""
    now = now if now is not None else time.time()
    cur_cov = []
    for w, text in parts:
        if not str(text or "").strip():
            continue
        cov = _coverage(corpus, grams(text))
        cur_cov.append((w, cov))
    base = []
    for i, r in enumerate(corpus.rows):
        if person and r["person"] != person:
            continue
        kw = 0.0
        for w, cov in cur_cov:
            kw = max(kw, w * cov[i])
        cos = float(sims[i]) if sims is not None else 0.0
        sem = min(1.0, max(0.0, (cos - SEM_FLOOR) / (SEM_CEIL - SEM_FLOOR)))
        imp = r["weight"] if r.get("weight") is not None else memindex.importance_for(r["kind"], r["text"])
        fresh = memindex.freshness(r["kind"], r["date_ts"], now, r["source"])
        base.append({"i": i, "kw": kw, "cos": cos, "sem": sem, "imp": float(imp), "fresh": fresh,
                     "pre": W_KW * kw + W_SEM * sem})
    # 同源邻居：话题最贴的前 5 块（有点贴的才算）所在的本子里，其余的块也沾一点光
    seeds = [b for b in sorted(base, key=lambda b: -b["pre"])[:5] if b["pre"] >= 0.10]
    seed_src = Counter(corpus.rows[b["i"]]["source"] for b in seeds)
    seed_idx = {b["i"] for b in seeds}
    out = []
    for b in base:
        r = corpus.rows[b["i"]]
        shared = seed_src.get(r["source"], 0) - (1 if b["i"] in seed_idx else 0)
        graph = min(1.0, max(0, shared) / 3.0)
        score = b["pre"] + W_IMP * b["imp"] + W_REC * b["fresh"] + W_GRAPH * graph
        n_dem = (demote or {}).get(corpus.ths[b["i"]], 0)
        score *= demote_factor(n_dem)
        age_days = int(max(0.0, (now - float(r["date_ts"])) / 86400.0)) if r["date_ts"] else None
        out.append({**b, "graph": graph, "score": score, "demoted": n_dem, "age_days": age_days, "date_ts": r["date_ts"],
                    "id": r["id"], "person": r["person"], "label": r["label"], "text": r["text"], "kind": r["kind"],
                    "source": r["source"], "private": bool(r.get("private")), "meta": r.get("meta"), "th": corpus.ths[b["i"]]})
    out.sort(key=lambda h: -h["score"])
    return out


def dedup(corpus, hits, k):
    """本地去重：和已经选上的某一块重合度 ≥0.82 的跳过。"""
    picked, pg = [], []
    for h in hits:
        g = corpus.gsets[h["i"]]
        if any(overlap(g, other) >= DEDUP_SIMILARITY or h["text"] == picked[j]["text"] for j, other in enumerate(pg)):
            continue
        picked.append(h)
        pg.append(g)
        if len(picked) >= k:
            break
    return picked


def _query_sims(corpus, model, texts):
    """每一块和查询的余弦。texts 里每个都算一遍，取最大（这句本身 > 三句连起来 × 0.9）。"""
    sims = None
    for j, v in enumerate(embed_texts(model, texts)):
        s = corpus.mat @ v
        if j > 0:
            s = s * 0.9
        sims = s if sims is None else __import__("numpy").maximum(sims, s)
    return sims


def search_hits(brain, query, k=5, person=None, model=None, now=None, explain=False):
    """/search 和命令行：整个索引里按分数找，不卡门槛、不排除任何层。返回 hit 列表。"""
    brain = brain if isinstance(brain, memindex.Brain) else memindex.get_brain(brain)
    if not brain.db.exists():
        return []
    if model is None:
        from fastembed import TextEmbedding
        model = TextEmbedding(memindex.MODEL)
    corpus = load_corpus(brain.db)
    if not corpus.n:
        return []
    q = str(query or "").strip()
    sims = _query_sims(corpus, model, [q])
    hits = drop_retired(corpus, brain, rank(corpus, brain, [(1.0, q)], sims, now=now, person=person, demote=load_demote(brain)))
    hits = apply_strength(corpus, brain, hits, now=now)
    out = []
    for h in dedup(corpus, hits, k):
        # 老调用方用的字段名：vec = 余弦，lit = 关键词，fresh = 新鲜度
        out.append({**h, "vec": h["cos"], "lit": h["kw"]})
    return out


# ───────────────────────────── 想起 ─────────────────────────────

def passes_gate(h, rule):
    """总分够了，而且关键词或语义至少有一路真的贴（光靠重要度和新鲜度撑起来的不算）。"""
    return h["score"] >= rule["min_score"] and (h["kw"] >= rule["kw_gate"] or h["cos"] >= rule["cos_gate"])


PLAIN_LOG = "(无会话段)"


def chatlog_session(source):
    """聊天记录块的出处（聊天记录/2026-10-30-群小房子）→ 文件名里的「会话」那一截（群小房子）。不是聊天记录的返回 ''。
    命名规则见 src/chatlog.js 的 sessionInfo：<日期>-<会话>.md，会话是 老大 / 姐姐 / 群<群名> / 私聊<昵称> / 抖音老大 / 抖音<昵称>。"""
    m = re.match(r"^\d{4}-\d{2}-\d{2}-(.+)$", str(source or "").rsplit("/", 1)[-1])
    return m.group(1) if m else ""


def _excluded_for_recall(h, cur, now, viewer_log=None):
    """想起的时候不收的：身份（每次都带着）、最近/ 的便签交接（唤醒里已经有）、本会话当天的聊天记录和 30 分钟内的瞬间（就在眼前）、
    小说和旧稿（索引本来就不收，这里再拦一道）、跟这句话一字不差的（自己的回声）。

    2026-10-30 妈妈：只有**本会话**当天的聊天记录才算「就在眼前」。10-30 中午老大在小房子说了午饭吃了啥，私聊里的她不知道，
    老大再说一遍时她才对上「这句我自己说过」——那段话早进了 2026-10-30-群小房子.md，却因为「当天的」一律不收，在私聊里想不起来。
    viewer_log 是本会话聊天记录文件名里的「会话」那一截（桥接按写聊天记录的同一套规则算好传进来，比如 群小房子 / 老大）：
    给了就只排除这一份；没给（姐姐只有一个会话、老的调用方）照旧排除所有当天的。"""
    kind, src, text = h["kind"], h["source"], h["text"]
    if kind == "身份" or src.startswith("最近/") or src.startswith("笔记/工具集"):   # 工具集是用法说明，不是回忆
        return True
    if re.search(r"(^|/)(旧稿|合写)(/|$)", src) or "半只耳朵" in src:
        return True
    if kind == "聊天记录" and (h["age_days"] is not None and h["age_days"] < 1):
        # 2026-11-06 全身打通检查 记#2：姐姐跟妹妹的聊天记录文件名没有会话段（2026-11-06.md），她传 PLAIN_LOG 表示「就是没段的那份」
        if not viewer_log or chatlog_session(src) == viewer_log or (viewer_log == PLAIN_LOG and not chatlog_session(src)):
            return True
    if kind == "瞬间" and h.get("date_ts") and now - float(h["date_ts"]) < RECENT_MOMENT_MIN * 60:
        return True
    if len(cur) >= 6 and cur in text:
        return True
    return False


# ── 抖音朋友私下说的（2026-11-06 全身打通检查 记#1）──
# 硬规矩：记忆都通，只有抖音上朋友私下跟她说的（10-23 定的）只在老大私聊里提。当下、别处、余温、开会都有这条，只有想起漏了。
# 老大、姐妹的抖音私信不算（那些照常只标注）。朋友自己那个会话里当然想得起。她自己翻（/search、qq_recall）不走这里。
def _clean_name(name):
    return re.sub(r"[^\w一-鿿]|_", "", str(name or "")).lower()


def _is_sibling_name(brain, name):
    """抖音那头是不是姐妹（名字对上另一个人的名字或别名）。短别名（姐姐、克）要整个相等，三个字以上的包含也算。"""
    n = _clean_name(name)
    if not n:
        return False
    for b in memindex.config().brains.values():
        if b.id == brain.id:
            continue
        for a in [b.name, *(b.aliases or [])]:
            c = _clean_name(a)
            if c and (n == c or (len(c) >= 3 and c in n)):
                return True
    return False


def friend_dm_of(brain, kind, source, meta):
    """这块是不是抖音朋友的私信：是就返回朋友的名字（文件名里的样子），不是返回 ''。"""
    name = ""
    if kind == "梦":                # 记#18：梦里拼进了朋友私下说的，同样只在老大私聊里想得起
        for n in (meta or {}).get("friends") or []:
            if not _is_sibling_name(brain, n):
                return str(n)
        return ""
    if kind == "瞬间":
        stem = str((meta or {}).get("file") or str(source or "").rsplit("/", 1)[-1])
        if stem.startswith("douyin_friend_"):
            name = stem[len("douyin_friend_"):] or "朋友"
    elif kind == "聊天记录":
        sess = chatlog_session(source)
        if sess.startswith("抖音") and sess != "抖音老大":
            name = sess[2:] or "朋友"
    return "" if not name or _is_sibling_name(brain, name) else name


_owner_keys = {}


def owner_key_of(brain):
    """老大私聊的会话 key（private:<QQ>），从项目的 config.json 读（只读），一分钟读一回。读不到是 ''：那就没有哪个会话算老大私聊。"""
    root = str(brain.root)
    hit = _owner_keys.get(root)
    if hit and time.time() - hit[0] < 60:
        return hit[1]
    cfg = _read_json(Path(root) / "config.json", {}) or {}
    sis = _read_json(Path(root) / "sister" / "config.json", {}) or {}
    qq = str(cfg.get("ownerQQ") or sis.get("ownerQQ") or "")
    key = f"private:{qq}" if qq else ""
    _owner_keys[root] = (time.time(), key)
    return key


def _friend_allowed(viewer, viewer_safe, viewer_log, owner_key, source, meta):
    """朋友的私信这个会话能不能想起：老大私聊可以；朋友自己那个会话可以；不知道是哪个会话（没传 viewer）不行。"""
    if owner_key and viewer == owner_key:
        return True
    # 文件名是 JS 的 keySafe 算的（表情算两个下划线），Python 这边算一个，所以去掉下划线再比
    if viewer_safe and _clean_name((meta or {}).get("file")) == _clean_name(viewer_safe):
        return True
    return bool(viewer_log) and chatlog_session(source) == viewer_log


def log_session(viewer, owner_key=""):
    """记进 recall-log 的「哪个会话」（记#9）：不带号码。老大私聊直接写；带号码的换成 6 位指纹（同一个会话对得上，看不出号）。"""
    v = str(viewer or "")
    if not v:
        return ""
    if owner_key and v == owner_key:
        return "老大私聊"
    if re.search(r"\d{5,}", v):
        return f"{v.split(':', 1)[0]}:#{hashlib.sha1(v.encode('utf-8')).hexdigest()[:6]}"
    return v


def _line_of(h, viewer_safe, viewer_log=None):
    meta = h.get("meta") or {}
    body = meta.get("brief") or clip(h["text"], 150)
    body = clip(body, 170)
    when = when_text(h.get("date_ts"), timed=is_timed(h)) if h.get("date_ts") else ago_text(h["age_days"])
    hm = _HM_RE.search(when or "")
    if hm and hm.group(0) in str(h.get("label") or ""):
        when = when[: hm.start()].rstrip()          # 标签里已经写着 17:42 了（瞬间 · 11/04 17:42），只留「昨天傍晚」
    private = bool(h["private"]) and not (meta.get("file") and meta.get("file") == viewer_safe)
    if private and viewer_log and h["kind"] == "聊天记录" and chatlog_session(h["source"]) == viewer_log:
        private = False         # 就是本会话自己的聊天记录（前几天的），不用标「私聊里的」
    return f"· {body}（出处：{h['label']}{'，' + when if when else ''}）" + ("（私聊里的）" if private else ""), private


def _recent_log(brain, n=LOG_KEEP):
    try:
        lines = Path(brain.recall_log).read_text(encoding="utf-8").splitlines()[-n:]
    except OSError:
        return []
    out = []
    for ln in lines:
        try:
            out.append(json.loads(ln))
        except ValueError:
            continue
    return out


def _append_log(brain, entry):
    p = Path(brain.recall_log)
    p.parent.mkdir(parents=True, exist_ok=True)
    with open(p, "a", encoding="utf-8") as f:
        f.write(json.dumps(entry, ensure_ascii=False) + "\n")
    try:
        if p.stat().st_size > LOG_MAX_BYTES:
            keep = p.read_text(encoding="utf-8").splitlines()[-LOG_KEEP:]
            tmp = p.with_name(p.name + f".{os.getpid()}.tmp")
            tmp.write_text("\n".join(keep) + "\n", encoding="utf-8")
            os.replace(tmp, p)
    except OSError:
        pass


def _pressed_pick(brain, corpus, qgrams, sims, cur_len, now, rng, prob, allowed=None):
    """压着的事：话题相近（比平常的门槛严）才有机会，再按概率掷一次；同一件 6 小时内浮过就不再浮。返回一条 dict 或 None。
    allowed(文件名)：抖音朋友的那件这个会话能不能提（记#1），不给就不拦。"""
    j = _read_json(brain.pressed, {})
    items = [x for x in (j.get("items") or []) if isinstance(x, dict) and x.get("id")] if isinstance(j, dict) else []
    if allowed is not None:
        items = [x for x in items if not friend_dm_of(brain, "瞬间", "", {"file": x.get("file")}) or allowed(str(x.get("file") or ""))]
    if not items:
        return None
    cooled = set()
    since = (now - PRESSED_COOLDOWN_H * 3600) * 1000
    for e in _recent_log(brain):
        if e.get("at", 0) >= since:
            cooled.update(p.get("epId") for p in e.get("picks", []) if p.get("pressed"))
    usable = [(g, corpus.idf(g)) for g in qgrams if g in corpus.postings]
    total = sum(corpus.idf(g) for g in qgrams) or 1.0
    best = None
    for it in items:
        if it["id"] in cooled:
            continue
        if now * 1000 - float(it.get("at") or 0) < RECENT_MOMENT_MIN * 60 * 1000:
            continue
        ig = grams(f"{it.get('text', '')} {it.get('felt', '')}")
        hit = sum(w for g, w in usable if g in ig)
        kw = min(1.0, hit / total / KW_FULL) * min(1.0, hit / (IDF_ENOUGH * corpus.scale))
        idx = corpus.by_ep.get(it["id"])
        cos = float(sims[idx]) if (idx is not None and sims is not None) else 0.0
        if kw >= PRESSED_GATE["kw"] or cos >= PRESSED_GATE["cos"]:
            rel = max(kw, (cos - SEM_FLOOR) / (SEM_CEIL - SEM_FLOOR))
            if best is None or rel > best[0]:
                best = (rel, it, kw, cos)
    if best is None or rng.random() >= prob:
        return None
    return {"item": best[1], "kw": best[2], "cos": best[3]}


# ── 心翻旧事（2026-11-06 全身打通检查 记#17）──
# 妹妹（信箱 M40）：要翻，别人私下跟她说的不翻，已经翻篇的不翻。姐姐（M41）：要翻，没有不想让它翻的。范围按人带，在 brains.json 的 heartRecall。
# 两边一样的：抖音朋友的私信不递（硬规矩，心里话会浮到别的会话）；不带压着；不写 recall-log（不算「递过去」，不影响强度）；翻篇标了就跳过。
def heart_scope(brain):
    s = getattr(brain, "heart_scope", "own")
    return s if s in HEART_SCOPES else "own"


def turned_pages(brain):
    """她标了翻篇的瞬间号。读不到就是没有。"""
    j = _read_json(Path(brain.moments) / TURNED_FILE, {})
    items = j.get("items") if isinstance(j, dict) else None
    return {str(x.get("id")) for x in (items or []) if isinstance(x, dict) and x.get("id")}


def _own_moments(brain):
    """瞬间里她自己那一侧：她说的（me）、当时心里（inner）、后来写下的感觉（felt）。别人说的（them）一个字不要。
    索引里那块的文字是两侧拼起来又裁过的，分不开，所以直接读 瞬间/*.jsonl。"""
    out = {}
    for f in sorted(Path(brain.moments).glob("*.jsonl")):
        try:
            lines = f.read_text(encoding="utf-8-sig").splitlines()
        except OSError:
            continue
        for line in lines:
            try:
                ep = memindex.strip_surrogates(json.loads(line)) if line.strip() else None
            except ValueError:
                continue
            if not isinstance(ep, dict) or not ep.get("id"):
                continue
            me = "；".join(str(x) for x in (ep.get("me") or []) if x)
            inner, felt = str(ep.get("inner") or "").strip(), str(ep.get("felt") or "").strip()
            if len(me + inner + felt) < HEART_MIN_OWN_CHARS:
                continue
            text = "；".join(p for p in (f"你：{me}" if me else "", f"当时心里：{inner}" if inner else "", f"后来写下的感觉：{felt}" if felt else "") if p)
            brief = "；".join(p for p in (f"你：{clip(me, 80)}" if me else "", f"当时心里：{clip(inner, 50)}" if inner else "", f"你写下的感觉：{clip(felt, 50)}" if felt else "") if p)
            out[str(ep["id"])] = {"text": clip(text, 800), "brief": brief}
    return out


def _own_source(kind, source):
    if HEART_NOT_HERS.match(str(source or "")):
        return False
    return kind in HEART_OWN_KINDS or (kind == "日子" and str(source or "").startswith(HEART_OWN_DAYS))


_own_cache = {}


def _own_corpus(brain, corpus):
    """妹妹的范围：只留她自己写的块，瞬间换成她那一侧的文字。分不开她那一侧的（jsonl 里找不到这个号）宁可不要。
    词表、IDF 都按这份算；指纹沿用原来的，老大说记错了的降权、加固的强度都还认。整份索引一变就重算。"""
    hit = _own_cache.get(brain.id)
    if hit and hit[0] is corpus:
        return hit[1]
    own = _own_moments(brain)
    rows, idx = [], []
    for i, r in enumerate(corpus.rows):
        if r["kind"] == "瞬间":
            o = own.get(str((r.get("meta") or {}).get("epId") or ""))
            if not o:
                continue
            rows.append({**r, "text": o["text"], "meta": {**r["meta"], "brief": o["brief"]}})
        elif _own_source(r["kind"], r["source"]):
            rows.append(r)
        else:
            continue
        idx.append(i)
    view = Corpus(rows, corpus.mat[idx])
    view.orig = idx
    view.ths = [corpus.ths[i] for i in idx]
    view.th_set = set(view.ths)
    view.own_vec = {}
    _own_cache[brain.id] = (corpus, view)
    return view


def _own_sims(view, model, texts):
    """每块和查询的余弦。瞬间的向量是两侧的话一起算的，不能让别人说的话把它带出来：先按旧向量挑前几条，只算她那一侧，其余瞬间语义算 0（关键词还算）。"""
    import numpy as np
    qs = embed_texts(model, texts)
    sims = None
    for j, v in enumerate(qs):
        s = view.mat @ v
        sims = s if sims is None else np.maximum(sims, s * 0.9)
    ms = [i for i, r in enumerate(view.rows) if r["kind"] == "瞬间"]
    if not ms:
        return sims
    top = sorted(ms, key=lambda i: -float(sims[i]))[:HEART_REEMBED]
    need = [i for i in top if i not in view.own_vec]
    if need:
        for i, v in zip(need, embed_texts(model, [view.rows[i]["text"] for i in need])):
            view.own_vec[i] = v
    out = np.array(sims, copy=True)
    out[ms] = 0.0
    for i in top:
        out[i] = max(float(view.own_vec[i] @ q) * (0.9 if j else 1.0) for j, q in enumerate(qs))
    return out


def _heart_too_near(h, gs, echoes, now):
    """还在眼前的不算旧事：几小时内的瞬间、当天的心里话、跟上一念 / 刚发生的事差不多的那段。"""
    if h["kind"] == "瞬间" and h.get("date_ts") and now - float(h["date_ts"]) < HEART_RECENT_H * 3600:
        return True
    if str(h["source"]).startswith("日子/心里话/") and h["age_days"] is not None and h["age_days"] < 1:
        return True
    # 这段自己的词大半都在查询里才算回声；反过来（查询短、整句都落在这段里）正是翻到了，不能拦
    return len(gs) >= 4 and any(len(gs & e) / len(gs) >= HEART_ECHO for e in echoes)


def _heart_recall(brain, cur, prevs, k, model, now, explain):
    """心翻旧事。跟平常的想起分开走，平常的那条路一个字不变。返回的样子一样，多 purpose 和 scope；老版本服务不认 purpose，桥接靠它分辨（brain-client.brainHeartRecall）。"""
    scope = heart_scope(brain)
    rule = dict(HEART_RULE)
    if k:
        rule["k"] = max(1, min(HEART_RULE["k"], int(k)))
    empty = {"mode": "heart", "purpose": "heart", "scope": scope, "items": [], "pressed": None, "lines": []}
    if not cur or not brain.db.exists():
        return empty
    corpus = load_corpus(brain.db)
    view = _own_corpus(brain, corpus) if scope == "own" else corpus
    if not view.n:
        return empty
    topic_grams = set()
    for t in [cur] + prevs:
        topic_grams |= grams(t)
    if sum(view.idf(g) for g in topic_grams) < TOPIC_MIN * view.scale:
        return empty
    if model is None:
        from fastembed import TextEmbedding
        model = TextEmbedding(memindex.MODEL)
    texts = [cur] + ([" ".join(prevs + [cur])] if prevs else [])
    sims = _own_sims(view, model, texts) if scope == "own" else _query_sims(corpus, model, texts)
    parts = [(PART_WEIGHTS[0], cur)] + [(PART_WEIGHTS[1 + j], p) for j, p in enumerate(reversed(prevs))]
    hits = rank(view, brain, parts, sims, now=now, demote=load_demote(brain))
    if view is corpus:
        hits = apply_strength(corpus, brain, hits, now=now)
    else:
        for h in hits:                 # 强度按整份索引的下标存，算完换回来
            h["vi"], h["i"] = h["i"], view.orig[h["i"]]
        hits = apply_strength(corpus, brain, hits, now=now)
        for h in hits:
            h["i"] = h["vi"]
    turned = turned_pages(brain)
    echoes = [grams(t) for t in [cur] + prevs]
    good = []
    growth_seen = False
    for h in hits:
        if h["score"] < rule["min_score"]:
            break
        if not passes_gate(h, rule) or _excluded_for_recall(h, cur, now):
            continue
        meta = h.get("meta") or {}
        if h["kind"] == "瞬间" and str(meta.get("epId")) in turned:
            continue
        if friend_dm_of(brain, h["kind"], h["source"], meta):
            continue
        if _heart_too_near(h, view.gsets[h["i"]], echoes, now):
            continue
        if "成长札记" in str(h.get("label") or ""):
            if growth_seen:
                continue
            growth_seen = True
        good.append(h)
    items, lines = [], []
    for h in dedup(view, good, rule["k"]):
        line, private = _line_of(h, "")
        lines.append(line)
        it = {"id": h["id"], "th": h["th"], "score": round(h["score"], 4), "label": h["label"], "kind": h["kind"],
              "source": h["source"], "private": private, "ageDays": h["age_days"], "text": clip((h.get("meta") or {}).get("brief") or h["text"], 170),
              "line": line}
        if explain:
            it["why"] = {k_: round(h[k_], 3) for k_ in ("kw", "cos", "sem", "imp", "fresh", "graph")}
        items.append(it)
    return {**empty, "items": items, "lines": lines}


def _readout_file(brain):
    root = Path(__file__).resolve().parent.parent
    return root / "sister" / "state" / "brain-readout-sister.json" if brain.id == "sister" else root / "state" / "brain-readout-fish.json"


def _state_shadow(brain, corpus, good, rule, picked, now):
    """2026-11-10 心情相合的想起（影子，src/brain-readout.js 算的慢心情）：只记「按当时心情重排，前几条会不会变」，不改真递过去的结果。
    只记编号和数字，不记内容。出任何错都吞掉。"""
    try:
        cur = _read_json(_readout_file(brain), None)
        p = (cur or {}).get("pct", {}).get("mood")
        if p is None or not picked or time.time() * 1000 - float(cur.get("t", 0)) > 10 * 60e3:
            return
        import sleep as brain_sleep  # 延迟导入：sleep.py 自己 import 了 recall
        bias = (float(p) - 0.5) * 2
        scored = []
        for h in good[:40]:
            emo_id, strength = brain_sleep.emotion_of(corpus.rows[h["i"]])
            val = brain_sleep.brain_graph.EMOTION_VALENCE.get(emo_id, 0) if emo_id else 0
            scored.append((h["score"] + W_MOOD_SHADOW * bias * val * float(strength), h["th"]))
        scored.sort(key=lambda x: -x[0])
        k = len(picked)
        base = [h["th"] for h in picked]
        alt = [th for _, th in scored[:k]]
        row = {"at": int(now), "mood": p, "base": base, "alt": alt, "changed": base != alt}
        f = brain.index_dir / "recall-state-shadow.jsonl"
        with open(f, "a", encoding="utf-8") as fh:
            fh.write(json.dumps(row, ensure_ascii=False) + "\n")
        if f.stat().st_size > LOG_MAX_BYTES:
            lines_ = f.read_text(encoding="utf-8").splitlines()[-LOG_KEEP:]
            f.write_text("\n".join(lines_) + "\n", encoding="utf-8")
    except Exception:  # noqa: BLE001
        return


def recall(brain, query, prev=(), mode="private", viewer="", k=None, model=None, now=None, rng=None,
           pressed_prob=None, explain=False, write_log=True, viewer_log=None, purpose=None):
    """按话题想起：用「这句 + 前两句」去搜。返回 {"mode","items":[…],"pressed":{…}|None,"lines":[…]}。
    purpose="heart"：心翻旧事（范围按人，见 _heart_recall）；不看 mode / viewer / pressed_prob / write_log，不带压着、不写日志。"""
    brain = brain if isinstance(brain, memindex.Brain) else memindex.get_brain(brain)
    if purpose == "heart":
        cur_h = re.sub(r"\s+", " ", str(query or "")).strip()
        prevs_h = [p for p in (re.sub(r"\s+", " ", str(x or "")).strip() for x in (prev or [])) if p][-2:]
        return _heart_recall(brain, cur_h, prevs_h, k, model, now if now is not None else time.time(), explain)
    mode = "group" if str(mode or "").lower() in ("group", "群", "群聊") else "private"
    rule = dict(RULES[mode])
    if k:
        rule["k"] = max(1, min(5, int(k)))
    now = now if now is not None else time.time()
    rng = rng or random
    cur = re.sub(r"\s+", " ", str(query or "")).strip()
    prevs = [re.sub(r"\s+", " ", str(x or "")).strip() for x in (prev or [])]
    prevs = [x for x in prevs if x][-2:]
    empty = {"mode": mode, "items": [], "pressed": None, "lines": []}
    if not cur or not brain.db.exists():
        return empty
    corpus = load_corpus(brain.db)
    if not corpus.n:
        return empty
    if model is None:
        from fastembed import TextEmbedding
        model = TextEmbedding(memindex.MODEL)
    topic_grams = set()
    for t in [cur] + prevs:
        topic_grams |= grams(t)
    win = time_window(cur, now)   # 2026-11-11 话里点了「昨天上午」这种时段
    topic_weak = sum(corpus.idf(g) for g in topic_grams) < TOPIC_MIN * corpus.scale
    if topic_weak and not win:
        return empty            # 「好的」「哈哈哈」「晚安」这种，没有话题可想（点了时段的除外：「昨天上午呢」）
    # 时段对得上就放过门槛：只在私聊、点了具体哪一段（上午 / 晚上……）或者这句光问时间（「昨天呢」）的时候；
    # 「昨天我去打球了」这种整天 + 有话题的，只加分不放宽，免得一提昨天就把昨天的事全翻出来
    only_time = bool(win) and _only_time(cur)   # 「昨天上午我们干嘛了」：问的就是那段时间
    when_pass = mode == "private" and bool(win) and (bool(win["period"]) or only_time)
    # 点了时段时，「昨天上午」这几个字不算话题（不然会去配聊天记录里写着「今天上午」的话），只拿剩下的去配；时段交给 apply_when
    topic = strip_time(cur) if win else cur
    texts = [x for x in [topic] + ([" ".join(prevs + [topic]).strip()] if prevs else []) if x]
    sims = _query_sims(corpus, model, texts) if texts else None
    parts = [(PART_WEIGHTS[0], topic)] + [(PART_WEIGHTS[1 + j], p) for j, p in enumerate(reversed(prevs))]
    hits = drop_retired(corpus, brain, rank(corpus, brain, parts, sims, now=now, demote=load_demote(brain)))
    hits = apply_strength(corpus, brain, hits, now=now)
    hits = apply_when(hits, win)
    viewer_safe = memindex.key_safe(viewer) if viewer else ""
    owner_key = owner_key_of(brain)
    good = []
    friend_blocked = 0
    growth_seen = False   # 2026-10-30 老大：成长要不知不觉——一次叫醒最多想起一条成长札记，免得她总在复习自己
    for h in hits:
        if h["score"] < rule["min_score"]:
            if not when_pass:
                break
            if not h.get("when_in"):
                continue        # 放宽时段时往下找：分数够不上门槛、但就在那段时间里的照样算
        if only_time and not (h.get("when_in") or h.get("when_bonus")):
            continue            # 光问时间的：那段时间以外的不想起（「干嘛了」这种虚词别去配群里的闲话）
        if not passes_gate(h, rule) and not (when_pass and h.get("when_in")):
            continue            # 私聊里点了时段、这件事就在那段时间里（有准确几点）：话题不沾边也算想起
        if _excluded_for_recall(h, cur, now, viewer_log):
            continue
        if friend_dm_of(brain, h["kind"], h["source"], h.get("meta")) and not _friend_allowed(viewer, viewer_safe, viewer_log, owner_key, h["source"], h.get("meta")):
            friend_blocked += 1
            continue
        if "成长札记" in str(h.get("label") or ""):
            if growth_seen:
                continue
            growth_seen = True
        good.append(h)
    picked = dedup(corpus, good, rule["k"])
    if write_log:
        _state_shadow(brain, corpus, good, rule, picked, now)
    items, lines = [], []
    for h in picked:
        line, private = _line_of(h, viewer_safe, viewer_log)
        lines.append(line)
        it = {"id": h["id"], "th": h["th"], "score": round(h["score"], 4), "label": h["label"], "kind": h["kind"],
              "source": h["source"], "private": private, "ageDays": h["age_days"], "text": clip((h.get("meta") or {}).get("brief") or h["text"], 170),
              "line": line}
        if explain:
            it["why"] = {k_: round(h[k_], 3) for k_ in ("kw", "cos", "sem", "imp", "fresh", "graph")}
            it["why"]["demoted"] = h["demoted"]
            if h.get("when_bonus"):
                it["why"]["when"] = round(h["when_bonus"], 3)
        items.append(it)
    pressed = None
    if mode == "private" and (pressed_prob is None or pressed_prob > 0):
        qg = set()
        for _w, t in parts:
            qg |= grams(t)
        in_picked = {(h.get("meta") or {}).get("epId"): n for n, h in enumerate(picked)}
        pk = _pressed_pick(brain, corpus, qg, sims, len(cur), now, rng, PRESSED_PROB if pressed_prob is None else pressed_prob,
                           allowed=lambda stem: _friend_allowed(viewer, viewer_safe, viewer_log, owner_key, "", {"file": stem}))
        if pk and pk["item"]["id"] in in_picked:
            # 话题直接就扯到了这件压着的事，它已经在平常的两条里了：不另加一条，只在那一条后面注明
            n = in_picked[pk["item"]["id"]]
            items[n]["line"] += "（这件事你一直压着）"
            items[n]["pressed"] = True
            lines[n] = items[n]["line"]
            pk = None
        if pk:
            it = pk["item"]
            private = str(it.get("file", "")).startswith(("private_", "douyin_")) and str(it.get("file")) != viewer_safe
            when = when_text(float(it.get("at") or 0) / 1000.0, now, timed=True) if it.get("at") else ago_text(None)
            felt = f"；你写下的感觉：{clip(it.get('felt'), 60)}" if it.get("felt") else ""
            line = f"· 这件事你一直压着：{clip(it.get('text'), 130)}{felt}（出处：瞬间 · {it.get('place') or '某处'}，{when}）" + ("（私聊里的）" if private else "")
            pressed = {"id": it["id"], "line": line, "private": private, "place": it.get("place") or "", "ageText": when}
            lines.append(line)
    result = {"mode": mode, "items": items, "pressed": pressed, "lines": lines}
    if write_log and (items or pressed or friend_blocked):
        try:
            entry = {
                "at": int(now * 1000), "mode": mode, "q": mask_digits(cur)[:60],
                "session": log_session(viewer, owner_key),   # 2026-11-06 记#9：哪个会话想起的（不带号码）
                "picks": [{"id": h["id"], "th": h["th"], "label": h["label"], "score": round(h["score"], 3), "preview": clip(h["text"], 60)} for h in picked]
                         + ([{"id": "pressed:" + pressed["id"], "epId": pressed["id"], "pressed": True, "label": "压着", "preview": clip((pk or {}).get("item", {}).get("text"), 60)}] if pressed else []),
            }
            if friend_blocked:
                entry["friendBlocked"] = friend_blocked      # 记#1：这次拦下了几段抖音朋友的私信（不记内容）
            _append_log(brain, entry)
        except OSError:
            pass
    return result


# ───────────────────────────── 记错了 → 降权 ─────────────────────────────

def demote_last(brain, max_age_min=30, reason="老大说记错了", now=None):
    """从 recall-log 取最近一次想起的条目（不超过 max_age_min 分钟），写进降权表。压着的事不降权（那不是在说某个事实）。
    返回 {"demoted":[{label, preview}], "reason"}；最近没想起过什么就是空。"""
    brain = brain if isinstance(brain, memindex.Brain) else memindex.get_brain(brain)
    now = now if now is not None else time.time()
    last = None
    for e in reversed(_recent_log(brain, 100)):
        picks = [p for p in e.get("picks", []) if not p.get("pressed")]
        if picks:
            last = e
            break
    if last is None or now * 1000 - float(last.get("at") or 0) > max_age_min * 60 * 1000:
        return {"demoted": [], "note": "最近没有想起过什么"}
    return demote_picks(brain, last["picks"], reason, now)


def demote_picks(brain, picks, reason="记错了", now=None):
    now = now if now is not None else time.time()
    j = _read_json(brain.demote, {})
    items = [x for x in (j.get("items") or []) if isinstance(x, dict)] if isinstance(j, dict) else []
    by_th = {x["th"]: x for x in items if x.get("th")}
    done = []
    for p in picks:
        if p.get("pressed") or not p.get("th"):
            continue
        cur = by_th.get(p["th"])
        if cur is None:
            cur = {"th": p["th"], "id": p.get("id", ""), "label": p.get("label", ""), "preview": p.get("preview", ""), "n": 0}
            items.append(cur)
            by_th[p["th"]] = cur
        cur["n"] = int(cur.get("n") or 0) + 1
        cur["at"] = int(now * 1000)
        cur["reason"] = reason
        done.append({"label": cur["label"], "preview": cur["preview"]})
    if done:
        _write_json_atomic(brain.demote, {"version": 1, "items": items[-200:]})
    return {"demoted": done}


# ───────────────────────────── 睡前整理建议（只列，不动）─────────────────────────────

TIDY_KINDS = {"身份", "长期", "人", "笔记", "最近"}
PROMISE_SRC = re.compile(r"答应|约定|待办|便签|计划|提醒")
DONE_RE = re.compile(r"已完成|做完了?|搞定|办完|办了|已经(做|办|完成)|✅|✓|已兑现|兑现了|取消了")
DATE_RES = (
    re.compile(r"(20\d{2})[-/.年](\d{1,2})[-/.月](\d{1,2})"),
    re.compile(r"(?<!\d)(\d{1,2})月(\d{1,2})[日号]?"),
    re.compile(r"(?<!\d)(\d{1,2})[/.](\d{1,2})(?!\d)"),
)
DEADLINE_CUE = re.compile(r"(到|在|于|等到|截止|截至|约在|定在|约好|最迟)\s*$|^\s*(之前|前|截止|为止|交|见面|考试|演出|开始|上线|比赛|生日)")
RELATIVE = (("后天", 2), ("明天", 1), ("明晚", 1), ("今晚", 0), ("今天", 0))
ANTONYMS = (("喜欢", "讨厌"), ("爱", "恨"), ("开心", "难过"), ("同意", "反对"), ("相信", "怀疑"), ("答应", "拒绝"), ("早", "晚"))
NEG_RE = re.compile(r"不|没|别|无|未|非|勿|莫")


def _today_bj(brain, now):
    return memindex.datetime.fromtimestamp(now - memindex.clock_skew_ms(brain) / 1000.0, tz=memindex.BJ).date()


def _dates_in(text, year):
    """文本里所有日期，返回 [(date, 起止位置)]。"""
    import datetime as _dt
    found = []
    for pat in DATE_RES:
        for m in pat.finditer(text):
            g = m.groups()
            try:
                if len(g) == 3:
                    d = _dt.date(int(g[0]), int(g[1]), int(g[2]))
                else:
                    d = _dt.date(year, int(g[0]), int(g[1]))
            except ValueError:
                continue
            if not any(s <= m.start() < e for _d, s, e in found):
                found.append((d, m.start(), m.end()))
    return sorted(found, key=lambda x: x[1])


def deadline_of(text, entry_date, year):
    """一句约定里的「到期日」：① 日期前后有「到 / 之前 / 截止」这类字；② 「明天 / 后天 / 今晚」按这句话写下的日期推；③ 「周末 / 下周」。
    认不出返回 (None, '')。"""
    import datetime as _dt
    ds = _dates_in(text, year)
    for d, s, e in ds:
        if DEADLINE_CUE.search(text[max(0, s - 6):s]) or DEADLINE_CUE.search(text[e:e + 6]):
            return d, f"写的是「{text[max(0, s - 2):e + 2].strip()}」"
    base = entry_date or (ds[0][0] if ds else None)
    if base is None:
        return None, ""
    for word, plus in RELATIVE:
        if word in text:
            return base + _dt.timedelta(days=plus), f"写的是「{word}」（那句话是 {base.month}月{base.day}日写的）"
    if re.search(r"周末|这周末|本周末", text):
        return base + _dt.timedelta(days=(6 - base.weekday()) % 7), f"写的是「周末」（那句话是 {base.month}月{base.day}日写的）"
    if "下周" in text:
        return base + _dt.timedelta(days=13 - base.weekday()), f"写的是「下周」（那句话是 {base.month}月{base.day}日写的）"
    return None, ""


def _tidy_entries(brain):
    """整理建议要看的条目：身份 / 长期 / 人 / 笔记 / 最近 里的 md，一行（一条）一个。日记和碎碎念是流水，不看。"""
    for kind, md, rel in memindex.iter_sources(brain):
        if kind not in TIDY_KINDS:
            continue
        try:
            text = md.read_text(encoding="utf-8-sig")
        except OSError:
            continue
        head = ""
        for line in text.splitlines():
            s = line.strip()
            if not s:
                continue
            if s.startswith("## "):
                head = s[3:].strip()
                continue
            if s.startswith("#"):
                continue
            body = re.sub(r"^[-*>]\s*", "", s)
            if len(body) < 8:
                continue
            yield {"kind": kind, "rel": rel, "head": head, "text": body, "label": rel + (f" · {head}" if head else "")}


def tidy(brain, now=None, max_each=5):
    """睡前整理建议：列出本子里重复的段落、过期的约定、互相矛盾的句子。只列，不改任何东西，留不留、改不改她定。
    不用模型、不用索引：直接读本子，按条（一行一条）比词重合。"""
    brain = brain if isinstance(brain, memindex.Brain) else memindex.get_brain(brain)
    now = now if now is not None else time.time()
    out = {"duplicates": [], "expired": [], "conflicts": []}
    today = _today_bj(brain, now)
    entries = list(_tidy_entries(brain))
    gs = [grams(e["text"]) for e in entries]
    seen_dup = set()
    seen_pair = set()
    for i in range(len(entries)):
        for j in range(i + 1, len(entries)):
            a, b = entries[i], entries[j]
            if a["text"] == b["text"] and a["label"] == b["label"]:
                continue
            ov = overlap(gs[i], gs[j])
            if ov >= 0.75 or a["text"] == b["text"]:
                if len(out["duplicates"]) < max_each and i not in seen_dup and j not in seen_dup:
                    out["duplicates"].append({"a": {"label": a["label"], "text": clip(a["text"], 110)}, "b": {"label": b["label"], "text": clip(b["text"], 110)},
                                              "note": "这两段说的差不多，可以留一段，也可以都留着"})
                    seen_dup.update((i, j))
                continue
            if len(out["conflicts"]) >= max_each or (i, j) in seen_pair:
                continue
            why = _conflict_reason(a["text"], b["text"], ov) if (len(a["text"]) <= 200 and len(b["text"]) <= 200) else ""
            if why:
                out["conflicts"].append({"a": {"label": a["label"], "text": clip(a["text"], 110)}, "b": {"label": b["label"], "text": clip(b["text"], 110)},
                                         "note": f"这两句好像对不上（{why}），可以看看哪句是现在的样子"})
                seen_pair.add((i, j))
    # ② 过期的约定
    year = today.year
    for e in entries:
        if not PROMISE_SRC.search(e["rel"] + e["head"]) or DONE_RE.search(e["text"]):
            continue
        ds = _dates_in(f"{e['head']} {e['text']}", year)
        entry_date = ds[0][0] if ds else None
        dl, why = deadline_of(e["text"], entry_date, year)
        if dl is not None and (today - dl).days >= 1:
            out["expired"].append({"a": {"label": e["label"], "text": clip(e["text"], 110)},
                                   "note": f"{why}，那是 {dl.month}月{dl.day}日，已经过去 {(today - dl).days} 天了；做完了可以划掉，没做可以重新约个时间"})
            if len(out["expired"]) >= max_each:
                break
    total = sum(len(v) for v in out.values())
    return {**out, "total": total, "text": _tidy_text(out)}


def _conflict_reason(a, b, ov):
    """两条话题很像的话，看看是不是一句肯定一句否定、一句说「喜欢」一句说「讨厌」，或者数字对不上。认不出返回 ''。"""
    ga, gb = grams(a), grams(b)
    jacc = len(ga & gb) / max(1, len(ga | gb))
    if jacc < 0.3:
        return ""
    if bool(NEG_RE.search(a)) != bool(NEG_RE.search(b)):
        return "一句是肯定、一句是否定"
    for x, y in ANTONYMS:
        if (x in a and y in b and y not in a and x not in b) or (y in a and x in b and x not in a and y not in b):
            return f"一句说「{x}」、一句说「{y}」"
    da, db = re.findall(r"\d+(?:[:：]\d+)?", a), re.findall(r"\d+(?:[:：]\d+)?", b)
    if da and db and set(da) != set(db) and jacc >= 0.5:
        return "数字不一样"
    return ""


def _tidy_text(t):
    if not (t["duplicates"] or t["expired"] or t["conflicts"]):
        return ""
    lines = ["【睡前整理的小建议】（只是帮你列出来，留不留、改不改都你定；不想理它也行）"]
    n = 0
    for title, key in (("本子里重复的", "duplicates"), ("可能过期的约定", "expired"), ("可能对不上的", "conflicts")):
        for it in t[key]:
            n += 1
            if it.get("b"):
                lines.append(f"{n}. {title}：「{it['a']['text']}」（{it['a']['label']}）和「{it['b']['text']}」（{it['b']['label']}）。{it['note']}。")
            else:
                lines.append(f"{n}. {title}：「{it['a']['text']}」（{it['a']['label']}）。{it['note']}。")
    return "\n".join(lines)
