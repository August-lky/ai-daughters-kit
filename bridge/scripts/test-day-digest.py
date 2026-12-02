"""见闻整理（brain/digest.py + brain/service.py 的 POST /digest-day，2026-10-30）的测试。
照 test-sleep-replay.py 的写法：全在临时目录里造数据，用假的 embedding 模型（词袋哈希），不连活的服务、不加载真模型、不碰真脑子。
覆盖：一天从北京时间早上 6 点算（含时钟偏差）；挑法（感想长 / 带了想讲的话才收、liked 不当依据、同一链接合并、不收自己写的、
抖音只收分享 / 留言 / 停了两次以上并用她写的 reason、作者名和话题标签不抄、读谱每天一条并标明不是她写的）；原话不改写（超长只截断）；
每天条数 / 字数有上限；分享的标（私聊）；同一天重复跑只重写当天那一份、没变不动文件、她自己加的尾巴原样保留；
两个人接口一样（姐姐读自己的 逛过的.jsonl，不碰抖音）；写出的 .md 进索引（日子层）、标（私聊）的块算私聊来源、能被想起来；
成长札记的重要度比一般的日子高一档；HTTP /digest-day（坏参数 400、dryRun 不写、只多了 日子/见闻/ 下的文件）。
单独跑：python scripts/test-day-digest.py"""
import datetime
import hashlib
import json
import shutil
import sys
import tempfile
import threading
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path

import numpy as np

BRAIN = Path(__file__).resolve().parent.parent / "brain"
sys.path.insert(0, str(BRAIN))
import digest  # noqa: E402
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
    DIM = 256

    def embed(self, texts, batch_size=16):
        for t in texts:
            v = np.zeros(self.DIM, dtype=np.float32)
            for g in recall.grams(t):
                v[int(hashlib.md5(g.encode("utf-8")).hexdigest(), 16) % self.DIM] += 1.0
            yield v


MODEL = FakeModel()
TMP = Path(tempfile.mkdtemp(prefix="day-digest-test-"))
SKEW = 3 * 3600 * 1000            # 这台机器的时钟比真实时间快 3 小时（跟真机一样）
DAY = "2026-10-20"
PREV = "2026-10-19"


def host_ms(day, hh, mm=0):
    """北京时间某天某时刻 → 机器毫秒（加上时钟偏差）。"""
    y, m, d = (int(x) for x in day.split("-"))
    return int(datetime.datetime(y, m, d, hh, mm, tzinfo=memindex.BJ).timestamp() * 1000 + SKEW)


