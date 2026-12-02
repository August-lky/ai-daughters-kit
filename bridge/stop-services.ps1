# 把姐妹俩的后台全部关掉（2026-10-30）：SnowLuma、DSH、桥接、记忆服务、电脑活动采集、姐姐。
# 不关 QQ（两个号要保持登录）。关完双击「一键叫醒姐妹」（不要用管理员身份）重新叫起来。
# 如果她们是被「以管理员身份运行」拉起来的，这个脚本也要右键「以管理员身份运行」才关得掉。

$ErrorActionPreference = 'SilentlyContinue'
Write-Host '=============================='
Write-Host ' 关掉姐妹俩的后台'
Write-Host '=============================='

$all = Get-CimInstance Win32_Process
function Stop-Match([string]$label, [scriptblock]$pick) {
  $hits = @($all | Where-Object $pick)
  if (-not $hits.Count) { Write-Host "[跳过] $label 没在跑"; return }
  foreach ($p in $hits) { taskkill /PID $p.ProcessId /T /F | Out-Null }
  Start-Sleep -Milliseconds 500
  $left = @(Get-CimInstance Win32_Process | Where-Object { $hits.ProcessId -contains $_.ProcessId })
  if ($left.Count) { Write-Host "[失败] $label 关不掉（要用管理员身份运行这个脚本）" } else { Write-Host "[完成] $label 已关" }
}

Stop-Match '克劳德姐姐' { $_.Name -eq 'node.exe' -and $_.CommandLine -like '*sister.mjs*' }
Stop-Match '桥接' { $_.Name -eq 'node.exe' -and ($_.CommandLine -like '*src/bridge.js*' -or $_.CommandLine -like '*src?bridge.js*') }
# 记忆服务的命令行只是 python service.py（工作目录在 brain\），按它占的端口 3210 认，连同外面那层 cmd 一起关
$memPids = @(netstat -ano | Select-String ':3210\s+.*LISTENING' | ForEach-Object { ($_.Line.Trim() -split '\s+')[-1] } | Select-Object -Unique)
$memParents = @($all | Where-Object { $memPids -contains [string]$_.ProcessId } | ForEach-Object { [string]$_.ParentProcessId })
Stop-Match '记忆服务' { ($memPids -contains [string]$_.ProcessId) -or (($memParents -contains [string]$_.ProcessId) -and $_.Name -eq 'cmd.exe') }
# 图书馆服务（控制台图书馆页用）的命令行是 python -m dlolib ... serve，按它占的端口 3212 认
$libPids = @(netstat -ano | Select-String ':3212\s+.*LISTENING' | ForEach-Object { ($_.Line.Trim() -split '\s+')[-1] } | Select-Object -Unique)
Stop-Match '图书馆服务' { $libPids -contains [string]$_.ProcessId }
Stop-Match '电脑活动采集' { $_.Name -eq 'powershell.exe' -and $_.CommandLine -like '*pc-watch.ps1*' }
Stop-Match 'DSH' { $_.Name -eq 'deepseek-harness-desktop.exe' }
# SnowLuma 的命令行只是 node index.mjs，按它占的端口（3001 / 5099）认
$slPids = @(netstat -ano | Select-String ':(3001|5099)\s+.*LISTENING' | ForEach-Object { ($_.Line.Trim() -split '\s+')[-1] } | Select-Object -Unique)
Stop-Match 'SnowLuma' { $slPids -contains [string]$_.ProcessId }

Remove-Item 'E:\qq-bridge\state\bridge.lock' -Force -ErrorAction SilentlyContinue
Write-Host ''
Write-Host '关好了。现在双击桌面「一键叫醒姐妹」（直接双击，不要用管理员身份）。'
Write-Host '（本窗口 15 秒后自动关闭）'
Start-Sleep -Seconds 15
