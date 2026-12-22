# Removes a recognized Astra Launcher installation and sends removed items to Recycle Bin.
param([switch]$Confirmed, [switch]$PreserveData, [switch]$KeepDataInPlace, [int]$WaitForPid = 0)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName Microsoft.VisualBasic

function Get-CanonicalPath([string]$Path) {
    [IO.Path]::GetFullPath($Path).TrimEnd([IO.Path]::DirectorySeparatorChar, [IO.Path]::AltDirectorySeparatorChar)
}
function Test-AstraInstall([string]$Path) {
    if (!$Path -or !(Test-Path -LiteralPath $Path -PathType Container)) { return $false }
    $root = Get-CanonicalPath $Path
    # Other source repositories remain protected from cleanup.
    if ((Test-Path -LiteralPath (Join-Path $root '.git')) -or (Test-Path -LiteralPath (Join-Path $root 'installer\\BuildInstaller.ps1'))) { return $false }
    (Test-Path -LiteralPath (Join-Path $root 'backend\app.py')) -and
    (Test-Path -LiteralPath (Join-Path $root '.python\pythonw.exe')) -and
    (Test-Path -LiteralPath (Join-Path $root 'ui'))
}
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
[StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
public struct AstraFileOp {
 public IntPtr hwnd; public uint wFunc; public IntPtr pFrom; public IntPtr pTo; public ushort fFlags;
 [MarshalAs(UnmanagedType.Bool)] public bool fAnyOperationsAborted; public IntPtr hNameMappings; public IntPtr lpszProgressTitle;
}
public static class AstraShellRecycle {
 [DllImport("shell32.dll", CharSet = CharSet.Unicode, EntryPoint = "SHFileOperationW")]
 public static extern int SHFileOperation(ref AstraFileOp op);
 public static void SendToRecycleBin(string path) {
  IntPtr from = Marshal.StringToHGlobalUni(path + "\0\0");
  try { AstraFileOp op = new AstraFileOp(); op.wFunc = 3; op.pFrom = from; op.fFlags = 0x0454; int code = SHFileOperation(ref op); if (code != 0 || op.fAnyOperationsAborted) throw new InvalidOperationException("SHFileOperation failed: " + code); }
  finally { Marshal.FreeHGlobal(from); }
 }
}
"@
function Move-FileToRecycle([string]$Path) {
    if (Test-Path -LiteralPath $Path -PathType Leaf) { [AstraShellRecycle]::SendToRecycleBin($Path) }
}
function Move-DirectoryToRecycle([string]$Path) {
    if (Test-Path -LiteralPath $Path -PathType Container) { [AstraShellRecycle]::SendToRecycleBin($Path) }
}$registryPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\AstraLauncher'
$candidates = [Collections.Generic.List[string]]::new()
try {
    $registered = (Get-ItemProperty -LiteralPath $registryPath -Name InstallLocation -ErrorAction Stop).InstallLocation
    if (Test-AstraInstall $registered) { $candidates.Add((Get-CanonicalPath $registered)) }
} catch {}
foreach ($path in @($PSScriptRoot,(Join-Path $env:LOCALAPPDATA 'AstraLauncher'))) {
    if ((Test-AstraInstall $path) -and !$candidates.Contains((Get-CanonicalPath $path))) { $candidates.Add((Get-CanonicalPath $path)) }
}
if (!$candidates.Count) {
    [Windows.Forms.MessageBox]::Show('Встановлену Astra Launcher не знайдено. Папки проєктів і дані не змінено.','Astra Launcher',[Windows.Forms.MessageBoxButtons]::OK,[Windows.Forms.MessageBoxIcon]::Information) | Out-Null
    exit 0
}
if ($candidates.Count -gt 1) {
    [Windows.Forms.MessageBox]::Show('Знайдено кілька копій Astra. Видали їх окремо, запустивши деінсталятор для кожної папки.','Astra Launcher',[Windows.Forms.MessageBoxButtons]::OK,[Windows.Forms.MessageBoxIcon]::Information) | Out-Null
    exit 0
}
$install = $candidates[0]
if (!$Confirmed) {
    $answer = [Windows.Forms.MessageBox]::Show(('Перемістити файли Astra Launcher з:' + [Environment]::NewLine + $install + [Environment]::NewLine + [Environment]::NewLine + 'Файли буде переміщено до Кошика.'),'Видалити Astra Launcher?',[Windows.Forms.MessageBoxButtons]::YesNo,[Windows.Forms.MessageBoxIcon]::Question,[Windows.Forms.MessageBoxDefaultButton]::Button2)
    if ($answer -ne [Windows.Forms.DialogResult]::Yes) { exit 0 }
}
if ($WaitForPid -gt 0) {
    for ($attempt = 0; $attempt -lt 120; $attempt++) {
        if (!(Get-Process -Id $WaitForPid -ErrorAction SilentlyContinue)) { break }
        Start-Sleep -Milliseconds 250
    }
}
$running = @(Get-Process -ErrorAction SilentlyContinue | Where-Object {
    try { $_.Id -ne $PID -and $_.Path -and $_.Path.StartsWith($install + '\',[StringComparison]::OrdinalIgnoreCase) }
    catch { $false }
})
if ($running.Count) {
    [Windows.Forms.MessageBox]::Show('Закрий Astra Launcher і запусти деінсталятор знову.','Лаунчер запущений',[Windows.Forms.MessageBoxButtons]::OK,[Windows.Forms.MessageBoxIcon]::Warning) | Out-Null
    exit 2
}
if ($PreserveData -or $KeepDataInPlace) { $removeData = $false } else {
    $removeData = [Windows.Forms.MessageBox]::Show('Також перемістити у Кошик акаунти, налаштування, світи та інстанси з папки data?','Видалити особисті дані?',[Windows.Forms.MessageBoxButtons]::YesNo,[Windows.Forms.MessageBoxIcon]::Warning,[Windows.Forms.MessageBoxDefaultButton]::Button2) -eq [Windows.Forms.DialogResult]::Yes
}

# Remove only shortcuts that point into this exact install directory.
$shell = New-Object -ComObject WScript.Shell
foreach ($folder in @([Environment]::GetFolderPath([Environment+SpecialFolder]::DesktopDirectory),[Environment]::GetFolderPath([Environment+SpecialFolder]::Programs))) {
    if (!(Test-Path -LiteralPath $folder)) { continue }
    Get-ChildItem -LiteralPath $folder -Filter '*.lnk' -File -Recurse -ErrorAction SilentlyContinue | ForEach-Object {
        try {
            $link = $shell.CreateShortcut($_.FullName)
            if ($link.TargetPath.StartsWith($install + '\',[StringComparison]::OrdinalIgnoreCase)) { Move-FileToRecycle $_.FullName }
        } catch {}
    }
}
[Runtime.InteropServices.Marshal]::FinalReleaseComObject($shell) | Out-Null

if ($removeData) {
    Move-DirectoryToRecycle $install
} else {
    $data = Join-Path $install 'data'
    $preserved = Join-Path $env:LOCALAPPDATA ('AstraLauncher\PreservedData-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
    if ((Test-Path -LiteralPath $data) -and (-not $KeepDataInPlace)) { New-Item -ItemType Directory -Path (Split-Path $preserved -Parent) -Force | Out-Null; Move-Item -LiteralPath $data -Destination $preserved }
    foreach ($entry in @(Get-ChildItem -LiteralPath $install -Force)) {
        if ($KeepDataInPlace -and $entry.Name -eq 'data') { continue }
        if ($entry.PSIsContainer) { Move-DirectoryToRecycle $entry.FullName } else { Move-FileToRecycle $entry.FullName }
    }
    if (!(Get-ChildItem -LiteralPath $install -Force -ErrorAction SilentlyContinue)) { Remove-Item -LiteralPath $install -Force }
}
try {
    $registeredPath = (Get-ItemProperty -LiteralPath $registryPath -Name InstallLocation -ErrorAction Stop).InstallLocation
    if ((Get-CanonicalPath $registeredPath) -eq $install) { Remove-Item -LiteralPath $registryPath -Recurse -Force }
} catch {}
[Windows.Forms.MessageBox]::Show('Astra Launcher видалено. Файли встановлення переміщено до Кошика.','Готово',[Windows.Forms.MessageBoxButtons]::OK,[Windows.Forms.MessageBoxIcon]::Information) | Out-Null
