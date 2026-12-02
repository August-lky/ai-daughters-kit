"""
见闻整理（2026-10-30 老大批：感悟要能学进去）。睡着时跟睡眠回放一起做的一步，但**这一步是真写**。

为什么要有它：她们随便逛、刷抖音、读谱留下的印象存在 jsonl 里，想起（检索）只认 .md，所以这些印象一过 24 小时就谁也想不起来了。
这里每晚把当天「有感受、有话说」的那些，**用她当时自己写的原话**（不改写、不总结、不调模型）整理成一个 .md，
放进她脑子的 日子/见闻/<日期>.md：日子层本来就会进索引，之后聊到相关的话题就能被想起来。

和 sleep.py 的区别：sleep.py 是影子（只写 .索引/ 下的东西，dryRun 只能是 true）；这里写的是她脑子里的真文件，
所以单独一个接口 POST /digest-day（默认开；config.json 里 digest.enabled=false 由调用方自己不去调它）。
新增 / 重写的只有 日子/见闻/ 下的当天那一份，不碰别的任何文件。

来源（来源文件不存在就跳过）：
  小鲸鱼：state/explore-impressions.jsonl（随便逛）、抖音插件 video-impressions.jsonl（刷抖音）、state/heard-music.jsonl 里 who=fish（读谱）
  姐姐：  脑子/日子/逛过的.jsonl（随便逛）、state/heard-music.jsonl 里 who=sister（读谱）
挑法（别拿 liked 当依据：它 94% 都是 true）：
  · 随便逛：感想写满 40 字以上，或者她带了想跟老大说的话（tell，只用来加分，不抄进来）；同一个链接只留最后一次的感想；不收「自己写的」（作品不进回忆）
  · 刷抖音：分享过、留过言，或者同一条停过 2 次以上；用她当时写的「为什么」（reason）原话；作者名和 #话题 不抄
  · 读谱：每天留最近一次，写哪首、从哪里听的和耳朵算出来的第一句（那一句是程序按数字算的，不是她写的，文件里会标明）
  · 每天最多 6 条（随便逛 ≤4、抖音 ≤3、读谱 ≤1），每条她自己的话最多 180 字（超了截断，不改写），整份最多 1800 字
  · 分享出去的（发在私聊里的）标「（私聊）」；index.py 会把这样的块标成私聊来源，在别处想起来时会注明「（私聊里的）」
「当天」= 北京时间早上 6 点到次日早上 6 点（夜里两点的算前一天，跟睡眠回放一致）。同一天重复跑只重写当天那一份，内容没变就不动文件。
文件里「# ↓ 下面是你自己加的」那一行之后的字，是她自己补的，重写时原样保留。
"""
import json
import os
import re
import threading
from datetime import datetime, timedelta
from pathlib import Path

import index as memindex

VERSION = 1
DAY_START_HOUR = 6                  # 一天从北京时间早上 6 点算起
MAX_PER_DAY = 6
CAP = {"explore": 4, "douyin": 3, "heard": 1}
IMPRESSION_MIN = 40                 # 感想少于这么多字，又没有想跟老大说的话，就不算「有话说」
TEXT_CAP = 180                      # 每条她自己的话最多这么多字
FILE_CAP = 1800                     # 整份最多这么多字（不含她自己加的尾巴）
TAG_PRIVATE = memindex.DIGEST_PRIVATE_TAG      # index.py 靠这个标记把块算成私聊来源
TAIL_MARK = "# ↓ 下面是你自己加的，自动整理不会动"
DIGEST_DIR_NAME = "见闻"

KIND_LABEL = {"news": "逛资讯", "bili": "刷B站", "music": "听歌", "anime": "看番剧", "wiki": "翻百科", "space": "看天文图", "deep": "精读"}
HEARD_WHO = {"whale": "fish", "sister": "sister"}

_lock = threading.Lock()
_AT_RE = re.compile(r'"at"\s*:\s*(\d{10,})')


def digest_dir(brain):
    return Path(brain.dir) / "日子" / DIGEST_DIR_NAME


def _clip(text, n):
    t = re.sub(r"\s+", " ", str(text or "")).strip()
    return t if len(t) <= n else t[:n].rstrip() + "…"


