' Run claude-idle-reaper once with a hidden window (task ClaudeIdleReaper, every 10 min).
' ASCII only. Node is looked up in order; if none is found, exit quietly (no error dialog).
Set sh = CreateObject("WScript.Shell")
Set fs = CreateObject("Scripting.FileSystemObject")
script = fs.GetParentFolderName(WScript.ScriptFullName) & "\claude-idle-reaper.mjs"
home = sh.ExpandEnvironmentStrings("%USERPROFILE%")
node = ""
For Each c In Array("C:\Program Files\nodejs\node.exe", home & "\.trae-runtime\node\node.exe")
  If node = "" And fs.FileExists(c) Then node = c
Next
If node = "" Or Not fs.FileExists(script) Then WScript.Quit 0
sh.Run """" & node & """ """ & script & """ once", 0, True
