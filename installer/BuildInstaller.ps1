param(
    [string]$OutputPath = (Join-Path (Split-Path $PSScriptRoot -Parent) 'dist\AstraLauncher-Setup.exe')
)
$ErrorActionPreference = 'Stop'
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path -LiteralPath $compiler)) { throw "C# compiler not found at $compiler" }
$OutputPath = [System.IO.Path]::GetFullPath($OutputPath)
$parent = Split-Path -Parent $OutputPath
New-Item -ItemType Directory -Path $parent -Force | Out-Null
$launcherExe = Join-Path $parent 'AstraLauncher.exe'
& $compiler @(
    '/nologo', '/target:winexe', '/codepage:65001', "/out:$launcherExe",
    "/win32icon:$repoRoot\ui\pcat.ico",
    '/reference:System.Windows.Forms.dll', '/reference:System.Drawing.dll',
    (Join-Path $PSScriptRoot 'LauncherStub.cs')
)
if ($LASTEXITCODE -ne 0) { throw 'Launcher executable build failed' }
$resourceFiles = @()
foreach ($base in @('backend', 'ui')) {
    Get-ChildItem -LiteralPath (Join-Path $repoRoot $base) -Recurse -File -Force |
        Where-Object { $_.Extension -ne '.pyc' -and $_.Name -notmatch '^(?:pcat_logo\.before-astra\.png|pcat\.ico\.before-astra\.ico|astra\.(?:square|solid|rounded)\.(?:png|ico)|astra\.ico|astra-(?:square|solid|rounded)\.(?:png|ico)|astra-shortcut(?:-v\d+)?\.ico|index\.html\.bak_brand)$' } |
        Sort-Object FullName |
        ForEach-Object {
            $name = $_.FullName.Substring($repoRoot.Length + 1).Replace('\', '/')
            $resourceFiles += "/resource:$($_.FullName),$name"
        }
}
$compilerArgs = @(
    '/nologo', '/target:winexe', '/codepage:65001', "/out:$OutputPath",
    "/win32manifest:$PSScriptRoot\app.manifest",
    "/win32icon:$repoRoot\ui\pcat.ico",
    '/reference:System.Windows.Forms.dll', '/reference:System.Drawing.dll',
    '/reference:System.IO.Compression.dll', '/reference:System.IO.Compression.FileSystem.dll',
    '/reference:System.Net.Http.dll'
) + $resourceFiles + @(
    "/resource:$launcherExe,AstraLauncher.exe",
    "/resource:$(Join-Path $PSScriptRoot 'Uninstall-AstraLauncher.ps1'),Uninstall-AstraLauncher.ps1",
    (Join-Path $PSScriptRoot 'Installer.cs')
)
& $compiler @compilerArgs
if ($LASTEXITCODE -ne 0) { throw 'Setup build failed' }
$assembly = [System.Reflection.Assembly]::LoadFile($OutputPath)
$allResourceFiles = @(
    Get-ChildItem -LiteralPath (Join-Path $repoRoot 'backend') -Recurse -File -Force |
    Where-Object { $_.Extension -ne '.pyc' -and $_.Name -notmatch '^(?:pcat_logo\.before-astra\.png|pcat\.ico\.before-astra\.ico|astra\.(?:square|solid|rounded)\.(?:png|ico)|astra\.ico|astra-(?:square|solid|rounded)\.(?:png|ico)|astra-shortcut(?:-v\d+)?\.ico|index\.html\.bak_brand)$' }
) + @(
    Get-ChildItem -LiteralPath (Join-Path $repoRoot 'ui') -Recurse -File -Force |
    Where-Object { $_.Extension -ne '.pyc' -and $_.Name -notmatch '^(?:pcat_logo\.before-astra\.png|pcat\.ico\.before-astra\.ico|astra\.(?:square|solid|rounded)\.(?:png|ico)|astra\.ico|astra-(?:square|solid|rounded)\.(?:png|ico)|astra-shortcut(?:-v\d+)?\.ico|index\.html\.bak_brand)$' }
)
foreach ($relativePath in $allResourceFiles) {
    if ($relativePath.Extension -eq '.pyc') { continue }
    $resourceName = $relativePath.FullName.Substring($repoRoot.Length + 1).Replace('\', '/')
    if ($null -eq $assembly.GetManifestResourceStream($resourceName)) { throw "Missing embedded resource $resourceName" }
}
if ($null -eq $assembly.GetManifestResourceStream('Uninstall-AstraLauncher.ps1')) {
    throw 'Missing embedded resource Uninstall-AstraLauncher.ps1'
}
if ($null -eq $assembly.GetManifestResourceStream('AstraLauncher.exe')) {
    throw 'Missing embedded resource AstraLauncher.exe'
}
Write-Output "Verified setup build at $OutputPath"
