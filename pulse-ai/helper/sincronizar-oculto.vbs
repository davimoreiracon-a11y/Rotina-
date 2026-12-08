' Pulse AI - roda Sincronizar.bat sem abrir janela (usado pela sincronizacao automatica).
Set fso = CreateObject("Scripting.FileSystemObject")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
Set sh = CreateObject("WScript.Shell")
sh.CurrentDirectory = dir
sh.Run "cmd /c """"" & dir & "\Sincronizar.bat"" auto""", 0, True
