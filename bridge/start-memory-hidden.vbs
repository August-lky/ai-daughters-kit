' Start the memory service (brain/service.py) fully hidden. One service, one model, several brains (whale + sister).
' (2026-10-29: moved from memory/service.py; keep this file ASCII only -- vbs/bat mangle non-ASCII paths.)
' Why wscript: a cmd/node/python started straight from DSH gets put in DSH's
' Job Object and dies together with it. wscript.exe is a GUI-subsystem parent,
' so the child survives DSH restarts -- same trick as start-bridge-hidden.vbs.
' (2026-11-02: that alone is not enough when the caller itself sits in a Job Object -- launch this file via explorer.exe.)
' 2026-11-02: keep the previous run's log as service.log.prev, so a crash still leaves its last lines behind.
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
logPath = "E:\qq-bridge\brain\service.log"
On Error Resume Next
If fso.FileExists(logPath) Then fso.CopyFile logPath, logPath & ".prev", True
On Error GoTo 0
sh.CurrentDirectory = "E:\qq-bridge\brain"
sh.Run "cmd.exe /c set PYTHONIOENCODING=utf-8& set PYTHONUTF8=1& python service.py > E:\qq-bridge\brain\service.log 2>&1", 0, False
