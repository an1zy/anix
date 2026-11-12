' Silent launcher: starts anix.exe with no console window at all.
Set sh = CreateObject("WScript.Shell")
sh.Run """" & CreateObject("Scripting.FileSystemObject").GetParentFolderName(WScript.ScriptFullName) & "\anix.exe""", 0, False