def day_of(ms, skew_ms=0.0):
    """机器毫秒 → 这一刻算北京时间的哪一天（早上 6 点之前算前一天）。"""
    dt = datetime.fromtimestamp((float(ms) - float(skew_ms)) / 1000.0, tz=memindex.BJ) - timedelta(hours=DAY_START_HOUR)
    return dt.date().isoformat()


def day_window_ms(day, skew_ms=0.0):
    """某一天（YYYY-MM-DD）对应的机器毫秒区间 [lo, hi)。"""
    y, m, d = (int(x) for x in day.split("-"))
    lo = datetime(y, m, d, DAY_START_HOUR, 0, 0, tzinfo=memindex.BJ)
    hi = lo + timedelta(days=1)
    return lo.timestamp() * 1000.0 + float(skew_ms), hi.timestamp() * 1000.0 + float(skew_ms)


def _read_jsonl(path, lo=None, hi=None):
    """读 jsonl；给了 lo/hi 就先用正则看 at 在不在区间里，不在的不用解析（抖音的印象文件有 4MB）。"""
    out = []
    try:
        with open(path, "r", encoding="utf-8-sig", errors="replace") as f:
            for line in f:
                line = line.strip()
                if not line:
                    continue
                if lo is not None:
                    m = _AT_RE.search(line[:120])
                    if m and not (lo <= float(m.group(1)) < hi):
                        continue
                try:
                    j = json.loads(line)
                except ValueError:
                    continue
                if isinstance(j, dict):
                    out.append(j)
    except OSError:
        pass
    return out


def _ms_of(v):
    """at 可能是毫秒数，也可能是 ISO 字符串（读谱记录）。"""
    if isinstance(v, (int, float)):
        return float(v)
    try:
        return datetime.fromisoformat(str(v).replace("Z", "+00:00")).timestamp() * 1000.0
    except ValueError:
        return 0.0


def _hhmm(ms, skew_ms):
    return memindex.bj_label(ms, skew_ms, "%H:%M")


def _clean_title(title):
    """抖音的标题常是「@作者· 3天前 …… #话题 #话题」：作者名和话题标签不抄。"""
    t = re.sub(r"^\s*@\S+?[·•]\s*", "", str(title or ""))
    t = re.sub(r"(展开)?汽水音乐[:：].*$", "", t)         # 要先去掉：它紧跟在话题标签后面，不然会被标签那条规则连带吞掉一半
    t = re.sub(r"#\S+", "", t)
    return _clip(t, 30)


def douyin_impressions_file(brain):
    return Path(brain.dsh) / "profiles" / "tauri" / "node_modules" / "dsh-douyin-browser-local" / "state" / "video-impressions.jsonl"


def heard_music_file(brain):
    return Path(brain.root) / "state" / "heard-music.jsonl"


def explore_file(brain):
    if brain.id == "sister":
        return Path(brain.dir) / "日子" / "逛过的.jsonl"
    return Path(brain.root) / "state" / "explore-impressions.jsonl"


# ───────────────────────────── 三类来源 → 候选条目 ─────────────────────────────

def explore_candidates(brain, lo, hi, skew_ms):
    rows = _read_jsonl(explore_file(brain))            # 同一个链接的几行要先合并，所以先不按时间筛
    merged = {}
    for r in rows:
        k = r.get("url") or f"{r.get('kind')}:{r.get('title')}:{r.get('at')}"
        old = merged.get(k)
        if old:
            r = {**old, **r, "impression": r.get("impression") or old.get("impression"), "tell": r.get("tell") or old.get("tell"),
                 "topics": r.get("topics") or old.get("topics")}
        merged[k] = r
    out = []
    for r in merged.values():
        at = _ms_of(r.get("at"))
        if not (lo <= at < hi) or r.get("kind") == "write":
            continue
        imp = str(r.get("impression") or "").strip()
        tell = str(r.get("tell") or "").strip()
        if not imp or not (len(imp) >= IMPRESSION_MIN or tell):
            continue
        topics = [str(t).strip() for t in (r.get("topics") or []) if str(t).strip()][:3]
        label = KIND_LABEL.get(r.get("kind"), "随便逛")
        text = f"{_hhmm(at, skew_ms)} {label} 《{_clip(r.get('title'), 30)}》：{_clip(imp, TEXT_CAP)}"
        if topics:
            text += f"（话题：{'、'.join(topics)}）"
        score = (3 if tell else 0) + (1 if len(imp) >= 100 else 0) + (1 if topics else 0)
        out.append({"src": "explore", "at": at, "score": score, "private": bool(r.get("private")), "text": text})
    return out


