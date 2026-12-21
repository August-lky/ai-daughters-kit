"""
记忆服务：常驻进程，一个模型，多个 brain（小鲸鱼、姐姐），各自一份 vectors.db。本子改了自动重建索引。

2026-10-29 搬家（大脑方案）：原来在 memory/service.py，只服务小鲸鱼。现在放在纯英文路径 brain/ 下，
  按 brains.json 管两个人的脑子；接口加 brain 参数，没传就是小鲸鱼，老的调用方不用改。

为什么要有它：
  1. 以前 memory_recall 每次调用都 spawn 一个 python，光是加载 embedding 模型就要
     40 秒 —— 她"想起来一件事"比人翻日记还慢。
  2. 索引是静态的：改完本子必须手动跑 `python index.py build`，否则她按意思翻本子翻到的是旧版本。

这个进程做两件事：把模型揣在内存里；每 5 秒看一眼每个 brain 本子的 (mtime, size)，
变了就在后台重建那个 brain 的索引。她永远查到的是最新的。

接口（只监听 127.0.0.1）：
  GET  /health            → {"ok":true,"ready":bool,"chunks":n,"building":bool,"error":"...","brains":{...}}
                            （ready / chunks 是缺省 brain 的，兼容老调用；各 brain 的在 brains 里）
  POST /search            → {"brain":"whale"|"sister"（缺省小鲸鱼）,"query":"...","k":5,"person":null,"explain":false,"self":false}
                            self=true：是她自己搜的（memory_recall），前 3 条记进 .索引/search-log.jsonl 算想起（2026-11-05）
                            打分：关键词 0.46 + 语义 0.18 + 重要度 + 新鲜度 + 同源邻居，乘降权表，本地去重（recall.py）
  POST /recall            → {"brain":...,"query":"这句","prev":["前两句…"],"mode":"private"|"group","viewer":"会话key","viewerLog":"本会话聊天记录文件名里的会话段（群小房子 / 老大，可省）","explain":false,"log":true,"purpose":"heart"（可省，心翻旧事：范围按人，不带压着，不写日志）}
                            按话题想起：私聊最多 2 条，群里 1 条且门槛更高；排除小说 / 身份 / 眼前的事；结果带出处，
                            私聊来源标「（私聊里的）」；压着的事相近时按概率作为第 3 条；写 .索引/recall-log.jsonl
  POST /demote            → {"brain":...,"maxAgeMin":30} 老大说「记错了」：把最近一次想起的条目写进 .索引/降权.json
  POST /tidy              → {"brain":...} 睡前整理建议：重复的段落 / 过期的约定 / 互相矛盾的句子，只列不改
  POST /remember-moment   → {"brain":...} 刚留下一个瞬间：马上重建索引（没变的块沿用旧向量，很快），让它立刻能被想起来
  POST /rebuild           → {"brain":...} 强制重建；不传就全部
  GET  /stats?brain=...   → 各类的块数
  GET  /mem               → 本进程私有内存 / 物理内存（MB）、线程数、几个大缓存各多大（2026-12-11 查内存只涨不降时加的，只读）
  GET  /graph?brain=whale|sister[&limit=1500|0][&edgeK=8][&compact=1][&recent=30][&recentOnly=1]   （limit=0 = 全部，坐标已算好；2026-10-29 改 2D）
                          → 3D 大脑页面用的图：{nodes, links, regions, types, emotions, generatedAt, recent}（brain/graph.py，不调模型、只读）；
                            默认最多约 1500 个点，按重要度和新鲜度挑；recent 是「多少分钟内被想起的算刚想起」；recentOnly=1 只回刚想起的 id（页面 30 秒一刷用）
  GET  /graph/node?brain=...&id=...  → 单个点的全文、出处、时间、相邻的点（2026-10-29 大脑页面）
  ── 2026-10-30 睡眠回放 + 做梦（海马体 → 新皮层；brain/sleep.py）。全是影子：只写 .索引/ 下的 记忆强度.json、睡眠整理/、梦/，
     不碰任何记忆文件；强度 10-30 起接进 /recall 打分（recall.USE_STRENGTH）。11-05 起想起只算她真用上的，回放是主要的加固途径（七之九）──
  POST /sleep-replay      → {"brain":...,"dryRun":true,"phases":["deep","rem"],"sleepId":"2026-10-30"(可省),"save":true}
                            跑一次「睡了一觉」的整理，返回报告。dryRun 只能是 true（真的合并 / 归档还没开放，传 false 报 400）；
                            save=false 连 .索引/ 下的影子文件也不写，只返回报告。phases 可以只传一段（给以后的脑电波状态机分两次调）
  ── 2026-10-30 见闻整理（brain/digest.py）。**这一步是真写**，所以不放在 /sleep-replay 里（那边 dryRun 只能是 true）──
  POST /digest-day        → {"brain":...,"day":"2026-10-30"(可省),"days":2(可省),"dryRun":false(可省)}
                            把当天随便逛 / 刷抖音 / 读谱留下的印象里「有话说」的那些，用她当时自己写的原话（不改写、不调模型）
                            整理进 脑子/日子/见闻/<日期>.md，会进索引、能被想起来。同一天重复跑只重写当天那一份，内容没变就不动文件；
                            每天最多 6 条、每条最多 180 字；分享出去的标「（私聊）」。dryRun=true 只算不写。默认真写。
  GET  /strength?brain=...[&top=10][&ids=a,b]  → 强度概况：平均、分布、各层、最强 / 最弱 / 加固最多的；ids 给出这几块的强度（大脑页上色用）
                                               wiredIntoRecall 读 recall.USE_STRENGTH；usage = 用上 / 自己搜 / 递过去没用上 / 回放 的次数；byLayer 按快慢层
  GET  /dreams?brain=...[&n=5]                 → 最近的梦（新的在前）：从哪几段记忆拼的、元素、情绪（也收 POST {brain,n}）
  ── 2026-10-30 记忆库（SQLite，brain/store.py）。第一阶段双轨并行：.md 仍是真相来源，库是镜像 + 事件日志；不改任何现有接口的返回 ──
  POST /events            → {"who":"fish"|"sister"（或 owner:"whale"|"sister"）,"kind":"msg_in","chat":"private:xx","at":毫秒,"text":"…","meta":{…},"hormone":{…},"eid":"…"}
                            也收 {"events":[…]}（≤2000 条）。只进内存队列，由写者线程批量串行写；eid 相同的算一条（spool 补发安全）
  GET  /store/stats       → 事件 / 记忆条数、live 事件数、写者状态、最近一次同步
  POST /store/sync        → {"brain":...,"force":false,"wait":true} 回填事件 + 镜像记忆（按内容指纹只动变了的）；重建索引 / 睡眠整理后服务自己也会请求
  POST /store/recall-compare → {"brain":...,"query":"…","n":5} 影子对比：FTS5 + 现有向量 + 强度的前 N 条 vs 现有 recall，追加写 state/store-recall-compare.jsonl
  ── 2026-11-06 海马体（brain/hippocampus.py）：记、存、想起、睡觉整理收成一个器官；第一步只看状态，不搬文件、不改记忆 ──
  GET  /hippocampus/status?brain=whale|sister[&deep=0]
                          → 今天记了几件（瞬间、经历库）、想起了几次（递过去的 / 她自己搜的）、递过去她真用上了几段（deep）、
                            最近一觉加固 / 淡化了多少、本子和库各多大、双轨对得上多少、服务自己在不在（ready / building / 块数）。
                            只读；deep 版同一个脑子 60 秒算一回。store.compare 里 fixed = 修过的管线量的，usage = 两边不一样时她用上了哪一边（deep 才有）
  POST /hippocampus/recall → 同 /recall；POST /hippocampus/search → 同 /search（2026-11-06 第二步：同一段代码，返回一字不差；老路由留着）
  GET  /hippocampus/store?brain=whale|sister → /store/stats 原样的字段 + brain + part（这个人的本子 / 库 / 向量各多大、双轨对比、用上了哪一边）

用法：
  python service.py            # 前台跑（调试用）
  由 start-memory-hidden.vbs 隐藏启动
"""
import json
import os
import re
import sys
import threading
import time
import traceback