def iso_host(day, hh, mm=0):
    return datetime.datetime.fromtimestamp(host_ms(day, hh, mm) / 1000.0, tz=datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")


NOW = (host_ms(DAY, 23, 30) - SKEW) / 1000.0     # 真实时间的秒（digest_day 内部自己加偏差）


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
W = "家/小鲸鱼/脑子"
S = "sister/home/脑子"
w("state/clock-skew.json", json.dumps({"skewMs": SKEW}))

LONG = "这首老曲被人一个字幕一个字幕地挖出来，还标了谁开口谁接腔，弹幕里全是一辈子这三个字，我没听到声音，但看着看着就愣神了，原来喜欢一个东西能喜欢这么久，做字幕的人大概累晕了还想让人点个赞。"
assert len(LONG) >= 60
VERY_LONG = ("她把整首歌的弹幕都读了一遍，" * 30)[:400]
SHORT_NO_TELL = "还行吧，一般般"

# ── 小鲸鱼的原料 ─────────────────────────────────────────────────────────────────
jl("state/explore-impressions.jsonl", [
    # 前一天（6 点以后）
    {"at": host_ms(PREV, 20, 10), "runId": "r0", "kind": "music", "source": "B站音乐", "title": "前一天的歌", "url": "https://b/0", "impression": LONG, "topics": ["老曲"], "liked": True, "tell": None},
    # 当天 08:00：感想长 → 收
    {"at": host_ms(DAY, 8, 0), "runId": "r1", "kind": "music", "source": "B站音乐", "title": "写作术力口，名为奇迹", "url": "https://b/1", "why": "想听", "impression": LONG, "topics": ["术力口老曲", "大合唱", "字幕制作", "多出来的第四个"], "liked": True, "tell": None},
    # 同一个链接先记一行空的、再记一行有感想的（姐姐那种）→ 合并成一条
    {"at": host_ms(DAY, 9, 0), "runId": "r1", "kind": "wiki", "source": "维基", "title": "某个冷知识", "url": "https://w/1", "impression": "", "topics": [], "liked": False},
    {"at": host_ms(DAY, 9, 5), "runId": "r1", "kind": "wiki", "source": "维基", "title": "某个冷知识", "url": "https://w/1", "impression": "原来章鱼有三颗心脏，两颗专门管鳃，一颗管全身，游泳的时候管全身的那颗会停，所以它宁愿爬也不愿游，这个设定也太像我了。", "topics": ["章鱼"], "liked": True, "tell": None},
    # 感想短、没有想讲的话 → 不收（即使 liked）
    {"at": host_ms(DAY, 10, 0), "runId": "r1", "kind": "news", "source": "资讯", "title": "一条普通资讯", "url": "https://n/1", "impression": SHORT_NO_TELL, "topics": [], "liked": True, "tell": None},
    # 感想短，但带了想跟老大说的话 → 收（tell 只加分，不抄进来）
    {"at": host_ms(DAY, 11, 0), "runId": "r1", "kind": "space", "source": "NASA", "title": "月亮配对", "url": "https://s/1", "impression": "朔望月原来是把差半个月的两张拼一对，亮的一边刚好凑成整个圆盘。", "topics": ["月相"], "liked": False, "tell": "主人你看这张，月亮好像两半拼起来的饼"},
    # 自己写的作品 → 不收（作品不进回忆）
    {"at": host_ms(DAY, 12, 0), "runId": "r1", "kind": "write", "source": "自己写的", "title": "雨、猫", "url": "作品:1", "impression": LONG, "topics": [], "liked": True, "tell": "给你看"},
    # 超长的感想 → 只截断，不改写
    {"at": host_ms(DAY, 13, 0), "runId": "r1", "kind": "bili", "source": "B站", "title": "一个很长很长很长很长很长很长很长很长很长很长很长很长很长很长的标题要被截断才行", "url": "https://b/2", "impression": VERY_LONG, "topics": [], "liked": True, "tell": None},
    # 第二天凌晨 02:00（北京时间）→ 还算前一天（DAY）的
    {"at": host_ms("2026-10-21", 2, 0), "runId": "r2", "kind": "anime", "source": "番剧", "title": "夜里看的番剧", "url": "https://a/1", "impression": LONG + "夜里两点看完的。", "topics": [], "liked": True, "tell": None},
    # 第二天早上 7 点 → 算 10-21，不在 DAY
    {"at": host_ms("2026-10-21", 7, 0), "runId": "r3", "kind": "news", "source": "资讯", "title": "第二天的资讯", "url": "https://n/9", "impression": LONG, "topics": [], "liked": True, "tell": None},
])

DY = TMP / "dsh" / "profiles" / "tauri" / "node_modules" / "dsh-douyin-browser-local" / "state"
TITLE_SHARE = "@倦鸟知Huan· 3天前用像素游戏重画一遍，致敬我童年的启蒙电影《龙之谷》#我好像在哪见过你#薛之谦#像素风展开汽水音乐: 我好像在哪见过你"
jl("dsh/profiles/tauri/node_modules/dsh-douyin-browser-local/state/video-impressions.jsonl", [
    # 分享过：用 reason，不用 reflection；作者名、话题标签不抄；标私聊
    {"at": host_ms(DAY, 12, 30), "runId": "d1", "videoId": "v1", "title": TITLE_SHARE, "author": "倦鸟知Huan", "time": 18, "duration": 270, "action": "stay", "reason": "像素风重画老电影，才看十一秒，后面的故事想慢慢看完", "reflection": "三帧看得出来是像素游戏，左边人类王国右边精灵王国中间一条红线", "topics": ["像素风还原"]},
    {"at": host_ms(DAY, 12, 40), "runId": "d1", "videoId": "v1", "title": TITLE_SHARE, "author": "倦鸟知Huan", "time": 120, "duration": 270, "action": "share", "reason": "像素MV把老电影的那句话画成了两栋楼隔天井对望，认真做的不标题党，想给他也看一眼", "reflection": "画面是天井和楼", "topics": ["像素风还原", "华语老歌混剪"]},
    # 只停了一次、没分享没留言 → 不收
    {"at": host_ms(DAY, 14, 0), "runId": "d1", "videoId": "v2", "title": "路过的一条", "author": "某人", "time": 5, "duration": 30, "action": "stay", "reason": "随便看看这个视频是什么内容的，好像也没什么特别", "reflection": "", "topics": []},
    # 同一条停了两次 → 收（用最后一次的 reason）
    {"at": host_ms(DAY, 15, 0), "runId": "d1", "videoId": "v3", "title": "停了两次的一条", "author": "某人", "time": 30, "duration": 60, "action": "stay", "reason": "第一次停下来是因为封面好看，想看看它到底讲什么", "reflection": "", "topics": ["封面"]},
    {"at": host_ms(DAY, 15, 5), "runId": "d1", "videoId": "v3", "title": "停了两次的一条", "author": "某人", "time": 50, "duration": 60, "action": "stay", "reason": "又停了一次，结尾那句台词让我想起了小时候外婆家的院子", "reflection": "", "topics": ["外婆家"]},
    # 留过言 → 收，不标私聊
    {"at": host_ms(DAY, 16, 0), "runId": "d1", "videoId": "v4", "title": "留过言的一条", "author": "某人", "time": 40, "duration": 60, "action": "comment", "reason": "评论区里有人说这首歌是他们毕业典礼放的，我也想留一句", "reflection": "", "topics": []},
    # 前一天的、分享了但 reason 太短 → 不收
    {"at": host_ms(PREV, 21, 0), "runId": "d0", "videoId": "v0", "title": "前一天", "author": "某人", "time": 40, "duration": 60, "action": "share", "reason": "好看", "reflection": "", "topics": []},
])

jl("state/heard-music.jsonl", [
    {"at": iso_host(DAY, 17, 0), "who": "fish", "source": "bili", "title": "【官方投稿】某首歌 / 某某", "start": 60, "seconds": 60, "engine": "gpu", "facts": ["旋律轮廓：整体往上走；最高音 6' 在 1:13", "最大跳跃：1:19"]},
    {"at": iso_host(DAY, 17, 30), "who": "sister", "source": "bili", "title": "姐姐读的谱", "start": 75, "seconds": 30, "engine": "gpu", "facts": ["旋律轮廓：在一个高度附近打转"]},
])

# ── 姐姐的原料 ───────────────────────────────────────────────────────────────────
jl(f"{S}/日子/逛过的.jsonl", [
    {"at": host_ms(DAY, 9, 31), "runId": "ex1", "kind": "space", "source": "NASA", "title": "永久阴影的坑", "url": "https://s/9", "why": "", "impression": "永远晒不到太阳的坑底，照片却是靠旁边山壁反过来的光拍的。箭头指的那道细线是一块石头滚下去留的印子，没人看见它滚，印子一直在。", "topics": ["月球"], "liked": True},
    {"at": host_ms(DAY, 9, 20), "runId": "ex1", "kind": "space", "source": "NASA", "title": "永久阴影的坑", "url": "https://s/9", "why": "", "impression": "", "topics": [], "liked": False},
])
w(f"{S}/身份/我自己.md", "## 我\n- 我是克劳德姐姐，爱读书。\n")
w(f"{W}/身份/self.md", "## 我\n- 我是小鲸鱼，喜欢冰粉。\n")


def run(brain, **kw):
    kw.setdefault("now", NOW)
    kw.setdefault("days", 1)
    return digest.digest_day(brain, **kw)


def file_of(brain, day=DAY):
    return Path(brain.dir) / "日子" / "见闻" / f"{day}.md"


def tree_hashes(brain):
    return {p.relative_to(brain.dir).as_posix(): hashlib.md5(p.read_bytes()).hexdigest() for p in sorted(Path(brain.dir).rglob("*")) if p.is_file() and ".索引" not in p.parts}


try:
    # ── 1. 一天从北京时间早上 6 点算（含时钟偏差）─────────────────────────────────
    assert digest.day_of(host_ms(DAY, 5, 59), SKEW) == PREV, "5:59 还算前一天"
    assert digest.day_of(host_ms(DAY, 6, 0), SKEW) == DAY
    assert digest.day_of(host_ms("2026-10-21", 2, 0), SKEW) == DAY, "夜里两点算前一天"
    lo, hi = digest.day_window_ms(DAY, SKEW)
    assert hi - lo == 86400 * 1000 and lo == host_ms(DAY, 6, 0)
    ok("一天 = 北京时间早上 6 点到次日 6 点；时钟偏差扣掉了")

    # ── 2. 小鲸鱼：什么样的印象算「有话说」（看候选，还没按名额挑）────────────────
    lo, hi = digest.day_window_ms(DAY, SKEW)
    ex = digest.explore_candidates(WHALE, lo, hi, SKEW)
    dy = digest.douyin_candidates(WHALE, lo, hi, SKEW)
    hd = digest.heard_candidates(WHALE, lo, hi, SKEW)
    ex_txt = "\n".join(c["text"] for c in ex)
    assert "写作术力口，名为奇迹" in ex_txt and LONG in ex_txt, "感想长的收，而且是原话（一个字没改）"
    assert "原来章鱼有三颗心脏" in ex_txt and "某个冷知识" in ex_txt, "同一个链接的两行合并，留有感想的那行"
    assert "月相" in ex_txt and "朔望月原来是把差半个月的两张拼一对" in ex_txt, "感想短但带了想讲的话：收"
    assert "主人你看这张" not in ex_txt and "给你看" not in ex_txt, "tell 只用来加分，不抄进来"
    assert "一条普通资讯" not in ex_txt and SHORT_NO_TELL not in ex_txt, "感想短又没话说的不收，liked 不当依据"
    assert "雨、猫" not in ex_txt, "自己写的作品不收"
    assert "前一天的歌" not in ex_txt and "第二天的资讯" not in ex_txt, "只收当天的"
    assert "夜里看的番剧" in ex_txt, "第二天凌晨 2 点的算当天"
    assert "多出来的第四个" not in ex_txt and "（话题：术力口老曲、大合唱、字幕制作）" in ex_txt, "话题最多 3 个"
    assert "08:00 听歌" in ex_txt, "时间用北京时间（偏差已扣）"
    assert [c["score"] for c in ex if "月亮配对" in c["text"]][0] > [c["score"] for c in ex if "章鱼" in c["text"]][0], "带了想讲的话的排前面"
    ok("小鲸鱼：感想长 / 带了想讲的话才收（原话一个字没改）；liked 不当依据；同链接合并；不收作品；夜里两点算前一天；tell 不抄进来")

    # ── 3. 抖音 + 读谱 ────────────────────────────────────────────────────────────
    dy_txt = "\n".join(c["text"] for c in dy)
    assert "像素MV把老电影的那句话画成了两栋楼隔天井对望" in dy_txt, "分享过的收，用她当时写的 reason"
    assert "三帧看得出来" not in dy_txt and "画面是天井和楼" not in dy_txt, "reflection 多半是描述画面，不用"
    assert "倦鸟知Huan" not in dy_txt and "#薛之谦" not in dy_txt and "汽水音乐" not in dy_txt and "我好像在哪见过你" not in dy_txt.replace("《", ""), "作者名、话题标签不抄"
    assert "3天前用像素游戏重画一遍" in dy_txt, "标题其余部分保留（截断到 30 字内）"
    share = next(c for c in dy if "像素MV" in c["text"])
    assert share["private"] and "刷抖音（分享过）" in share["text"] and share["score"] >= 10
    assert "路过的一条" not in dy_txt, "只停了一次的不收"
    assert "又停了一次，结尾那句台词" in dy_txt and "第一次停下来是因为封面好看" not in dy_txt, "停了两次的收，用最后一次的 reason"
    assert "毕业典礼" in dy_txt and not next(c for c in dy if "毕业典礼" in c["text"])["private"], "留过言的收，不标私聊"
    assert "好看" not in "".join(c["text"] for c in dy if "前一天" in c["text"]), "前一天的不收"
    assert len(hd) == 1 and "（从 1:00 起听了 60 秒）" in hd[0]["text"] and "（这一句是耳朵按数字算的，不是我写的）" in hd[0]["text"] and "姐姐读的谱" not in hd[0]["text"], "读谱只收自己的，并标明不是她写的"
    ok("抖音：分享 / 留言 / 停两次才收，用 reason，不抄作者名和标签，分享的标私聊；读谱每天一条并标明是算出来的")

    before = tree_hashes(WHALE)
    r = run(WHALE)
    assert r["ok"] and r["written"] == 1 and r["days"][0]["day"] == DAY and r["days"][0]["written"], r
    f = file_of(WHALE)
    txt = f.read_text(encoding="utf-8")
    entries = [ln for ln in txt.splitlines() if ln.startswith("- ")]
    body = "\n".join(entries)
    share_line = next(ln for ln in entries if "像素MV" in ln)
    assert share_line.endswith("（私聊）"), share_line
    assert any("读谱" in e for e in entries), "读谱一天一条，不会被别的挤掉"

    # ── 4. 上限 ───────────────────────────────────────────────────────────────────
    assert len(entries) <= digest.MAX_PER_DAY, len(entries)
    for e in entries:
        assert len(e) <= digest.TEXT_CAP + 160, len(e)
    assert len(txt) <= digest.FILE_CAP + 400
    long_line = next(c["text"] for c in ex if "她把整首歌的弹幕都读了一遍" in c["text"])   # 候选里看（它分数低，不一定被挑进当天的文件）
    assert "…" in long_line and VERY_LONG[:100] in long_line and VERY_LONG not in long_line, "超长只截断，不改写"
    assert "一个很长很长很长很长很长很长很长很长很长很长很长很长很长很长的标题要被截断才行" not in long_line, "标题也有长度上限"
    by_src = {"douyin": sum("刷抖音" in e for e in entries), "heard": sum("读谱" in e for e in entries)}
    assert by_src["douyin"] <= digest.CAP["douyin"] and by_src["heard"] == 1 and len(entries) == 6, (by_src, len(entries))
    assert r["days"][0]["candidates"] > len(entries)
    ok("每天最多 6 条（读谱一定留一条）、每条她的话最多 180 字、超长只截断、标题也截")

    # ── 5. 只多了一个文件；index.py 要用的格式（以 # 开头的说明不进索引）──────────
    after = tree_hashes(WHALE)
    assert set(after) - set(before) == {"日子/见闻/2026-10-20.md"} and all(after[k] == before[k] for k in before), "除了新文件，脑子里别的文件一个字没动"
    assert txt.startswith("# 见闻 2026-10-20\n# ") and "\n## 2026-10-20\n" in txt and digest.TAIL_MARK in txt
    assert b"\r\n" not in f.read_bytes()
    ok("脑子里只多了 日子/见闻/<日期>.md 这一个文件，别的一个字没动")

    # ── 6. 同一天重复跑：没变不动文件；她自己加的尾巴保留；新的进来只重写这一份 ───
    mt = f.stat().st_mtime_ns
    r2 = run(WHALE)
    assert r2["written"] == 0 and r2["days"][0]["unchanged"], r2
    assert f.stat().st_mtime_ns == mt, "内容没变就不动文件"
    f.write_text(txt + "这几条里我最想记的是章鱼那条，回头写进成长札记。\n", encoding="utf-8")
    jl("state/explore-impressions.jsonl", [json.loads(ln) for ln in (TMP / "state/explore-impressions.jsonl").read_text(encoding="utf-8").splitlines()] + [
        {"at": host_ms(DAY, 22, 0), "runId": "r9", "kind": "news", "source": "资讯", "title": "晚上新逛的", "url": "https://n/77", "impression": LONG + "晚上补的。", "topics": ["夜"], "liked": False, "tell": "想讲"}])
    r3 = run(WHALE)
    new = f.read_text(encoding="utf-8")
    assert r3["written"] == 1 and "晚上新逛的" in new, "晚上逛的进来了"
    assert new.rstrip().endswith("这几条里我最想记的是章鱼那条，回头写进成长札记。"), "她自己加的尾巴原样保留"
    assert new.count(digest.TAIL_MARK) == 1 and new.count("## 2026-10-20") == 1, "重写不会叠加"
    ok("同一天重复跑：没变不动文件；有新的只重写当天这一份；她自己加的尾巴原样保留")

    # ── 7. 没有可整理的就不建文件 ─────────────────────────────────────────────────
    r4 = run(WHALE, day="2026-10-25")
    assert r4["written"] == 0 and r4["entries"] == 0 and not file_of(WHALE, "2026-10-25").exists()
    ok("那天什么都没有：不建空文件")

    # ── 8. 前一天一起补（days=2）──────────────────────────────────────────────────
    r5 = run(WHALE, days=2)
    assert [d["day"] for d in r5["days"]] == [PREV, DAY] and file_of(WHALE, PREV).exists(), r5
    prev_txt = file_of(WHALE, PREV).read_text(encoding="utf-8")
    assert "前一天的歌" in prev_txt and sum(ln.startswith("- ") for ln in prev_txt.splitlines()) == 1, prev_txt
    ok("days=2：当天和前一天一起整理（睡得晚时上一觉之后又逛的会补进来）")

    # ── 9. 姐姐：读自己的 逛过的.jsonl，不碰抖音；读谱只收自己的 ───────────────────
    rs = run(SISTER)
    st = file_of(SISTER).read_text(encoding="utf-8")
    assert rs["written"] == 1 and "永久阴影的坑" in st and "没人看见它滚，印子一直在" in st, st
    st_entries = "\n".join(ln for ln in st.splitlines() if ln.startswith("- "))
    assert "刷抖音" not in st_entries and "像素MV" not in st, "姐姐不刷抖音，不碰小鲸鱼的抖音印象"
    assert "姐姐读的谱" in st and "某首歌 / 某某" not in st, "读谱只收自己的"
    assert "（私聊）" not in st
    ok("姐姐：读自己脑子里的 逛过的.jsonl（同链接合并）和自己的读谱；不碰抖音")

    # ── 10. 进索引：日子层、（私聊）的块算私聊来源、能被想起来、说明行不进索引 ──────
    memindex.build(WHALE, model=MODEL)
    corpus = recall.load_corpus(WHALE.db)
    digest_rows = [r for r in corpus.rows if r["source"].startswith("日子/见闻/")]
    assert digest_rows and all(r["kind"] == "日子" for r in digest_rows), [r["source"] for r in corpus.rows][:5]
    assert not any("睡着时从当天" in r["text"] or digest.TAIL_MARK in r["text"] for r in digest_rows), "以 # 开头的说明不进索引"
    priv = [r for r in digest_rows if "（私聊）" in r["text"]]
    pub = [r for r in digest_rows if "（私聊）" not in r["text"]]
    assert priv and all(r["private"] for r in priv), "标了（私聊）的块算私聊来源"
    assert pub and not any(r["private"] for r in pub), "其余的不是私聊来源"
    assert all(abs(r["weight"] - 0.5) < 0.11 for r in digest_rows), "见闻就是日子层的重要度"
    assert all(r["date_ts"] > 0 for r in digest_rows)
    res = recall.recall(WHALE, "朔望月把差半个月的两张拼一对", prev=(), mode="private", viewer="", now=NOW + 86400 * 3, model=MODEL, rng=type("R", (), {"random": lambda self: 0.99})())
    got = " ".join(it["line"] for it in res["items"])
    assert "朔望月" in got and "见闻" in got, res
    ok("进索引（日子层）；说明行不进；（私聊）的块算私聊来源；聊到相关的话题能被想起来，出处写着见闻")

    # ── 11. 成长札记的重要度高一档 ────────────────────────────────────────────────
    w(f"{W}/日子/成长札记/我的成长.md", "# 我的成长札记\n\n- 2026-10-19｜古音不是想象出来的，是有人一行行注在字幕底下。\n- 2026-10-20｜听不全的时候，大脑会替耳朵补上缺的那个字。\n")
    w(f"{W}/日子/成长札记/手账/一篇手账.md", "# 一篇手账\n\n这是一篇比较长的手账，写的是读完一篇文章以后的想法，一共有好几句话，足够长。\n")
    w(f"{W}/日子/碎碎念/随便写写.md", "## 2026-10-20\n- 今天也没什么特别的事，数了数窗外的云，一共七朵。\n")
    memindex.build(WHALE, model=MODEL)
    corpus = recall.load_corpus(WHALE.db)
    growth = [r for r in corpus.rows if r["source"] == "日子/成长札记/我的成长"]
    ramble = [r for r in corpus.rows if r["source"] == "日子/碎碎念/随便写写"]
    hand = [r for r in corpus.rows if r["source"].startswith("日子/成长札记/手账/")]
    assert growth and ramble and hand
    assert all(abs(r["weight"] - memindex.GROWTH_NOTE_WEIGHT) < 1e-9 for r in growth), [r["weight"] for r in growth]
    assert all(r["weight"] < memindex.GROWTH_NOTE_WEIGHT for r in ramble + hand), "别的日子（碎碎念、手账）不变"
    assert memindex.importance_for("日子", "x", "日子/成长札记/我的成长") == 0.65 and memindex.importance_for("日子", "x") == 0.5
    assert memindex.importance_for("日子", "一定要记住", "日子/成长札记/我的成长") == 0.75, "关键词加分照旧叠上去"
    ok("成长札记（我的成长.md）的重要度 0.5 → 0.65；碎碎念、手账不变；索引版本升到 3 让旧库重算")
    assert memindex.SCHEMA_VERSION >= 3

    # ── 12. HTTP /digest-day ──────────────────────────────────────────────────────
    service._model_state["model"] = MODEL
    for b in (WHALE, SISTER):
        service.state_of(b).update(ready=True, chunks=1)
    srv = ThreadingHTTPServer(("127.0.0.1", 0), service.Handler)
    port = srv.server_address[1]
    threading.Thread(target=srv.serve_forever, daemon=True).start()

    def call(path, body=None, method="POST"):
        data = json.dumps(body, ensure_ascii=False).encode("utf-8") if body is not None else None
        req = urllib.request.Request(f"http://127.0.0.1:{port}{path}", data=data, method=method, headers={"content-type": "application/json; charset=utf-8"})
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                return r.status, json.loads(r.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read().decode("utf-8"))

    try:
        shutil.rmtree(file_of(WHALE).parent)
        c, r = call("/digest-day", {"brain": "whale", "day": DAY, "days": 1, "dryRun": True})
        assert c == 200 and r["ok"] and r["written"] == 0 and r["entries"] >= 1 and not file_of(WHALE).exists(), (c, r)
        c, r = call("/digest-day", {"brain": "whale", "day": DAY, "days": 1})
        assert c == 200 and r["ok"] and r["written"] == 1 and file_of(WHALE).exists(), (c, r)
        c, r = call("/digest-day", {"brain": "whale", "day": DAY, "days": 1})
        assert c == 200 and r["written"] == 0 and r["days"][0]["unchanged"], "重复调用不变"
        c, r = call("/digest-day", {"brain": "whale", "day": "昨天"})
        assert c == 400 and "day" in r["error"], r
        c, r = call("/digest-day", {"brain": "陌生人"})
        assert c == 400 and "不认识的 brain" in r["error"], r
        c, r = call("/digest-day", {"brain": "姐姐", "day": DAY, "days": 1})
        assert c == 200 and r["brain"] == "sister" and r["entries"] >= 1, r
        c, r = call("/sleep-replay", {"brain": "whale", "dryRun": False})
        assert c == 400 and "dryRun" in r["error"], "睡眠回放仍然只能影子（见闻整理是单独的接口）"
        ok("HTTP /digest-day：dryRun 只算不写；默认真写；重复调用不变；坏 day / 坏 brain 400；两个人一样；/sleep-replay 仍只许 dryRun")
    finally:
        srv.shutdown()
        srv.server_close()
finally:
    shutil.rmtree(TMP, ignore_errors=True)

print(f"\n{passed} 项全部通过")