def douyin_candidates(brain, lo, hi, skew_ms):
    if brain.id != "whale":
        return []                                   # 刷抖音是小鲸鱼的事（姐姐不刷抖音）
    rows = _read_jsonl(douyin_impressions_file(brain), lo, hi)
    by_video = {}
    for r in rows:
        at = _ms_of(r.get("at"))
        vid = r.get("videoId")
        if not vid or not (lo <= at < hi):
            continue
        by_video.setdefault(vid, []).append(r)
    rank = {"share": 3, "comment": 2, "stay": 1}
    out = []
    for vid, rs in by_video.items():
        shared = any(r.get("action") == "share" for r in rs)
        commented = any(r.get("action") == "comment" for r in rs)
        stays = sum(1 for r in rs if r.get("action") == "stay")
        if not (shared or commented or stays >= 2):
            continue
        # 她当时写的「为什么」（reason）是她自己的话；reflection 多半在描述画面，不用
        best = None
        for r in sorted(rs, key=lambda x: (rank.get(x.get("action"), 0), _ms_of(x.get("at")))):
            if str(r.get("reason") or "").strip() and rank.get(r.get("action"), 0):
                best = r
        if not best:
            continue
        reason = str(best.get("reason")).strip()
        if len(reason) < 20:
            continue
        at = max(_ms_of(r.get("at")) for r in rs)
        topics = []
        for r in rs:
            for t in r.get("topics") or []:
                t = (t if isinstance(t, str) else (t or {}).get("topic") or "").strip()
                if t and t not in topics:
                    topics.append(t)
        mark = "（分享过）" if shared else ("（留过言）" if commented else "")
        text = f"{_hhmm(at, skew_ms)} 刷抖音{mark} 《{_clean_title(best.get('title'))}》：{_clip(reason, TEXT_CAP)}"
        if topics[:3]:
            text += f"（话题：{'、'.join(topics[:3])}）"
        score = (10 if shared else 0) + (5 if commented else 0) + min(stays, 4)
        out.append({"src": "douyin", "at": at, "score": score, "private": shared, "text": text})
    return out


def heard_candidates(brain, lo, hi, skew_ms):
    who = HEARD_WHO.get(brain.id)
    best = None
    for r in _read_jsonl(heard_music_file(brain)):
        at = _ms_of(r.get("at"))
        if r.get("who") != who or not r.get("title") or not (lo <= at < hi):
            continue
        if best is None or at > best[0]:
            best = (at, r)
    if not best:
        return []
    at, r = best
    start = int(float(r.get("start") or 0))
    facts = r.get("facts") or []
    first = _clip(facts[0], 70) if facts and isinstance(facts[0], str) else ""
    text = f"{_hhmm(at, skew_ms)} 读谱 《{_clip(r.get('title'), 30)}》（从 {start // 60}:{start % 60:02d} 起听了 {int(float(r.get('seconds') or 0))} 秒）"
    if first:
        text += f"：{first}（这一句是耳朵按数字算的，不是我写的）"
    return [{"src": "heard", "at": at, "score": 1, "private": False, "text": text}]


# ───────────────────────────── 挑、拼、写 ─────────────────────────────

def pick(cands):
    """每类有名额（CAP），总共不超过 MAX_PER_DAY。每类先各留分最高的一条（读谱一天就一条，不能被别的挤掉），
    剩下的名额按分数高、时间晚的先给。"""
    by_src = {src: sorted((c for c in cands if c["src"] == src), key=lambda c: (-c["score"], -c["at"]))[:cap] for src, cap in CAP.items()}
    chosen = [mine[0] for mine in by_src.values() if mine]
    rest = sorted((c for mine in by_src.values() for c in mine[1:]), key=lambda c: (-c["score"], -c["at"]))
    chosen += rest[:max(0, MAX_PER_DAY - len(chosen))]
    chosen = chosen[:MAX_PER_DAY]
    chosen.sort(key=lambda c: c["at"])
    return chosen