# 2026-12-11 记忆服务内存：要在 numpy 第一次被导入之前定。新电脑 28 核，OpenBLAS 一导入就按核数给每个线程备一块缓冲，
# 光 import numpy 就占 750MB 私有内存；8 个线程只占 240MB，图那一大乘（7 万多 × 7 万多）实测也只慢一两秒（这活卡在内存带宽上）。
os.environ.setdefault("OPENBLAS_NUM_THREADS", "8")
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from ocr_shared import SharedOcr
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

os.environ.setdefault("HF_ENDPOINT", "https://hf-mirror.com")
os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))
import graph as brain_graph  # noqa: E402
import index as memindex  # noqa: E402
import recall  # noqa: E402
import sleep as brain_sleep  # noqa: E402  2026-10-30 睡眠回放 + 做梦（影子）
import digest as brain_digest  # noqa: E402  2026-10-30 见闻整理（真写 日子/见闻/<日期>.md，单独一个接口）
import hippocampus as brain_hippo  # noqa: E402  2026-11-06 海马体：记、存、想起、睡觉整理的状态收在一处（只读）
try:
    import store as brain_store  # noqa: E402  2026-10-30 记忆库（SQLite：事件日志 + 记忆镜像，brain/store.py）；导不进来服务照常跑
except Exception:  # noqa: BLE001
    brain_store = None

PORT = int(os.environ.get("MEMORY_PORT", "3210"))
WATCH_INTERVAL = 5.0
# 2026-11-02：群里每来一句，今天的聊天记录就变一次，以前 5 秒一看、一变就整个重建（22k 块、90MB 向量库整份重写），
# 10 秒一次，记忆服务内存一天涨过 1.5G 两回被桥接重启。现在重建只动变了的块（index.build，一次零点几秒），
# 节奏：本子、remember、瞬间、哪个群的聊天记录都一样——有变化，离上次建满 30 秒就建。
REBUILD_MIN_GAP = 30.0
# 2026-11-07：重建失败后歇十分钟。一轮可能算一两分钟，比上面的间隔还长，失败了不退避就是算完立刻重算（姐姐的索引这样空转过，常年占两个核）。
REBUILD_FAIL_BACKOFF = 600.0

_build_lock = threading.Lock()      # 一次只建一个 brain（共用一个模型，内存也省）
_model_state = {"model": None}
_states = {}                        # brain id -> 状态


