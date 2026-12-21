' 三妹（GPT）：隐藏窗口启动 sanmei.mjs（跟 start-sister-hidden.vbs 同一个办法）
Set sh = CreateObject("WScript.Shell")
sh.CurrentDirectory = "D:\qq-bridge\sanmei"
sh.Run "cmd.exe /c ""D:\qq-bridge\sanmei\start-sanmei.bat""", 0, False
