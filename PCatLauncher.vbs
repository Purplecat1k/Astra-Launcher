Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")
baseDir = fso.GetParentFolderName(WScript.ScriptFullName)
pyw = baseDir & "\.python\pythonw.exe"
app = baseDir & "\backend\app.py"
shell.CurrentDirectory = baseDir
shell.Run """" & pyw & """ """ & app & """", 0, False