def _new_state():
    return {"ready": False, "building": False, "error": "", "chunks": 0, "built_at": 0.0, "signature": ""}


def state_of(brain):
    if brain.id not in _states:
        _states[brain.id] = _new_state()
    return _states[brain.id]


def setup_stdio():
    """
    stdout 被重定向到文件时，Windows 上的 Python 默认用 cp1252/cp936 编码，
    一旦日志里出现中文就抛 UnicodeEncodeError —— 而它会把整个后台线程打死
    （表现是服务在跑但索引永远 ready=false）。这里显式钉成 UTF-8。
    """
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except Exception:  # noqa: BLE001
            pass


_started_at = time.monotonic()


def log(msg):
    # 用「启动后经过多少秒」记时，不写墙钟：这台机器的系统时钟整体快了约 3 小时
    # （时区 Etc/GMT+8 且没有管理员权限改），写进日志只会误导排障。单调时钟永远对。
    line = f"[mem +{time.monotonic() - _started_at:7.1f}s] {msg}"
    try:
        print(line, flush=True)
    except Exception:  # noqa: BLE001 - 日志绝不能把线程搞死
        try:
            print(line.encode("ascii", "replace").decode("ascii"), flush=True)
        except Exception:  # noqa: BLE001
            pass


def proc_mem():
    """2026-12-11：本进程的私有内存 / 物理内存（MB）和线程数，给 GET /mem 看涨没涨。只认 Windows，别处返回 {}。"""
    try:
        import ctypes
        import ctypes.wintypes as wt

        class PMC(ctypes.Structure):
            _fields_ = [("cb", wt.DWORD), ("PageFaultCount", wt.DWORD)] + [(n, ctypes.c_size_t) for n in (
                "PeakWorkingSetSize", "WorkingSetSize", "QuotaPeakPagedPoolUsage", "QuotaPagedPoolUsage", "QuotaPeakNonPagedPoolUsage",
                "QuotaNonPagedPoolUsage", "PagefileUsage", "PeakPagefileUsage", "PrivateUsage")]
        k32 = ctypes.WinDLL("kernel32")
        k32.GetCurrentProcess.restype = wt.HANDLE
        psapi = ctypes.WinDLL("psapi")
        psapi.GetProcessMemoryInfo.argtypes = [wt.HANDLE, ctypes.c_void_p, wt.DWORD]
        c = PMC()
        c.cb = ctypes.sizeof(c)
        if not psapi.GetProcessMemoryInfo(k32.GetCurrentProcess(), ctypes.byref(c), c.cb):
            return {}
        return {"privateMB": round(c.PrivateUsage / 2**20), "workingSetMB": round(c.WorkingSetSize / 2**20),
                "peakWorkingSetMB": round(c.PeakWorkingSetSize / 2**20)}
    except Exception:  # noqa: BLE001
        return {}


def mem_report():
    """GET /mem：内存和几个大缓存的样子（只读、很便宜，不扫对象）。"""
    out = {"ok": True, "uptimeS": int(time.monotonic() - _started_at), "threads": threading.active_count(), **proc_mem()}
    try:
        who = {str(b.db): bid for bid, b in memindex.config().brains.items()}
        out["vecCache"] = {who.get(k, k): len(v[2]) for k, v in memindex._vec_cache.items()}
        out["corpusCache"] = {who.get(k, k): v[2].n for k, v in recall._corpus_cache.items()}
        out["graphCache"] = [f"{k[0]}:{k[1]}:{k[2]}" for k in list(brain_graph._cache)]
        out["strengthCache"] = len(recall._strength_cache)
        out["ownCache"] = len(recall._own_cache)
        out["ocrCache"] = len(shared_ocr.cache)
    except Exception as exc:  # noqa: BLE001
        out["cacheError"] = f"{type(exc).__name__}: {exc}"[:160]
    return out


def ensure_model():
    if _model_state["model"] is None:
        from fastembed import TextEmbedding
        log("加载 embedding 模型…")
        # 2026-12-11：关掉 onnxruntime 的内存池（arena）。开着时它按见过的最大输入攒内存、不还，实测几十次不同长度的输入就多占 550MB；
        # 关掉只多 30MB，一句话的向量慢几十毫秒。认字（RapidOCR）那边本来就是关着的。
        _model_state["model"] = TextEmbedding(memindex.MODEL, enable_cpu_mem_arena=False)
        log("模型就绪")
    return _model_state["model"]


def rebuild(brain, force=False):
    """重建这个 brain 的索引。返回 True 表示索引可用（新建成功或本来就没变）。"""
    st = state_of(brain)
    if not _build_lock.acquire(blocking=force):
        # 已经在建了，交给那个线程
        return st["ready"]
    try:
        st["building"] = True
        sig = memindex.source_signature(brain)
        if not force and st["ready"] and sig == st["signature"]:
            return True
        model = ensure_model()
        n = memindex.build(brain, model=model)
        st.update(ready=True, chunks=int(n or 0), built_at=time.time(), signature=sig, error="")
        log(f"[{brain.id}] 索引已更新：{n} 块")
        store_sync(brain)
        return True
    except Exception as exc:  # noqa: BLE001 - 任何异常都不能让服务退出
        st["error"] = f"{type(exc).__name__}: {exc}"
        log(f"[{brain.id}] 重建失败：{st['error']}")
        traceback.print_exc()
        return False
    finally:
        st["building"] = False
        _build_lock.release()


