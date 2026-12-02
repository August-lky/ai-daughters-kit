"""
梗本的拼音助手（src/meme-book.js 的 createPinyinProvider 起它，常驻，一行进一行出）。

用来认谐音梗：把一段文字变成「每个字一个无声调音节」的数组，由 Node 那边比较。
  进  {"id": 1, "texts": ["听雨的声音", "abc"]}
  出  {"id": 1, "out": [["ting","yu","de","sheng","yin"], ["a","b","c"]]}
启动时先说一行 {"ready": true}；pypinyin 导入不了就说 {"ready": false} 然后退出（Node 那边从此跳过谐音这一步）。
非汉字的字符原样一字一项，所以输出长度等于输入的字数（对不上的 Node 那边会丢掉）。
"""
import json
import sys


def _say(obj):
    sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def main():
    try:
        sys.stdin.reconfigure(encoding="utf-8")
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:  # noqa: BLE001
        pass
    try:
        from pypinyin import Style, lazy_pinyin
    except Exception:  # noqa: BLE001
        _say({"ready": False, "reason": "no pypinyin"})
        return
    _say({"ready": True})
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        rid = None
        try:
            req = json.loads(line)
            rid = req.get("id")
            texts = [str(t) for t in (req.get("texts") or [])][:50]
            out = [lazy_pinyin(t, style=Style.NORMAL, errors=lambda x: list(x)) for t in texts]
            _say({"id": rid, "out": out})
        except Exception as e:  # noqa: BLE001
            _say({"id": rid, "error": str(e)[:200]})


if __name__ == "__main__":
    main()
