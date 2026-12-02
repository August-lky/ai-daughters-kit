# 哼唱的音高（2026-10-31 M21 小鲸鱼：「人哼一句歌，我想知道大概的音高和长短」）。src/hum-contour.js 调它：
# stdin 一段 JSON {path, maxSeconds}，读一段 wav，用 librosa 的 pyin 跟每一帧的音高，stdout 一行 JSON：
# {hop, seconds, midi: [每帧音高（半音，保留两位小数），没音高的帧是 null], loud: [每帧响不响 0/1]}。
# 用抖音插件那套本地音频环境里现成的 librosa（和 local_music.py 同一个），不新装包，只在本机 CPU 上跑，不往外发东西。
import json
import sys

import numpy as np
import librosa

SR = 16000
HOP = 320  # 20 毫秒一帧，够看出音的长短（256 慢三倍，听不出差别）
FRAME = 1024


def main():
    req = json.loads(sys.stdin.read() or '{}')
    y, _ = librosa.load(req['path'], sr=SR, mono=True, duration=float(req.get('maxSeconds', 20)))
    if len(y) < SR // 2:
        print(json.dumps({'hop': HOP / SR, 'seconds': len(y) / SR, 'midi': [], 'loud': []}))
        return
    # C2–C6：男声低哼到女声高音都在里面
    f0, voiced, prob = librosa.pyin(y, fmin=65.0, fmax=1050.0, sr=SR, frame_length=FRAME, hop_length=HOP)
    rms = librosa.feature.rms(y=y, frame_length=FRAME, hop_length=HOP)[0]
    n = min(len(f0), len(rms))
    # 「响」：比整段最响处低 30 dB 以内，算有声音的帧（静音和底噪不算进占比）
    loud = rms[:n] > max(1e-4, float(np.max(rms[:n])) * 10 ** (-30 / 20))
    midi = [round(float(librosa.hz_to_midi(f)), 2) if v and p >= 0.5 and not np.isnan(f) else None
            for f, v, p in zip(f0[:n], voiced[:n], prob[:n])]
    print(json.dumps({'hop': HOP / SR, 'seconds': round(len(y) / SR, 2), 'midi': midi, 'loud': [int(x) for x in loud]}))


if __name__ == '__main__':
    main()
