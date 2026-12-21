# 启动小鲸鱼的全部服务：SnowLuma → qq-bridge → 采集器 / 记忆服务 / 克劳德姐姐
# 由桌面快捷方式调用，运行在 explorer 下，不依附 DSH 的进程组。

$ErrorActionPreference = 'SilentlyContinue'

# 2026-10-30：用「以管理员身份运行」拉起来的话，SnowLuma / DSH / 桥接全是高权限，妈妈之后就没法重启它们。
# 发现自己是管理员，就借 explorer（普通权限）重新开一次，自己退出。
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if ($isAdmin -and -not $env:QQB_NO_DEELEVATE) {
  Write-Host '这个窗口是管理员权限，换成普通权限重新开一次（不用管理员也能把她们叫起来）...'
  Start-Process explorer.exe -ArgumentList '"D:\qq-bridge\start-services.bat"'
  Start-Sleep -Seconds 3
  exit
}
$node = 'C:\Program Files\nodejs\node.exe'
$script:ok = $true

# 用 netstat 而不是 Get-NetTCPConnection：这台机器上后者会偶发返回空数组，
# 明明端口在监听却判成"没起来"，于是重复拉起第二个进程（bind 失败、日志里一堆 EADDRINUSE）。
function Test-Port([int]$port) {
  $hit = netstat -ano | Select-String -Pattern ":$port\s+.*LISTENING"
  return [bool]$hit
}

function Wait-Port([int]$port, [int]$seconds) {
  for ($i = 0; $i -lt $seconds; $i++) {
    Start-Sleep -Seconds 1
    if (Test-Port $port) { return $true }
  }
  return $false
}

Write-Host '=============================='
Write-Host ' 小鲸鱼服务启动'
Write-Host '=============================='

# ── 0. 等 QQ 客户端（SnowLuma 靠 hook QQ 进程工作） ────────────────────────
if (-not (Get-Process -Name 'QQ' -ErrorAction SilentlyContinue)) {
  Write-Host '[等待] QQ 还没起来，最多等 60 秒 ...'
  for ($i = 0; $i -lt 30; $i++) {
    Start-Sleep -Seconds 2
    if (Get-Process -Name 'QQ' -ErrorAction SilentlyContinue) { break }
  }
  if (-not (Get-Process -Name 'QQ' -ErrorAction SilentlyContinue)) {
    Write-Host '[启动] QQ 一直没起来，尝试启动 ...'
    Start-Process 'D:\QQ\QQ.exe' -ArgumentList '/background' -ErrorAction SilentlyContinue
    Start-Sleep -Seconds 20
  }
}
if (Get-Process -Name 'QQ' -ErrorAction SilentlyContinue) { Write-Host '[完成] QQ 已在运行' }
else { Write-Host '[警告] QQ 没起来，SnowLuma 可能连不上' }

# ── 1. SnowLuma（QQ 协议端） ───────────────────────────────────────────────
if (Test-Port 3001) {
  Write-Host '[跳过] SnowLuma 已在运行'
} else {
  Write-Host '[启动] SnowLuma ...'
  Start-Process -FilePath $node -ArgumentList 'index.mjs' `
    -WorkingDirectory 'D:\SnowLuma' `
    -RedirectStandardOutput 'D:\SnowLuma\snowluma-run.log' `
    -RedirectStandardError 'D:\SnowLuma\snowluma-err.log' `
    -WindowStyle Hidden
  # 2026-10-30：SnowLuma 要等 QQ 两个号都登录好才挂上去，开机后实测两分半，原来只等 45 秒就判失败
  Write-Host '        （要等 QQ 两个号都登录好，开机后可能要两三分钟）'
  if (Wait-Port 3001 300) { Write-Host '[完成] SnowLuma 已就绪（妹妹的号）' }
  else { Write-Host '[失败] SnowLuma 五分钟没挂上，QQ 里两个号都登录了吗？'; $script:ok = $false }
}
# 姐姐的号是 3011，晚一点点才起；不等它的话姐姐一启动就连不上、直接退出
if (-not (Test-Port 3011)) {
  if (Wait-Port 3011 120) { Write-Host '[完成] SnowLuma 已就绪（姐姐的号）' }
  else { Write-Host '[失败] 姐姐的号两分钟没挂上，QQ 里她的号登录了吗？'; $script:ok = $false }
}

