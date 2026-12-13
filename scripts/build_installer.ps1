# Builds the one-click Windows installer: release\FPO-Setup.exe
#
#   powershell -ExecutionPolicy Bypass -File scripts\build_installer.ps1            (runs npm run build first)
#   powershell -ExecutionPolicy Bypass -File scripts\build_installer.ps1 -SkipBuild (reuses dist\)
#
# Needs only what Windows already has: the .NET Framework 4.x C# compiler (csc.exe). Output (git-ignored):
#   release\FPO-Setup.exe   copy this one file to the other PC and double-click it
# The installer embeds payload.zip = FPO.exe (installer\FpoLauncher.cs) + fpo.ico + version.txt + game\ (dist).
# No keys are shipped: the launcher forwards /api/* to the live server, which holds them.

param([switch]$SkipBuild)
$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$out = Join-Path $root 'release'
$stage = Join-Path $out 'stage'
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $csc)) { $csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe' }
if (-not (Test-Path $csc)) { throw 'csc.exe (.NET Framework 4.x) not found' }

Push-Location $root
try {
    if (-not $SkipBuild) {
        npm run build
        if ($LASTEXITCODE -ne 0) { throw 'npm run build failed' }
    }
    if (-not (Test-Path 'dist\index.html')) { throw 'dist\index.html missing: run npm run build' }

    if (Test-Path $stage) { Remove-Item -Recurse -Force $stage }
    New-Item -ItemType Directory -Force (Join-Path $stage 'game') | Out-Null
    Copy-Item -Recurse -Force 'dist\*' (Join-Path $stage 'game')
    Copy-Item -Force 'public\fpo.ico' $stage
    $version = (Get-Content 'package.json' -Raw | ConvertFrom-Json).version
    Set-Content -Encoding ascii -Path (Join-Path $stage 'version.txt') -Value $version

    $common = @('/nologo', '/target:winexe', '/optimize+', '/platform:anycpu',
        '/win32icon:public\fpo.ico', '/win32manifest:installer\app.manifest',
        '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll')

    & $csc @common '/r:System.Management.dll' "/out:$stage\FPO.exe" 'installer\FpoLauncher.cs'
    if ($LASTEXITCODE -ne 0) { throw 'compiling FPO.exe failed' }

    $zip = Join-Path $out 'payload.zip'
    if (Test-Path $zip) { Remove-Item -Force $zip }
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [System.IO.Compression.ZipFile]::CreateFromDirectory($stage, $zip, [System.IO.Compression.CompressionLevel]::Optimal, $false)

    $setup = Join-Path $out 'FPO-Setup.exe'
    & $csc @common '/r:System.IO.Compression.dll' '/r:System.IO.Compression.FileSystem.dll' `
        "/resource:$zip,payload.zip" "/out:$setup" 'installer\FpoSetup.cs'
    if ($LASTEXITCODE -ne 0) { throw 'compiling FPO-Setup.exe failed' }

    Remove-Item -Force $zip
    Remove-Item -Recurse -Force $stage
    $mb = [math]::Round((Get-Item $setup).Length / 1MB, 1)
    Write-Host "Done: $setup ($mb MB, version $version)"
}
finally {
    Pop-Location
}
