#!/usr/bin/env bash
# 重启三妹白珑（2026-12-16）：停 sanmei.mjs 和它带起来的 codex app-server（只停父进程是她的那几个，不碰老大自己的 Codex），
# 再用 explorer 拉起 start-sanmei-hidden.vbs（不挂在调用者的进程树上）。
cd /d/qq-bridge || exit 1
LOG=sanmei/state/sanmei.log
OFF=$(stat -c %s "$LOG" 2>/dev/null || echo 0)
powershell -NoProfile -Command "
\$p = Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | ? { \$_.CommandLine -like '*sanmei.mjs*' }
foreach (\$x in \$p) {
  \$kids = Get-CimInstance Win32_Process | ? { \$_.ParentProcessId -eq \$x.ProcessId }
  foreach (\$k in \$kids) { Get-CimInstance Win32_Process | ? { \$_.ParentProcessId -eq \$k.ProcessId } | % { Stop-Process -Id \$_.ProcessId -Force -EA SilentlyContinue }; Stop-Process -Id \$k.ProcessId -Force -EA SilentlyContinue }
  Stop-Process -Id \$x.ProcessId -Force -EA SilentlyContinue
  Write-Host ('stopped sanmei ' + \$x.ProcessId + ' kids ' + @(\$kids).Count)
}"
sleep 3
explorer.exe 'D:\qq-bridge\sanmei\start-sanmei-hidden.vbs'
for i in $(seq 1 40); do sleep 3; NEW=$(tail -c +$((OFF+1)) "$LOG" 2>/dev/null); [ -n "$NEW" ] && echo "$NEW" | grep -q -i "QQ\|连上\|启动\|ready" && break; done
tail -c +$((OFF+1)) "$LOG" | head -15 | cut -c1-160
echo "sanmei procs: $(powershell -NoProfile -Command "(Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | ? { \$_.CommandLine -like '*sanmei.mjs*' } | Measure).Count" | tr -d '\r')"
