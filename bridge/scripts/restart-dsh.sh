#!/usr/bin/env bash
# 重启 DSH + 桥接（+ 加 --edge 时连抖音专用 Edge 一起重开）。不动姐姐、语音服务。
# 2026-10-26：重启前记下她是不是在自动刷抖音，重启完接着开一轮（主人：「重启按理来说应该还是走的自动刷抖音这个流程」）。
# 步骤：等她闲 → 挂维护标记 → 停桥接和 DSH →（--edge）关专用 Edge 和 browser-host → 经 explorer 拉起 DSH（不挂在调用者的进程树下）
#       → 等抖音私信服务 started / start_failed → 拉起桥接 → 等「DSH 已就绪」「SnowLuma 已连接」→ 图书馆服务（127.0.0.1:3212）没在听就拉起来
#       → 原来在刷就 /watch/start → 私信自动回复想开就核对心跳（douyin-chat.mjs ensure）→ 撤维护标记。
# 用法：bash scripts/restart-dsh.sh [--edge | --bridge-only]
#   --bridge-only：只重启桥接（只改了 src/ 时用），DSH 和自动刷都不动。
ROOT=/e/qq-bridge
F=~/.dsh/profiles/tauri/node_modules/dsh-douyin-browser-local/state/chat-events.jsonl
LOG=$ROOT/bridge-run.log
EDGE=0; [ "$1" = "--edge" ] && EDGE=1
if [ "$1" = "--bridge-only" ]; then
  node $ROOT/scripts/wait-fish-idle.mjs 75 900
  node $ROOT/scripts/maintenance.mjs on 10 restart
  OFF=$(stat -c %s "$LOG")
  powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | ? { \$_.CommandLine -like '*src/bridge.js*' } | % { Stop-Process -Id \$_.ProcessId -Force }"
  sleep 3
  explorer.exe 'E:\qq-bridge\start-bridge-hidden.vbs'
  for i in $(seq 1 60); do tail -c +$((OFF+1)) "$LOG" | grep -q "DSH 已就绪" && { echo "bridge up"; break; }; sleep 3; done
  for i in $(seq 1 30); do tail -c +$((OFF+1)) "$LOG" | grep -q "SnowLuma 已连接" && { echo "snowluma ok"; break; }; sleep 2; done
  node $ROOT/scripts/maintenance.mjs off
  exit 0
fi

node $ROOT/scripts/wait-fish-idle.mjs 75 900
node $ROOT/scripts/maintenance.mjs on 20 restart
WATCHING=$(node $ROOT/scripts/douyin-watch.mjs running)
echo "自动刷抖音：$WATCHING"
N=$(wc -l < "$F")
OFF=$(stat -c %s "$LOG")
powershell -NoProfile -Command "Get-CimInstance Win32_Process | ? { (\$_.Name -eq 'node.exe' -and (\$_.CommandLine -like '*src/bridge.js*' -or \$_.CommandLine -like '*--port 3080*')) -or \$_.Name -like 'deepseek-harness-desktop*' } | % { Stop-Process -Id \$_.ProcessId -Force }"
sleep 3
if [ $EDGE = 1 ]; then
  powershell -NoProfile -Command "Get-CimInstance Win32_Process | ? { (\$_.Name -eq 'msedge.exe' -and \$_.CommandLine -like '*\\.dsh\\douyin-browser\\*') -or (\$_.Name -eq 'node.exe' -and \$_.CommandLine -like '*dsh-douyin-browser-local*browser-host.mjs*') } | % { Stop-Process -Id \$_.ProcessId -Force -EA SilentlyContinue }"
  sleep 2
fi
# 2026-12-01 老大：候潮岛搬到服务器上（地址在 src/houchao-key.mjs），本地 3218 停了不再起，这里原来「没在听就拉起本地岛」那段拿掉了（旧的见 .bak-server-1201）。
# 2026-11-27：旧 DSH 还没退干净、3080 还被占着就拉起新的，新 DSH 会换到 3081，桥接只认 3080，连不上、消息在队列里丢。
# 等 3080 空出来（最多 30 秒）；还占着就把占着它的进程停掉再拉起。
for i in $(seq 1 30); do netstat -ano | grep -qE '127.0.0.1:3080 .*LISTENING' || break; sleep 1; done
if netstat -ano | grep -qE '127.0.0.1:3080 .*LISTENING'; then
  P=$(netstat -ano | grep -E '127.0.0.1:3080 .*LISTENING' | awk '{print $NF}' | head -1)
  echo "3080 还被 $P 占着，停掉它"
  powershell -NoProfile -Command "Stop-Process -Id $P -Force -EA SilentlyContinue"
  sleep 3
