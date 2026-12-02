' 隐藏窗口跑一次 claude-idle-reaper（计划任务 ClaudeIdleReaper 每 10 分钟调一次）。
Set sh = CreateObject("WScript.Shell")
sh.Run """C:\Program Files\nodejs\node.exe"" ""E:\qq-bridge\scripts\claude-idle-reaper.mjs"" once", 0, True
