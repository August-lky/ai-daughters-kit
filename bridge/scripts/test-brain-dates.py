# 记忆块的日期（2026-10-30 修）：只认标题里的日期和行首日期，正文中间顺口提到的不算。不碰真脑子。
import sys
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "brain"))
import index  # noqa: E402

day = lambda ts: datetime.fromtimestamp(ts).strftime("%Y-%m-%d") if ts else ""
fb = datetime(2026, 10, 27).timestamp()
assert day(index.entry_date_ts("", "- 10:00 **群友**：2026-07-03 那次我们去海边", fb)) == "2026-10-27", "聊天里顺口提的日期不算"
assert day(index.entry_date_ts("", "2026-10-20：没事做不等于困", fb)) == "2026-10-20", "条目开头的日期算"
assert day(index.entry_date_ts("", "- 2026/10/19 答应妹妹读谱", fb)) == "2026-10-19", "列表项开头的日期算"
assert day(index.entry_date_ts("2026-10-21 晚上", "今天写了一节，提到 2026-07-01", fb)) == "2026-10-21", "标题里的日期优先"
assert day(index.entry_date_ts("", "没有日期", fb)) == "2026-10-27", "都没有就用文件的日期"
assert index.entry_date_ts("", "2026-13-40 坏日期", 0.0) == 0.0, "坏日期回退"
print("✅ 记忆块日期：标题 / 行首才算，正文里提到的不算（6 条）")
