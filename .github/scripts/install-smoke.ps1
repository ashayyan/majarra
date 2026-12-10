# P0-B8: install the NSIS build silently as the runner user, check where it went, launch it,
# then uninstall. The full Playwright smoke against the installed exe, as a standard user, is P0-Q4.
# Usage: pwsh .github/scripts/install-smoke.ps1 -Installer apps/desktop/main/release/Majarra-Setup-x.y.z.exe
param([Parameter(Mandatory = $true)][string]$Installer)

$ErrorActionPreference = 'Stop'
$uninstallPath = 'Software\Microsoft\Windows\CurrentVersion\Uninstall\*'
$expectedDir = Join-Path $env:LOCALAPPDATA 'Programs\majarra'

function Get-MajarraKey([string]$hive) {
  Get-ItemProperty -Path "${hive}:\$uninstallPath" -ErrorAction SilentlyContinue |
    Where-Object { $_.DisplayName -like 'Majarra*' }
}

Write-Host "installer: $Installer ($([math]::Round((Get-Item $Installer).Length / 1MB, 1)) MB)"
$sw = [Diagnostics.Stopwatch]::StartNew()
$p = Start-Process -FilePath $Installer -ArgumentList '/S' -Wait -PassThru
if ($p.ExitCode -ne 0) { throw "installer exit code $($p.ExitCode)" }
Write-Host "installed in $([math]::Round($sw.Elapsed.TotalSeconds, 1)) s"

$key = Get-MajarraKey 'HKCU'
if (-not $key) { throw 'no HKCU uninstall entry for Majarra' }
if (Get-MajarraKey 'HKLM') { throw 'Majarra wrote an HKLM uninstall entry; the install must be per-user only' }
Write-Host "HKCU uninstall entry: $($key.DisplayName) $($key.DisplayVersion)"
Write-Host "uninstall string: $($key.UninstallString)"

$exe = Join-Path $expectedDir 'Majarra.exe'
if (-not (Test-Path $exe)) {
  Get-ChildItem (Join-Path $env:LOCALAPPDATA 'Programs') -ErrorAction SilentlyContinue | Format-Table Name
  throw "Majarra.exe not found in $expectedDir"
}
Write-Host "exe: $exe"

$profileDir = Join-Path $env:RUNNER_TEMP "majarra-installed-$([guid]::NewGuid())"
$app = Start-Process -FilePath $exe -ArgumentList "--user-data-dir=$profileDir" -PassThru
Start-Sleep -Seconds 10
if ($app.HasExited) { throw "installed app exited within 10 s (exit code $($app.ExitCode))" }
Write-Host 'installed app still running after 10 s'
Get-Process -Name 'Majarra' -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Seconds 2

# The NSIS uninstaller copies itself to %TEMP% and returns at once, so wait for its work to show.
$uninstaller = Join-Path $expectedDir 'Uninstall Majarra.exe'
if (-not (Test-Path $uninstaller)) { throw "uninstaller not found: $uninstaller" }
Start-Process -FilePath $uninstaller -ArgumentList '/currentuser', '/S' -Wait
$deadline = (Get-Date).AddSeconds(60)
while ((Test-Path $exe) -or (Get-MajarraKey 'HKCU')) {
  if ((Get-Date) -gt $deadline) { throw 'uninstall did not remove the exe and the HKCU entry within 60 s' }
  Start-Sleep -Seconds 2
}
Write-Host 'uninstalled: exe and HKCU entry removed'