def store_sync(brain):
    """2026-10-30 记忆库：重建索引或睡眠整理之后顺手请求一次同步（回填事件 + 镜像记忆）。排进记忆库的写线程，不阻塞、出错不影响索引。"""
    if brain_store is None:
        return
    try:
        brain_store.get_writer(log=log).request_sync(brain)
    except Exception as exc:  # noqa: BLE001
        log(f"[{brain.id}] 记忆库同步请求失败：{exc}")


def build_all():
    for brain in memindex.config().brains.values():
        rebuild(brain, force=True)


def graph_warm_loop():
    """2026-10-29 大脑页面（2D 全量）：全量图要几秒才算好。服务起来一会儿后台先算一遍放进缓存，之后每隔几分钟看一眼
    （缓存失效的话 get_graph 会后台重算），页面一打开就是现成的。只读、不调模型；索引还没建好就过一会儿再试。"""
    time.sleep(25)
    while True:
        try:
            done = brain_graph.warm()
        except Exception as exc:  # noqa: BLE001
            log(f"大脑图预热失败：{exc}")
            done = False
        # 2026-11-05：「她用上了没有」的判断顺手预热（服务刚起来第一次要把老的想起重判一遍，约 1.5 秒，别让它卡在 /recall 的 1.5 秒超时里）
        for b in memindex.config().brains.values():
            try:
                brain_sleep.warm_usage(b)
            except Exception as exc:  # noqa: BLE001
                log(f"[{b.id}] 想起判定预热失败：{exc}")
        time.sleep(240 if done else 45)


class RebuildPacer:
    """决定这个脑子现在该不该重建（watch_loop 每 5 秒问一次；只看指纹和时间，不碰文件，测试直接喂假的）：
    有变化，离上次建（或上次试着建，建失败也算，免得 5 秒重试一次）满 gap 秒就建。"""

    def __init__(self, gap=REBUILD_MIN_GAP, fail_backoff=REBUILD_FAIL_BACKOFF):
        self.gap = gap
        self.fail_backoff = fail_backoff
        self._tried = {}   # brain id -> 上次自动重建的时间
        self._held = {}    # brain id -> 重建失败后，歇到什么时候

    def due(self, bid, sig, built_sig, built_at, now):
        """该建就返回 True，并当这次已经去建了。"""
        if sig == built_sig or now < self._held.get(bid, 0.0) or now - max(built_at, self._tried.get(bid, 0.0)) < self.gap:
            return False
        self._tried[bid] = now
        return True

    def failed(self, bid, now):
        """这次建失败了：歇一阵再试。"""
        self._held[bid] = now + self.fail_backoff


def watch_loop():
    pacer = RebuildPacer()
    while True:
        time.sleep(WATCH_INTERVAL)
        for brain in memindex.config().brains.values():
            try:
                st = state_of(brain)
                sig = memindex.source_signature(brain)
                if pacer.due(brain.id, sig, st["signature"], st["built_at"], time.time()):
                    log(f"[{brain.id}] 检测到本子 / 聊天记录有改动，更新索引…")
                    if not rebuild(brain) and st["error"]:
                        pacer.failed(brain.id, time.time())
                        log(f"[{brain.id}] 重建失败，{int(pacer.fail_backoff)} 秒后再试")
            except Exception as exc:  # noqa: BLE001
                log(f"[{brain.id}] watch 出错：{exc}")


# 2026-10-30 记忆库影子对比：每次真想起之后，在后台用新库同样查一遍、记下两边重合多少（不影响返回）。
# 每个脑子 60 秒最多一次、同一时间只跑一个，别跟她抢 CPU。
_shadow_lock = threading.Lock()
_shadow_last = {}
# 2026-11-06 海马体第二步：调用方只找海马体，这几个是别名，走老路由同一段代码
HIPPO_ALIASES = {"/hippocampus/recall": "/recall", "/hippocampus/search": "/search", "/hippocampus/self-read": "/self-read"}


def _shadow_compare(brain, query, offered=None):
    if brain_store is None or os.environ.get("MEMORY_STORE_SHADOW") == "0":
        return
    now = time.time()
    if now - _shadow_last.get(brain.id, 0) < 60 or not _shadow_lock.acquire(blocking=False):
        return
    _shadow_last[brain.id] = now

    def run():
        try:
            brain_store.recall_compare(brain, query, _model_state["model"], offered=offered)
        except Exception as exc:  # noqa: BLE001
            log(f"[{brain.id}] 记忆库影子对比失败：{exc}")
        finally:
            _shadow_lock.release()
    threading.Thread(target=run, daemon=True).start()


def do_search(brain, query, k, person, explain=False):
    hits = recall.search_hits(brain, query, k=k, person=person, model=_model_state["model"])
    out = []
    for h in hits:
        item = {
            "score": round(float(h["score"]), 4),
            "person": h["person"],
            "label": h["label"],
            "text": h["text"],
            "ageDays": h["age_days"],
            "source": h["source"],
            "kind": h["kind"],
            "private": bool(h["private"]),
        }
        if explain:
            item.update(vec=round(h["vec"], 4), lit=round(h["lit"], 4), fresh=round(h["fresh"], 4),
                        imp=round(h["imp"], 3), graph=round(h["graph"], 3), demoted=h["demoted"])
        out.append(item)
    return out


