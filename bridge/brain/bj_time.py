"""北京真实时间（2026-11-06，跟 src/bj-time.js 同一个写法）。

这台机器的系统时钟比真实时间快约 3 小时，时区又是太平洋。桥接启动时量一次偏差写进
state/clock-skew.json（{"skewMs": 本机 - 真实}）。凡是「几点、几号、今天、夜里」都用这里；
算时长、间隔不用。读不到偏差就按本机钟算，记一句日志。
环境变量 BJ_TIME_SKEW_MS 直接给偏差（测试用），BJ_TIME_SKEW_FILE 换文件。
"""
from __future__ import annotations

import json
import logging
import os
import time
from datetime import datetime, timedelta, timezone

BJ = timezone(timedelta(hours=8))
_DEFAULT_FILE = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "state", "clock-skew.json")
_RECHECK_S = 60.0
_MAX_SANE_MS = 7 * 86400e3
_cache = {"checked": -1e18, "mtime": None, "file": "", "value": 0.0}
_last_warn = [""]
log = logging.getLogger("bj_time")


def _warn_once(msg: str) -> None:
    if msg != _last_warn[0]:
        _last_warn[0] = msg
        log.warning(msg)


def skew_ms() -> float:
    """本机比真实快多少毫秒；读不到就是 0。"""
    env = os.environ.get("BJ_TIME_SKEW_MS")
    if env not in (None, ""):
        try:
            return float(env)
        except ValueError:
            pass
    f = os.environ.get("BJ_TIME_SKEW_FILE") or _DEFAULT_FILE
    now = time.time()
    if f == _cache["file"] and now - _cache["checked"] < _RECHECK_S:
        return _cache["value"]
    value = 0.0
    try:
        mtime = os.stat(f).st_mtime
        if f == _cache["file"] and mtime == _cache["mtime"]:
            _cache["checked"] = now
            return _cache["value"]
        with open(f, encoding="utf-8") as fh:
            v = float(json.load(fh).get("skewMs"))
        if v != v or abs(v) > _MAX_SANE_MS:
            _warn_once(f"{os.path.basename(f)} 的偏差不像真的，按本机钟算")
        else:
            value = v
            _last_warn[0] = ""
        _cache.update(checked=now, mtime=mtime, file=f, value=value)
    except Exception as e:  # noqa: BLE001 读不到就按本机钟
        _warn_once(f"读不到时钟偏差（{type(e).__name__}），按本机钟算")
        _cache.update(checked=now, mtime=None, file=f, value=0.0)
    return value


def real_ts(host_ts: float | None = None, *, real: bool = False) -> float:
    """本机秒级时间戳 → 真实时间戳（秒）。real=True 原样返回。"""
    t = time.time() if host_ts is None else float(host_ts)
    return t if real else t - skew_ms() / 1000.0


def bj_now() -> datetime:
    """校正后的现在，带 UTC+8 时区。"""
    return datetime.fromtimestamp(real_ts(), BJ)


def bj_dt(host_ts: float | None = None, *, real: bool = False) -> datetime:
    """本机秒级时间戳 → 北京时间 datetime（带时区）。"""
    return datetime.fromtimestamp(real_ts(host_ts, real=real), BJ)


def bj_day(host_ts: float | None = None, *, real: bool = False) -> str:
    """北京日期 'YYYY-MM-DD'。"""
    return bj_dt(host_ts, real=real).strftime("%Y-%m-%d")


def bj_today() -> str:
    return bj_day()


def bj_hour(host_ts: float | None = None, *, real: bool = False) -> int:
    return bj_dt(host_ts, real=real).hour


def bj_format(host_ts: float | None = None, fmt: str = "%Y-%m-%d %H:%M", *, real: bool = False) -> str:
    return bj_dt(host_ts, real=real).strftime(fmt)


def _reset_for_test() -> None:
    _cache.update(checked=-1e18, mtime=None, file="", value=0.0)
    _last_warn[0] = ""
