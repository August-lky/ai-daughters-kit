$pids = @(netstat -ano | Select-String ':3210\s+.*LISTENING' | ForEach-Object { ($_.Line.Trim() -split '\s+')[-1] } | Select-Object -Unique)
foreach ($p in $pids) { taskkill /PID $p /T /F | Out-Null }
Start-Sleep 2
Start-Process explorer.exe -ArgumentList '"E:\qq-bridge\start-memory-hidden.vbs"'
Write-Host '记忆服务已重启（普通权限）。本窗口 5 秒后关闭。'
Start-Sleep 5