shared_ocr = SharedOcr(log=log)


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *args):  # 静音默认访问日志
        pass

    def _send(self, obj, code=200):
        # errors="replace"：压着的事等处读出来的文字可能带孤立代理字符（见 index.strip_surrogates），不能因为半个字符答不了话
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8", "replace")
        self.send_response(code)
        self.send_header("content-type", "application/json; charset=utf-8")
        self.send_header("content-length", str(len(body)))
        # 2026-10-29 大脑页面开发回退：页面不在桥接上（本地另起的静态页）时直连 /graph。只对 /graph* 的 GET、且只认回环地址
        # 的页面来源（127.0.0.1 / localhost 任意端口）；别的网站的页面读不到，所以不会把脑子漏给浏览器里的其他网页。
        origin = self.headers.get("Origin") or ""
        if self.path.startswith("/graph") and re.fullmatch(r"http://(127\.0\.0\.1|localhost)(:\d{1,5})?", origin):
            self.send_header("access-control-allow-origin", origin)
            self.send_header("vary", "Origin")
        self.end_headers()
        self.wfile.write(body)

    def _read_json(self, limit=1_000_000):
        try:
            length = int(self.headers.get("content-length") or 0)
        except (TypeError, ValueError):
            length = 0
        if length <= 0 or length > limit:
            return {}
        try:
            return json.loads(self.rfile.read(length).decode("utf-8"))
        except Exception:  # noqa: BLE001
            return {}

    def _brain(self, name):
        """没传 brain = 缺省小鲸鱼（兼容老调用）；传了认不出就报错，不悄悄用别人的脑子。"""
        b = memindex.config().resolve(name)
        if b is None:
            self._send({"ok": False, "error": f"不认识的 brain：{name}（有：{'、'.join(memindex.config().brains)}）"}, 400)
        return b

    def do_GET(self):
        parts = urlsplit(self.path)
        path = parts.path
        qs = parse_qs(parts.query)
        if path == "/health":
            cfg = memindex.config()
            d = state_of(cfg.resolve(None))
            brains = {
                bid: {k: state_of(b)[k] for k in ("ready", "building", "chunks", "error")}
                for bid, b in cfg.brains.items()
            }
            self._send({
                "ok": True,
                "ready": d["ready"],
                "building": d["building"],
                "chunks": d["chunks"],
                "builtAt": int(d["built_at"]),
                "error": d["error"],
                "brains": brains,
            })
        elif path == "/mem":
            self._send(mem_report())
        elif path == "/stats":
            b = self._brain((qs.get("brain") or [None])[0])
            if b is not None:
                self._send(memindex.stats(b))
        elif path == "/graph":
            # 2026-10-29 大脑页面：只读、不调模型、不写任何文件。没传 brain = 小鲸鱼；认不出报 400。
            b = self._brain((qs.get("brain") or [None])[0])
            if b is None:
                return
            if not b.db.exists():
                self._send({"ok": False, "error": "这个脑子还没有索引", "brain": b.id}, 503)
                return
            try:
                limit = int((qs.get("limit") or [brain_graph.DEFAULT_LIMIT])[0])      # 0 = 全部（2026-10-29 2D 版）
            except (TypeError, ValueError):
                limit = brain_graph.DEFAULT_LIMIT
            try:
                edge_k = int((qs.get("edgeK") or [brain_graph.DEFAULT_EDGE_K])[0])    # 每个点至少留几条最强的边，0 = 不修剪
            except (TypeError, ValueError):
                edge_k = brain_graph.DEFAULT_EDGE_K
            try:
                recent = float((qs.get("recent") or [brain_graph.RECENT_RECALL_MIN])[0])
            except (TypeError, ValueError):
                recent = brain_graph.RECENT_RECALL_MIN
            recent = max(1.0, min(24 * 60.0, recent))
            recent_only = (qs.get("recentOnly") or ["0"])[0] in ("1", "true", "yes")
            compact = (qs.get("compact") or ["0"])[0] in ("1", "true", "yes")
            try:
                self._send(brain_graph.get_graph(b, limit=limit, recent_min=recent, recent_only=recent_only, edge_k=edge_k, compact=compact))
            except Exception as exc:  # noqa: BLE001
                log(f"[{b.id}] 图谱失败：{exc}")
                traceback.print_exc()
                self._send({"ok": False, "error": f"{type(exc).__name__}: {exc}"}, 500)
        elif path == "/graph/node":
            b = self._brain((qs.get("brain") or [None])[0])
            if b is None:
                return
            nid = (qs.get("id") or [""])[0]
            if not nid:
                self._send({"ok": False, "error": "id 不能为空"}, 400)
                return
            try:
                node = brain_graph.node_detail(b, nid)
            except Exception as exc:  # noqa: BLE001
                log(f"[{b.id}] 取点失败：{exc}")
                self._send({"ok": False, "error": f"{type(exc).__name__}: {exc}"}, 500)
                return
            if node is None:
                self._send({"ok": False, "error": "没有这个点（可能图刷新过，重新点一下）", "brain": b.id}, 404)
            else:
                self._send({"ok": True, "brain": b.id, "node": node})
        elif path == "/strength":
            # 2026-10-30 睡眠回放：记忆强度概况。只读：recall-log 里还没吸收的想起只在内存里算，不写盘。
            b = self._brain((qs.get("brain") or [None])[0])
            if b is None:
                return
            try:
                top = max(0, min(50, int((qs.get("top") or [10])[0])))
            except (TypeError, ValueError):
                top = 10
            ids = [x for x in ",".join(qs.get("ids") or []).split(",") if x][:2000]
            try:
                r = brain_sleep.strength_overview(b, top=top, ids=ids or None)
            except Exception as exc:  # noqa: BLE001
                log(f"[{b.id}] 强度概况失败：{exc}")
                traceback.print_exc()
                self._send({"ok": False, "error": f"{type(exc).__name__}: {exc}"}, 500)
                return
            self._send(r, 200 if r.get("ok") else 503)
        elif path == "/dreams":
            b = self._brain((qs.get("brain") or [None])[0])
            if b is None:
                return
            try:
                n = max(1, min(30, int((qs.get("n") or [5])[0])))
            except (TypeError, ValueError):
                n = 5
            self._send(brain_sleep.recent_dreams(b, n=n))
        elif path == "/hippocampus/status":
            # 2026-11-06 海马体：只读。服务自己在不在、索引好没好，从这里补上（模块本身不知道服务的状态）
            b = self._brain((qs.get("brain") or [None])[0])
            if b is None:
                return
            deep = (qs.get("deep") or ["1"])[0] not in ("0", "false", "no")
            try:
                r = brain_hippo.status_cached(b, deep=deep)
            except Exception as exc:  # noqa: BLE001
                log(f"[{b.id}] 海马体状态失败：{exc}")
                traceback.print_exc()
                self._send({"ok": False, "brain": b.id, "error": f"{type(exc).__name__}: {exc}"}, 500)
                return
            st = state_of(b)
            writer = None
            if brain_store is not None:
                try:
                    w = brain_store.get_writer(start=False)
                    writer = {"alive": bool(w.alive()), "pending": w.stats().get("pending"), "errors": w.stats().get("errors")}
                except Exception:  # noqa: BLE001
                    writer = None
            self._send({**r, "parts": brain_hippo.PARTS, "service": {
                "up": True, "ready": st["ready"], "building": st["building"], "chunks": st["chunks"], "builtAt": int(st["built_at"] * 1000),
                "error": st["error"], "modelLoaded": _model_state["model"] is not None, "storeWriter": writer,
                "uptimeS": int(time.monotonic() - _started_at)}})
        elif path == "/store/stats" and brain_store is not None:
            code, obj = brain_store.handle_http("GET", path, qs, {})
            self._send(obj, code)
        elif path == "/hippocampus/store" and brain_store is not None:
            b = self._brain((qs.get("brain") or [None])[0])
            if b is None:
                return
            code, obj = brain_store.handle_http("GET", "/store/stats", qs, {})
            if code == 200:
                try:
                    now_ms = int(time.time() * 1000)
                    part = brain_hippo.store_part(b, brain_hippo.day_start_ms(b, now_ms), now_ms, db_path=brain_store.get_writer().db_path)
                except Exception as exc:  # noqa: BLE001
                    log(f"[{b.id}] 海马体库和本子对照失败：{exc}")
                    part = {"error": f"{type(exc).__name__}: {exc}"[:160]}
                obj = {**obj, "brain": b.id, "part": part}
            self._send(obj, code)
        else:
            self._send({"ok": False, "error": "not found"}, 404)

    def do_POST(self):
        path = urlsplit(self.path).path
        path = HIPPO_ALIASES.get(path, path)
        body = self._read_json(14_000_000 if path == "/ocr" else 1_000_000)  # /ocr 带图片 base64，图上限 8MB
        if path == "/ocr":
            # 2026-11-06 全家共用的认字（ocr_shared.py）：只收图片字节，不收路径
            b64 = body.get("b64")
            if not isinstance(b64, str) or not b64:
                self._send({"ok": False, "error": "要 b64"}, 400)
                return
            self._send(shared_ocr.read(b64))
        elif path == "/embed":
            # 2026-11-26 经历层进提示：把这一轮的话变成向量（跟经历 .向量.json、embed_cli.py 同一个模型、同样归一化）。只读，不碰索引。
            texts = body.get("texts")
            if not isinstance(texts, list) or not texts or len(texts) > 8:
                self._send({"ok": False, "error": "texts 要 1～8 句"}, 400)
                return
            try:
                import numpy as np
                vecs = []
                for v in ensure_model().embed([str(t)[:512] for t in texts]):
                    arr = np.asarray(v, dtype=np.float32)
                    n = float(np.linalg.norm(arr)) or 1.0
                    vecs.append([round(float(x), 5) for x in (arr / n)])
            except Exception as exc:  # noqa: BLE001
                self._send({"ok": False, "error": f"{type(exc).__name__}: {exc}"}, 500)
                return
            self._send({"ok": True, "vectors": vecs})
        elif path == "/search":
            b = self._brain(body.get("brain"))
            if b is None:
                return
            query = str(body.get("query") or "").strip()
            if not query:
                self._send({"ok": False, "error": "query 不能为空"}, 400)
                return
            try:
                k = max(1, min(10, int(body.get("k") or 5)))
            except (TypeError, ValueError):
                k = 5
            person = body.get("person") or None
            st = state_of(b)
            if not st["ready"]:
                self._send({"ok": False, "error": "索引还没就绪", "building": st["building"], "brain": b.id}, 503)
                return
            try:
                results = do_search(b, query, k, person, bool(body.get("explain")))
            except Exception as exc:  # noqa: BLE001
                log(f"[{b.id}] 检索失败：{exc}")
                self._send({"ok": False, "error": f"{type(exc).__name__}: {exc}"}, 500)
                return
            if body.get("self") is True:
                # 2026-11-05（七之九）：她自己搜的（memory_recall 带 self:true）前几条算「想起」，睡眠整理 / 强度视图吸收时加固
                try:
                    brain_sleep.log_self_search(b, query, results)
                except OSError as exc:
                    log(f"[{b.id}] 记 search-log 失败：{exc}")
            self._send({"ok": True, "brain": b.id, "results": results})
        elif path == "/recall":
            b = self._brain(body.get("brain"))
            if b is None:
                return
            query = str(body.get("query") or "").strip()
            if not query:
                self._send({"ok": False, "error": "query 不能为空"}, 400)
                return
            st = state_of(b)
            if not st["ready"]:
                self._send({"ok": False, "error": "索引还没就绪", "building": st["building"], "brain": b.id}, 503)
                return
            prev = body.get("prev") or []
            if not isinstance(prev, list):
                prev = [prev]
            try:
                r = recall.recall(b, query, prev=[str(x) for x in prev][-2:], mode=body.get("mode") or "private",
                                  viewer=str(body.get("viewer") or ""), k=body.get("k"), model=_model_state["model"],
                                  explain=bool(body.get("explain")), write_log=body.get("log") is not False,
                                  viewer_log=str(body.get("viewerLog") or "") or None,   # 2026-10-30：本会话聊天记录的文件名会话段
                                  purpose="heart" if body.get("purpose") == "heart" else None)   # 2026-11-06 记#17：心翻旧事
            except Exception as exc:  # noqa: BLE001
                log(f"[{b.id}] 想起失败：{exc}")
                self._send({"ok": False, "error": f"{type(exc).__name__}: {exc}"}, 500)
                return
            self._send({"ok": True, "brain": b.id, **r})
            if r.get("purpose") != "heart":      # 心翻的不算「递过去」
                _shadow_compare(b, query, offered=[it["id"] for it in r.get("items") or []])
        elif path == "/demote":
            b = self._brain(body.get("brain"))
            if b is None:
                return
            try:
                age = max(1, min(24 * 60, int(body.get("maxAgeMin") or 30)))
            except (TypeError, ValueError):
                age = 30
            try:
                r = recall.demote_last(b, max_age_min=age, reason=str(body.get("reason") or "老大说记错了")[:60])
            except Exception as exc:  # noqa: BLE001
                log(f"[{b.id}] 降权失败：{exc}")
                self._send({"ok": False, "error": f"{type(exc).__name__}: {exc}"}, 500)
                return
            self._send({"ok": True, "brain": b.id, **r})
        elif path == "/tidy":
            b = self._brain(body.get("brain"))
            if b is None:
                return
            try:
                r = recall.tidy(b)    # 直接读本子，不用索引
            except Exception as exc:  # noqa: BLE001
                log(f"[{b.id}] 整理建议失败：{exc}")
                self._send({"ok": False, "error": f"{type(exc).__name__}: {exc}"}, 500)
                return
            self._send({"ok": True, "brain": b.id, **r})
        elif path == "/sleep-replay":
            # 2026-10-30 睡眠回放 + 做梦：影子整理，只写 .索引/ 下的影子文件，不碰记忆文件。
            b = self._brain(body.get("brain"))
            if b is None:
                return
            if body.get("dryRun", True) is not True:
                self._send({"ok": False, "brain": b.id, "error": "现在只做影子整理（dryRun 只能是 true）；真的合并 / 归档还没开放，老大定"}, 400)
                return
            if not b.db.exists():
                self._send({"ok": False, "brain": b.id, "error": "这个脑子还没有索引"}, 503)
                return
            phases = body.get("phases") or list(brain_sleep.PHASES)
            if not isinstance(phases, list) or not all(p in brain_sleep.PHASES for p in phases):
                self._send({"ok": False, "brain": b.id, "error": f"phases 只认 {list(brain_sleep.PHASES)}"}, 400)
                return
            try:
                r = brain_sleep.sleep_replay(b, phases=phases, sleep_id=body.get("sleepId") or None, save=body.get("save") is not False)
            except Exception as exc:  # noqa: BLE001
                log(f"[{b.id}] 睡眠整理失败：{exc}")
                traceback.print_exc()
                self._send({"ok": False, "error": f"{type(exc).__name__}: {exc}"}, 500)
                return
            if r.get("ok"):
                c = r.get("counts") or {}
                log(f"[{b.id}] 睡眠整理（{r.get('sleepId')}，影子）：加固 {c.get('reinforced')}、温习 {c.get('reviewed')}、可合并 {c.get('mergeGroups')} 组、"
                    f"该淡化 {c.get('fade')}、梦 {c.get('dreamFragments')} 段，{r.get('tookMs')}ms")
                store_sync(b)       # 睡眠整理报告 / 梦也是事件，顺手进记忆库
            self._send(r, 200 if r.get("ok") else 503)
        elif path == "/digest-day":
            # 2026-10-30 见闻整理：真写 日子/见闻/<日期>.md（只新增 / 重写当天那一份，不碰别的文件）
            b = self._brain(body.get("brain"))
            if b is None:
                return
            day = body.get("day") or None
            if day is not None and not re.fullmatch(r"20\d{2}-\d{2}-\d{2}", str(day)):
                self._send({"ok": False, "brain": b.id, "error": "day 要写成 2026-10-30 这样"}, 400)
                return
            try:
                r = brain_digest.digest_day(b, day=day, days=body.get("days") or 2, write=body.get("dryRun") is not True)
            except Exception as exc:  # noqa: BLE001
                log(f"[{b.id}] 见闻整理失败：{exc}")
                traceback.print_exc()
                self._send({"ok": False, "error": f"{type(exc).__name__}: {exc}"}, 500)
                return
            if r.get("written"):
                log(f"[{b.id}] 见闻整理：写了 {r['written']} 份，共 {r['entries']} 条")
            self._send(r)
        elif path == "/dreams":
            # 同 GET /dreams（brain-client.js 只有 postJson，醒来时取梦的那头不用另写 GET）
            b = self._brain(body.get("brain"))
            if b is None:
                return
            try:
                n = max(1, min(30, int(body.get("n") or 5)))
            except (TypeError, ValueError):
                n = 5
            self._send(brain_sleep.recent_dreams(b, n=n))
        elif path == "/self-read":
            # 2026-11-06 记#5：她自己翻的（memory_read、memory_search、qq_recall、姐姐 Read 脑子里的文件）也算想起
            b = self._brain(body.get("brain"))
            if b is None:
                return
            items = body.get("items")
            if not isinstance(items, list):
                self._send({"ok": False, "error": "items 要是数组"}, 400)
                return
            try:
                n = brain_sleep.log_self_read(b, items, how=str(body.get("how") or "read")[:12], query=str(body.get("query") or ""))
            except Exception as exc:  # noqa: BLE001
                log(f"[{b.id}] 记 self-read 失败：{exc}")
                self._send({"ok": False, "error": f"{type(exc).__name__}: {exc}"}, 500)
                return
            self._send({"ok": True, "brain": b.id, "logged": n})
        elif path == "/remember-moment":
            b = self._brain(body.get("brain"))
            if b is None:
                return
            # 瞬间文件一变，指纹就变；rebuild 里没变的块沿用旧向量，只给新瞬间算向量，所以很快。已经在建了就交给那个线程。
            ok = rebuild(b)
            self._send({"ok": bool(ok), "brain": b.id, "chunks": state_of(b)["chunks"]})
        elif path in ("/events", "/store/sync", "/store/recall-compare") and brain_store is not None:
            # 2026-10-30 记忆库：事件只入队（单写者线程写，见 store.py），同步 / 影子召回对比不改现有 /recall 的任何返回
            code, obj = brain_store.handle_http("POST", path, {}, body, model=_model_state["model"])
            self._send(obj, code)
        elif path == "/rebuild":
            if body.get("brain"):
                b = self._brain(body.get("brain"))
                if b is None:
                    return
                ok = rebuild(b, force=True)
                self._send({"ok": ok, "brain": b.id, "chunks": state_of(b)["chunks"], "error": state_of(b)["error"]})
            else:
                res = {bid: rebuild(b, force=True) for bid, b in memindex.config().brains.items()}
                self._send({"ok": all(res.values()), "brains": {bid: {"ok": ok, "chunks": state_of(b)["chunks"]}
                                                                for (bid, b), ok in zip(memindex.config().brains.items(), res.values())}})
        else:
            self._send({"ok": False, "error": "not found"}, 404)


