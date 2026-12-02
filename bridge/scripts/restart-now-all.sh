#!/usr/bin/env bash
# 立刻重启 姐姐 + 桥接 + 记忆服务（不等闲；老大说「立刻重启」时用）。DSH 不动。
# 2026-11-06：放进 scripts/，因为 scratchpad 会被 clean-temp 清掉。
cd /e/qq-bridge
LOG=state/bridge.log
node scripts/maintenance.mjs on 10 restart
OFF=$(stat -c %s "$LOG")
powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | ? { \$_.CommandLine -like '*sister.mjs*' -or \$_.CommandLine -like '*src/bridge.js*' } | % { Stop-Process -Id \$_.ProcessId -Force }"
powershell -NoProfile -Command "Get-CimInstance Win32_Process | ? { (\$_.Name -eq 'python.exe' -and \$_.CommandLine -like '*service.py*') -or (\$_.Name -eq 'cmd.exe' -and \$_.CommandLine -like '*python service.py*') } | % { Stop-Process -Id \$_.ProcessId -Force -EA SilentlyContinue }"
sleep 3
# 给姐姐留话：SISTER_NOTE="…" bash scripts/restart-now-all.sh。她的状态在内存里，运行时写文件会被盖掉，只能趁停着写（momNote，叫醒时带一次）。
if [ -n "$SISTER_NOTE" ]; then node -e "const fs=require('fs'),f='sister/state/sister-state.json',s=JSON.parse(fs.readFileSync(f,'utf8'));s.momNote=process.env.SISTER_NOTE;fs.writeFileSync(f+'.tmp',JSON.stringify(s,null,2));fs.renameSync(f+'.tmp',f);console.log('momNote written')"; fi
if [ -n "$PATCH_SCRIPT" ]; then node "$PATCH_SCRIPT" || echo "patch 失败（照常启动）"; fi  # 2026-11-27：停着的空档跑一次数据修正
cp brain/service.log brain/service.log.prev
explorer.exe 'E:\qq-bridge\start-memory-hidden.vbs'
explorer.exe 'E:\qq-bridge\start-bridge-hidden.vbs'
explorer.exe 'E:\qq-bridge\sister\start-sister-hidden.vbs'
for i in $(seq 1 60); do tail -c +$((OFF+1)) "$LOG" | grep -q "DSH 已就绪" && { echo "bridge up"; break; }; sleep 3; done
for i in $(seq 1 30); do tail -c +$((OFF+1)) "$LOG" | grep -q "SnowLuma 已连接" && { echo "snowluma ok"; break; }; sleep 2; done
node scripts/maintenance.mjs off
sleep 5
grep "克劳德姐姐启动" sister/state/sister.log | tail -1 | cut -c1-60
grep "QQ 已连接" sister/state/sister.log | tail -1 | cut -c1-60
echo "memsvc: $(powershell -NoProfile -Command "(Get-CimInstance Win32_Process | ? { \$_.Name -eq 'python.exe' -and \$_.CommandLine -like '*service.py*' } | Measure).Count" | tr -d '\r')"
head -3 brain/service.log
