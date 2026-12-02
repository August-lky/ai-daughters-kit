#!/usr/bin/env bash
# 等她闲下来，把姐姐、桥接、记忆服务、DSH 都重启一遍（2026-11-06）。
# 先后：等闲 → restart-now-all（姐姐 + 桥接 + 记忆服务）→ restart-dsh（DSH + 桥接，里面还会再等一次闲、挂维护标记）。
ROOT=/e/qq-bridge
cd "$ROOT" || exit 1
node scripts/wait-fish-idle.mjs 75 900
bash scripts/restart-now-all.sh
sleep 20
bash scripts/restart-dsh.sh
echo "全部重启完了"