# ── 1.4 候潮岛 ──────────────────────────────────────────────
# 2026-12-01 老大：岛搬到服务器上（地址在 src\houchao-key.mjs），本机不再起本地岛（原来这里拉起 start-houchao-island-hidden.vbs，旧的见 .bak-server-1201）。

# ── 1.5 DSH（妹妹的大脑，桥接要连它；2026-10-30 老大：一键全部叫起来，这一步原来没有） ──────────
if (Test-Port 3080) {
  Write-Host '[跳过] DSH 已在运行'
} else {
  Write-Host '[启动] DSH ...'
  Start-Process -FilePath 'D:\DSH Tauri\deepseek-harness-desktop.exe' -WorkingDirectory 'D:\DSH Tauri'
  if (Wait-Port 3080 120) { Write-Host '[完成] DSH 已就绪' }
  else { Write-Host '[失败] DSH 端口 3080 两分钟没起来'; $script:ok = $false }
}

# ── 2. qq-bridge（DSH 与 QQ 之间的桥） ─────────────────────────────────────
if (Test-Port 3100) {
  Write-Host '[跳过] qq-bridge 已在运行'
} else {
  $lock = 'D:\qq-bridge\state\bridge.lock'
  if (Test-Path $lock) {
    $lockPid = (Get-Content $lock -Raw).Trim()
    if (-not (Get-Process -Id $lockPid -ErrorAction SilentlyContinue)) {
      Remove-Item $lock -Force
      Write-Host '[清理] 发现过期锁文件，已删除'
    }
  }
  Write-Host '[启动] qq-bridge ...'
  Start-Process -FilePath $node -ArgumentList 'src/bridge.js' `
    -WorkingDirectory 'D:\qq-bridge' `
    -RedirectStandardOutput 'D:\qq-bridge\bridge-run.log' `
    -RedirectStandardError 'D:\qq-bridge\bridge-err.log' `
    -WindowStyle Hidden
  if (Wait-Port 3100 45) { Write-Host '[完成] qq-bridge 已就绪' }
  else { Write-Host '[失败] qq-bridge 端口 3100 未起来'; $script:ok = $false }
}

# ── 2.5 电脑活动采集（她"看主人在干嘛"） ──────────────────────────────────
$pcWatch = Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -like '*pc-watch.ps1*' }
if ($pcWatch) {
  Write-Host '[跳过] 电脑活动采集器已在运行'
} else {
  Write-Host '[启动] 电脑活动采集器 ...'
  Start-Process -FilePath 'wscript.exe' -ArgumentList '"D:\qq-bridge\start-pc-watch-hidden.vbs"' -WindowStyle Hidden
  Start-Sleep -Seconds 2
  $pcWatch2 = Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -like '*pc-watch.ps1*' }
  if ($pcWatch2) { Write-Host '[完成] 采集器已启动' } else { Write-Host '[提示] 采集器没起来，检查 pc-watch.ps1' }
}

# ── 2.6 记忆服务（两个人的脑子的索引，常驻；2026-10-29 搬到 brain/service.py，一个服务多个 brain） ───────────────────────────────
# 模型只加载一次，本子改了自动重建向量索引。没起来时 memory_recall 会退回
# 旧的 spawn 方式（能查，但每次要等几十秒）。
if (Test-Port 3210) {
  Write-Host '[跳过] 记忆服务已在运行'
} else {
  Write-Host '[启动] 记忆服务 ...'
  # 2026-11-02：借 explorer 起（跟 restart-memory.ps1 一样）。这个脚本要是从 DSH / Claude 会话里跑的，wscript 会跟着挂在那个进程组下，那边一关它就没了（11-01 晚掉线 12 小时）。
  Start-Process explorer.exe -ArgumentList '"D:\qq-bridge\start-memory-hidden.vbs"'
  if (Wait-Port 3210 40) { Write-Host '[完成] 记忆服务已就绪' }
  else { Write-Host '[提示] 记忆服务还在加载模型，稍等（看 brain\service.log）' }
}

