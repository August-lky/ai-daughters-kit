@echo off
rem Manual run of the idle-session release, same rules as the scheduled task. ASCII only: cmd misreads non-ASCII batch lines.
"C:\Program Files\nodejs\node.exe" "E:\qq-bridge\scripts\claude-idle-reaper.mjs" once
pause