fi
explorer.exe 'E:\DSH Tauri\deepseek-harness-desktop.exe'
for i in $(seq 1 80); do
  NEW=$(tail -n +$((N+1)) "$F" | grep -oE '"type":"service\.(started|start_failed)"' | tail -1)
  [ -n "$NEW" ] && break
  # 本机补丁 2026-11-05（dywatch）：chat-autostart.json 是 wanted:false 说明私信服务是被停的，DSH 起来不会自启，什么都不会写，别干等 4 分钟
  grep -q '"wanted": *false' "$(dirname "$F")/chat-autostart.json" 2>/dev/null && { NEW="私信自动回复是停着的（wanted:false），不等"; break; }
  sleep 3
done
echo "douyin: ${NEW:-4 分钟没等到}"
explorer.exe 'E:\qq-bridge\start-bridge-hidden.vbs'
for i in $(seq 1 60); do tail -c +$((OFF+1)) "$LOG" | grep -q "DSH 已就绪" && { echo "bridge up"; break; }; sleep 3; done
for i in $(seq 1 30); do tail -c +$((OFF+1)) "$LOG" | grep -q "SnowLuma 已连接" && { echo "snowluma ok"; break; }; sleep 2; done
# （候潮岛那段 11-25 挪到拉起 DSH 之前了）

# 2026-10-30 图书馆服务（127.0.0.1:3212，控制台的图书馆页用）：重启完 DSH 如果它没在听，就按 start-services.ps1 里 2.62 段同样的命令拉起来
# （开源核心 E:\digital-life-library 的 serve，PYTHONPATH 指过去，数据 library\data，日志写 library\state\）。
# 她们读书、查梗走各自的工具、不走这个服务，所以它起不来只影响控制台的图书馆页，不拦重启。
# 经 WMI 创建进程（父进程不是这个脚本，不挂在调用者的进程树 / Job Object 下，调用者退出它还在）；python 用绝对路径（WMI 起的进程不带用户 PATH）。
if netstat -ano | grep -qE ':3212 .*LISTENING'; then
  echo "library: 已在运行"
else
  mkdir -p $ROOT/library/state
  # 这段 PowerShell 只写 ASCII（Windows PowerShell 5.1 读不带 BOM 的输入会按本机代码页，中文可能吃掉引号）；说人话的提示在 bash 里。
  LIBRES=$(powershell -NoProfile -Command - <<'PS'
$py = (Get-Command python -ErrorAction SilentlyContinue).Source
if (-not $py) { Write-Output 'NOPY'; exit 0 }
$cmd = 'cmd.exe /c "set PYTHONPATH=E:\digital-life-library&& set PYTHONUTF8=1&& "' + $py + '" -X utf8 -m dlolib --home E:\qq-bridge\library\data serve --port 3212 > E:\qq-bridge\library\state\library-run.log 2> E:\qq-bridge\library\state\library-err.log"'
$si = New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ ShowWindow = [uint16]0 }
$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $cmd; CurrentDirectory = 'E:\qq-bridge'; ProcessStartupInformation = $si }
if ($r.ReturnValue -ne 0) { Write-Output ('CREATEFAIL ' + $r.ReturnValue) }
PS
)
  case "$LIBRES" in
    *NOPY*) echo "library: 找不到 python，没拉起图书馆服务（只影响控制台的图书馆页）" ;;
    *CREATEFAIL*) echo "library: 创建进程没成（$LIBRES），没拉起图书馆服务（只影响控制台的图书馆页）" ;;
    *)
      for i in $(seq 1 20); do netstat -ano | grep -qE ':3212 .*LISTENING' && { echo "library up"; break; }; sleep 1; done
      netstat -ano | grep -qE ':3212 .*LISTENING' || echo "library: 20 秒没等到（只影响控制台的图书馆页，看 library/state/library-err.log）" ;;
  esac
fi
if [ "$WATCHING" = "yes" ]; then sleep 5; node $ROOT/scripts/douyin-watch.mjs start; fi
# 本机补丁 2026-10-31（stalechat，备份 restart-dsh.sh.bak-stalechat-1031）：私信自动回复想开（chat-autostart.json wanted 不是 false）时，
# 核对它心跳新鲜；旧锁卡住（10-31 心跳停在 12:27:33、进程号还活着、/chat/start 报「另一个入口已经运行」）就等心跳过 60 秒再 /chat/start。最多等 5 分钟。
node $ROOT/scripts/douyin-chat.mjs ensure
node $ROOT/scripts/maintenance.mjs off
