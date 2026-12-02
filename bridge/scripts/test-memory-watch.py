"""记忆服务看门（brain/service.py 的 RebuildPacer）：什么时候该重建索引。全用假指纹、假时钟，不起服务、不碰真的脑子。
2026-11-02：群里每来一句，今天的聊天记录就变一次，以前 5 秒一看、一变就整个重建（10 秒一次，内存一天涨过 1.5G 两回）。
现在重建只动变了的块（见 test-brain-incremental.py），节奏统一：有变化，离上次建满 30 秒就建（本子、哪个群的聊天记录都一样）。
单独跑：python scripts/test-memory-watch.py"""
import sys
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "brain"))
import service  # noqa: E402


def sig(note=1, chat=1, house=1):
    return (f"长期/a:{note}:10|聊天记录/2026-11-02-群群D:{chat}:{chat}"
            f"|聊天记录/2026-11-02-群小房子:{house}:{house}|remember:3:abc|schema:5")


def simulate(change, seconds):
    """每 5 秒问一次（跟 watch_loop 一样）；change(t) 给出 t 秒时的指纹。建了就把「建好的指纹」换成当时的。返回建的时刻。"""
    pacer = service.RebuildPacer(gap=30.0)
    built_sig, built_at, builds = sig(), 0.0, []
    for t in range(5, seconds + 1, 5):
        cur = change(t)
        if pacer.due("whale", cur, built_sig, built_at, float(t)):
            builds.append(t)
            built_sig, built_at = cur, float(t)
    return builds


passed = 0


def check(name, got, want):
    global passed
    if got != want:
        print(f"❌ {name}：得到 {got}，应该是 {want}")
        sys.exit(1)
    passed += 1
    print(f"✅ {name}")


check("什么都没变：一次都不建", simulate(lambda t: sig(), 600), [])
check("大群每 10 秒变一次：30 秒建一次（以前 10 秒一次整份重写）",
      simulate(lambda t: sig(chat=t - t % 10), 125), [30, 60, 90, 120])
check("小房子说了一句（第 12 秒）：满 30 秒就建（快车道不用了，哪个群都一样快）",
      simulate(lambda t: sig(house=2 if t >= 12 else 1), 90), [30])
check("刚建过（第 30 秒）马上又写本子（第 36 秒）：等满 30 秒（第 60 秒）再建",
      simulate(lambda t: sig(chat=2 if t >= 26 else 1, note=2 if t >= 36 else 1), 120), [30, 60])
check("改完了就不再建", simulate(lambda t: sig(note=2 if t >= 31 else 1), 300), [35])

pacer = service.RebuildPacer(gap=30.0)
built = sig()
pacer.due("whale", sig(chat=9), built, 0.0, 400.0)       # 到点了，去建——假装建失败，建好的指纹没变
check("建失败了不会 5 秒重试一次：离上次试至少 30 秒",
      [t for t in (405.0, 420.0, 429.0, 430.0) if pacer.due("whale", sig(chat=9), built, 0.0, t)], [430.0])
pacer = service.RebuildPacer(gap=30.0, fail_backoff=600.0)
pacer.due("sister", sig(chat=9), built, 0.0, 400.0)
pacer.failed("sister", 460.0)                            # 2026-11-07：建了 60 秒才失败，比 30 秒的间隔还长
check("重建失败后退避：不会建完立刻又建，十分钟后才再试（以前一个坏块让索引不停重算）",
      [t for t in (465.0, 700.0, 1059.0, 1060.0) if pacer.due("sister", sig(chat=9), built, 0.0, t)], [1060.0])
check("一个人失败不耽误另一个",
      pacer.due("whale", sig(chat=9), built, 0.0, 465.0), True)
pacer.due("sister", sig(chat=10), built, 0.0, 1700.0)
check("退避过后再试成功，节奏回到 30 秒",
      pacer.due("sister", sig(chat=11), sig(chat=10), 1700.0, 1730.0), True)
check("两个人的脑子各算各的",
      [service.RebuildPacer().due(b, sig(chat=9), sig(), 0.0, 400.0) for b in ("whale", "sister")], [True, True])
print(f"\n全部通过：{passed} 项")