# ── 2.62 图书馆服务（控制台里「图书馆」那一页要用；2026-10-30 老大） ─────────────────────────
# 开源核心 D:\digital-life-library 的 serve，只听 127.0.0.1:3212；数据在 library\data，令牌它自己生成在 library\data\server.token。
# 她们读书、查梗走各自的工具，不走这个服务，所以它没起来不影响她们，只是控制台的图书馆页暂时看不了（不算启动失败）。
if (Test-Port 3212) {
  Write-Host '[跳过] 图书馆服务已在运行'
} else {
  Write-Host '[启动] 图书馆服务 ...'
  New-Item -ItemType Directory -Force -Path 'D:\qq-bridge\library\state' | Out-Null
  $env:PYTHONPATH = 'D:\digital-life-library'
  $env:PYTHONUTF8 = '1'
  Start-Process -FilePath 'python' -ArgumentList '-X', 'utf8', '-m', 'dlolib', '--home', 'D:\qq-bridge\library\data', 'serve', '--port', '3212' `
    -WorkingDirectory 'D:\qq-bridge' `
    -RedirectStandardOutput 'D:\qq-bridge\library\state\library-run.log' `
    -RedirectStandardError 'D:\qq-bridge\library\state\library-err.log' `
    -WindowStyle Hidden
  if (Wait-Port 3212 20) { Write-Host '[完成] 图书馆服务已就绪' }
  else { Write-Host '[提示] 图书馆服务没起来（只影响控制台的图书馆页），看 library\state\library-err.log' }
}

# （2.63 候潮岛挪到 1.5 DSH 前面了，见上面 1.4）

# ── 2.65 她们的嗓子（肥鱼 CosyVoice3）：不在开机时启动 ────────────────────
# 2026-10-25 主人：只在她们要发语音时启用、不用就关。src/voice-service.js 用到时拉起，空闲 5 分钟自己退出。

# ── 2.7 克劳德姐姐（另一个 QQ 号上的 Claude，陪她说话） ─────────────────
$sister = Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -like '*sister.mjs*' }
if ($sister) {
  Write-Host '[跳过] 克劳德姐姐已在运行'
} else {
  # 妈妈趁她没起来时留的话（sister/state/mom-note-pending.txt）：写进她的状态文件，醒来第一轮看到；用完就删
  $pending = 'D:\qq-bridge\sister\state\mom-note-pending.txt'
  if (Test-Path $pending) {
    & $node -e "const fs=require('fs');const f='D:/qq-bridge/sister/state/sister-state.json';const p='D:/qq-bridge/sister/state/mom-note-pending.txt';const n=fs.readFileSync(p,'utf8').trim();if(n){const s=JSON.parse(fs.readFileSync(f,'utf8'));s.momNote=s.momNote?s.momNote+'\n'+n:n;fs.writeFileSync(f+'.tmp',JSON.stringify(s,null,2));fs.renameSync(f+'.tmp',f);}fs.unlinkSync(p);"
    if (-not (Test-Path $pending)) { Write-Host '[完成] 妈妈留给姐姐的话已经放好' } else { Write-Host '[提示] 妈妈的留话没放进去，文件还在' }
  }
  Write-Host '[启动] 克劳德姐姐 ...'
  Start-Process -FilePath 'wscript.exe' -ArgumentList '"D:\qq-bridge\sister\start-sister-hidden.vbs"' -WindowStyle Hidden
}