def render(day, picked, tail=""):
    """生成 .md 的内容。以 # 开头的行不会进索引（index.py 的 chunk_text 跳过它们）。"""
    lines = [f"# 见闻 {day}",
             "# 睡着时从当天随便逛、刷抖音、读谱留下的印象里挑出来的，都是当时自己写的原话（没改写）；想补一句、想划掉都可以。",
             "", f"## {day}", ""]
    used = 0
    for c in picked:
        entry = f"- {c['text']}{TAG_PRIVATE if c['private'] else ''}"
        if used + len(entry) > FILE_CAP and used:
            break
        lines.append(entry)
        used += len(entry)
    lines += ["", TAIL_MARK, ""]
    body = "\n".join(lines)
    return body + (tail if tail else "")


def _tail_of(old_text):
    i = old_text.find(TAIL_MARK)
    if i < 0:
        return ""
    rest = old_text[i + len(TAIL_MARK):]
    return rest[1:] if rest.startswith("\n") else rest


def _write_atomic(path, text):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + f".tmp{os.getpid()}")
    with open(tmp, "w", encoding="utf-8", newline="\n") as f:
        f.write(text)
    os.replace(tmp, path)


def digest_one_day(brain, day, skew_ms, write=True):
    lo, hi = day_window_ms(day, skew_ms)
    cands = explore_candidates(brain, lo, hi, skew_ms) + douyin_candidates(brain, lo, hi, skew_ms) + heard_candidates(brain, lo, hi, skew_ms)
    picked = pick(cands)
    rep = {"day": day, "candidates": len(cands), "entries": len(picked), "file": f"日子/{DIGEST_DIR_NAME}/{day}.md",
           "private": sum(1 for c in picked if c["private"]), "written": False, "unchanged": False}
    if not picked:
        return rep                                   # 这天没有可整理的：不建文件，也不动已有的
    path = digest_dir(brain) / f"{day}.md"
    old = ""
    try:
        old = path.read_text(encoding="utf-8-sig")
    except OSError:
        pass
    text = render(day, picked, _tail_of(old))
    rep["chars"] = len(text)
    if old.replace("\r\n", "\n") == text:
        rep["unchanged"] = True
        return rep
    if write:
        _write_atomic(path, text)
        rep["written"] = True
    return rep


def digest_day(brain, day=None, now=None, days=2, write=True):
    """整理最近 days 天（默认当天和前一天：睡得晚的话，上一觉之后又逛的会补进来）。返回报告。"""
    import time
    brain = brain if isinstance(brain, memindex.Brain) else memindex.get_brain(brain)
    now = now if now is not None else time.time()
    skew = memindex.clock_skew_ms(brain)
    last = day or day_of(now * 1000.0, skew)
    y, m, d = (int(x) for x in last.split("-"))
    base = datetime(y, m, d).date()
    want = [(base - timedelta(days=i)).isoformat() for i in range(max(1, min(7, int(days or 1))))]
    with _lock:
        reps = [digest_one_day(brain, dd, skew, write=write) for dd in reversed(want)]
    return {"ok": True, "brain": brain.id, "version": VERSION, "days": reps,
            "written": sum(1 for r in reps if r["written"]), "entries": sum(r["entries"] for r in reps)}


def _cli():
    import argparse
    ap = argparse.ArgumentParser(description="见闻整理（真写 日子/见闻/）")
    ap.add_argument("--brain", default="whale")
    ap.add_argument("--day")
    ap.add_argument("--days", type=int, default=2)
    ap.add_argument("--dry", action="store_true", help="只算不写")
    a = ap.parse_args()
    print(json.dumps(digest_day(a.brain, day=a.day, days=a.days, write=not a.dry), ensure_ascii=False, indent=2))


if __name__ == "__main__":
    _cli()