def main():
    setup_stdio()
    for b in memindex.config().brains.values():
        state_of(b)
        # 2026-11-06 记#4：记忆强度的老指纹搬到新写法。要在写线程把库里的行换掉之前做（换掉之后也能跑，老 → 新留在 kv 里）；失败不影响服务
        try:
            r = brain_sleep.migrate_moment_th(b)
            if not r.get("skipped"):
                log(f"[{b.id}] 记忆强度换指纹：{r}")
        except Exception as exc:  # noqa: BLE001
            log(f"[{b.id}] 记忆强度换指纹失败（不影响服务，下次起来再试）：{exc}")
    if brain_store is not None:             # 2026-10-30 记忆库的写者线程 + 定时同步（失败不影响服务）
        try:
            brain_store.get_writer(log=log)
            brain_store.start_ticker()
        except Exception as exc:  # noqa: BLE001
            log(f"记忆库没起来（不影响检索）：{exc}")
    # 先让 HTTP 起来（health 立刻可答），模型在后台慢慢加载。小鲸鱼先建，姐姐接着建。
    threading.Thread(target=build_all, daemon=True, name="build").start()
    threading.Thread(target=watch_loop, daemon=True, name="watch").start()
    threading.Thread(target=graph_warm_loop, daemon=True, name="graph-warm").start()
    shared_ocr.start()  # 后台把认字热好，不挡服务起来
    srv = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    log(f"listening on 127.0.0.1:{PORT}")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        log("收到中断，退出")
    finally:
        srv.server_close()


if __name__ == "__main__":
    main()