# ── 2.8 三妹（GPT，第三个 QQ 号，2026-12-15 住进来；脑子是本机商店版 Codex，用老大的 Codex 账号额度） ─────────
$sanmei = Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -like '*sanmei.mjs*' }
if ($sanmei) {
  Write-Host '[跳过] 三妹已在运行'
} else {
  Write-Host '[启动] 三妹 ...'
  Start-Process -FilePath 'wscript.exe' -ArgumentList '"D:\qq-bridge\sanmei\start-sanmei-hidden.vbs"' -WindowStyle Hidden
}

# 模拟器那一步删了（主人 2026-10-24：安卓模拟器不用了，开机别再拉起来占内存）

# ── 3. 最后点一遍名（两个号都要连上 QQ；没登录的话 SnowLuma 那边连不上，要老大在 QQ 里登录一下） ──────────
Start-Sleep -Seconds 15
Write-Host ''
Write-Host '------ 点名 ------'
foreach ($c in @(@{n='SnowLuma（QQ 连接）';p=3001}, @{n='DSH';p=3080}, @{n='桥接 / 控制台';p=3100}, @{n='姐姐';p=3101}, @{n='记忆服务';p=3210})) {
  if (Test-Port $c.p) { Write-Host ("  OK   " + $c.n) } else { Write-Host ("  XX   " + $c.n + "（端口 " + $c.p + " 没起来）"); $script:ok = $false }
}
if (Test-Port 3212) { Write-Host '  OK   图书馆服务（控制台的图书馆页用）' } else { Write-Host '  --   图书馆服务没起来（只影响控制台的图书馆页，她们读书不受影响）' }
# 只看最后一次启动之后的日志（原来整段里有旧的「已连接」就判 OK，姐姐启动失败也显示 OK）
$sisterLog = Get-Content 'D:\qq-bridge\sister\state\sister.log' -Tail 300 -Encoding UTF8 -ErrorAction SilentlyContinue
$lastStart = ($sisterLog | Select-String '克劳德姐姐启动' | Select-Object -Last 1).LineNumber
if ($lastStart) { $sisterLog = $sisterLog[($lastStart - 1)..($sisterLog.Count - 1)] }
if (($sisterLog -match 'QQ 已连接') -and -not ($sisterLog -match '启动失败')) { Write-Host '  OK   姐姐的 QQ 号' } else { Write-Host '  ??   姐姐的 QQ 号还没连上（QQ 里她的号登录了吗？）' }
$bridgeLog = Get-Content 'D:\qq-bridge\state\bridge.log' -Tail 400 -Encoding UTF8 -ErrorAction SilentlyContinue
$lastBoot = ($bridgeLog | Select-String '桥接已启动' | Select-Object -Last 1).LineNumber
if ($lastBoot) { $bridgeLog = $bridgeLog[($lastBoot - 1)..($bridgeLog.Count - 1)] }
if ($bridgeLog -match 'SnowLuma 已连接') { Write-Host '  OK   妹妹的 QQ 号' } else { Write-Host '  ??   妹妹的 QQ 号还没连上（QQ 里她的号登录了吗？）' }
$sanmeiLog = Get-Content 'D:\qq-bridge\sanmei\state\sanmei.log' -Tail 200 -Encoding UTF8 -ErrorAction SilentlyContinue
$lastUp = ($sanmeiLog | Select-String '三妹起来了' | Select-Object -Last 1).LineNumber
if ($lastUp) { $sanmeiLog = $sanmeiLog[($lastUp - 1)..($sanmeiLog.Count - 1)] }
if ($sanmeiLog -match 'QQ 已连接') { Write-Host '  OK   三妹的 QQ 号' } else { Write-Host '  ??   三妹的 QQ 号还没连上（SnowLuma 后台挂上她的号了吗？端口 3021）' }

Write-Host ''
if ($script:ok) {
  Write-Host '全部就绪。控制台：http://127.0.0.1:3100'
} else {
  Write-Host '有服务没起来，看 D:\SnowLuma\*.log 或 D:\qq-bridge\*.log'
}
Write-Host ''
Write-Host "（本窗口 20 秒后自动关闭）"
Start-Sleep -Seconds 20
