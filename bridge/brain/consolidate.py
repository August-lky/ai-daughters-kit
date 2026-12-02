"""
睡着时整合记忆（2026-11-26 老大：「应该是淡化，应该是整合，就像压缩上下文那样」）。

像压缩上下文：细节退出去，概括留下来。
  · 淡化名单照 sleep.py 的规则（强度 < 0.20、30 天没加固、重要度不高、不是压着的事、身份/便签/工具集不碰），
    里面她真用上过的一条也不进（用上了会加固，本来就不在名单里）。
  · 名单里的聊天原话：
      - 已经被每晚的 L1 经历概括过的（经历的出处行落在这块里）→ 直接退出想起，经历留着当概括；
      - 没被概括过的 → 按文件（一天一处）交给 src/memory-consolidate.js 让模型写一段概括，存进 <脑子>/日子/整合/<月>.md，
        概括存下之后这一处的原段落再退出。
  · 抖音朋友私下说的文件（聊天记录/…-抖音某某，不是老爹的）不整合、不退出：规矩是那些只在老爹私聊里想得起来，概括会绕过这条。
  · 日子（碎碎念 / 日记）在名单里的：不改，她自己写的话留着（只靠强度往后排）。
退出 = 记进 .索引/已整合.json（按文字指纹 th），recall.py 想起和她自己搜都跳过这些块。聊天记录文件本身一个字不动，
qq_chat_log 照样翻得到原话。撤销：删掉 .索引/已整合.json，或 config.json 的 sleepConsolidate.apply=false（Node 那边就不再整合）。

用法（Node 调，stdout 一个 JSON）：
  python consolidate.py plan --brain whale [--max-files 8]
  python consolidate.py retire --brain whale        # stdin：{"ths":[…], "why":"…"}
"""
import json
import sys
import time
from collections import defaultdict
from pathlib import Path

import index as memindex
import sleep as brain_sleep

RETIRED_NAME = "已整合.json"
FRIEND_PREFIX = "抖音"


def retired_file(brain):
    return brain.index_dir / RETIRED_NAME


def load_retired(brain):
    try:
        j = json.loads(retired_file(brain).read_text(encoding="utf-8"))
        return j.get("items") or {}
    except (OSError, ValueError):
        return {}


def _chat_dir(brain):
    # 聊天记录在脑子外面：妹妹 家/小鲸鱼/聊天记录，姐姐 sister/聊天记录（brains.json 的 home 往上找）
    for cand in (Path(brain.home).parent / "聊天记录", Path(brain.home) / "聊天记录", Path(brain.dir).parent / "聊天记录"):
        if cand.is_dir():
            return cand
    return None


def _is_friend(stem):
    tail = stem.split("-", 3)[-1] if stem.count("-") >= 3 else ""
    return tail.startswith(FRIEND_PREFIX) and tail != "抖音老大"


def _exp_refs(brain):
    refs = defaultdict(set)
    log = Path(brain.dir) / "经历" / "经历.jsonl"
    try:
        lines = log.read_text(encoding="utf-8").splitlines()
    except OSError:
        return refs
    for line in lines:
        try:
            item = (json.loads(line).get("item") or {})
        except ValueError:
            continue
        for rf in item.get("refs") or []:
            f = str(rf.get("file") or "")
            if "聊天记录/" in f:
                refs[f.split("聊天记录/")[-1].removesuffix(".md")].add(int(rf.get("line") or 0))
    return refs


def plan(brain, max_files=8):
    ctx = brain_sleep.make_context(brain)
    corpus, view, rows = ctx["corpus"], ctx["view"], ctx["corpus"].rows
    done = load_retired(brain)
    quiet_ms = (ctx["until"] - brain_sleep.FADE_QUIET_DAYS * 86400) * 1000
    refs = _exp_refs(brain)
    chat_dir = _chat_dir(brain)
    lines_cache = {}

    def lines_of(stem):
        if stem not in lines_cache:
            p = chat_dir / f"{stem}.md" if chat_dir else None
            lines_cache[stem] = p.read_text(encoding="utf-8").splitlines() if p and p.exists() else []
        return lines_cache[stem]

    covered, groups, skipped_friend = [], defaultdict(lambda: {"ths": [], "texts": []}), 0
    for i, r in enumerate(rows):
        if r["kind"] != "聊天记录" or corpus.ths[i] in done or brain_sleep._protected(r):
            continue
        st = view.of(i)
        if st["demoted"] or st["strength"] >= brain_sleep.FADE_BELOW or brain_sleep.importance_of(r) >= brain_sleep.FADE_IMP_MAX:
            continue
        if (r.get("meta") or {}).get("epId") in ctx["pressed"]:
            continue
        if (st["recalls"] or st["replays"]) and st["lastAt"] >= quiet_ms:
            continue
        stem = str(r["source"]).split("/", 1)[-1]
        if _is_friend(stem):
            skipped_friend += 1
            continue
        text = str(r["text"])
        fl = lines_of(stem)
        first = text.split("\n")[0].strip()
        start = next((k + 1 for k, x in enumerate(fl) if x.strip() == first), 0)
        n = len(text.split("\n"))
        if start and any(start <= ln < start + n for ln in refs.get(stem, ())):
            covered.append({"th": corpus.ths[i], "stem": stem})
        else:
            g = groups[stem]
            g["ths"].append(corpus.ths[i])
            g["texts"].append(text)
            g["private"] = bool(r.get("private"))

    order = sorted(groups.items(), key=lambda kv: kv[0])   # 老的先整合
    return {
        "brain": brain.id, "at": time.time(),
        "covered": covered, "coveredTotal": len(covered),
        "files": [{"stem": s, "private": g.get("private", False), "ths": g["ths"], "texts": g["texts"]} for s, g in order[:max_files]],
        "filesTotal": len(groups), "chunksUncovered": sum(len(g["ths"]) for g in groups.values()),
        "skippedFriend": skipped_friend, "alreadyRetired": len(done),
    }


def retire(brain, ths, why):
    items = load_retired(brain)
    now = time.time()
    for th in ths:
        if th and th not in items:
            items[th] = {"at": now, "why": str(why)[:80]}
    f = retired_file(brain)
    tmp = f.with_suffix(".tmp")
    tmp.write_text(json.dumps({"v": 1, "items": items}, ensure_ascii=False), encoding="utf-8")
    tmp.replace(f)
    return {"ok": True, "retired": len(items)}


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stdin.reconfigure(encoding="utf-8")
    args = sys.argv[1:]
    cmd = args[0] if args else ""
    name = args[args.index("--brain") + 1] if "--brain" in args else "whale"
    brain = memindex.get_brain(name)
    if cmd == "plan":
        mf = int(args[args.index("--max-files") + 1]) if "--max-files" in args else 8
        print(json.dumps(plan(brain, mf), ensure_ascii=False))
    elif cmd == "retire":
        body = json.loads(sys.stdin.read() or "{}")
        print(json.dumps(retire(brain, body.get("ths") or [], body.get("why") or ""), ensure_ascii=False))
    else:
        print(json.dumps({"ok": False, "error": "plan / retire"}))


if __name__ == "__main__":
    main()
