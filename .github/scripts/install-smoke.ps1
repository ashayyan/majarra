# P0-B8 / P0-Q4: install the NSIS build silently, per-user, as the runner user, and uninstall it again.
# Between the two, CI drives the installed exe with Playwright (e2e/tests/installed.spec.ts).
# The same install and uninstall as a genuine standard user is standard-user-smoke.ps1.
#
# Usage (from the repo root):
#   pwsh .github/scripts/install-smoke.ps1 -Action Install -Installer apps/desktop/main/release/Majarra-Setup-x.y.z.exe
#   pwsh .github/scripts/install-smoke.ps1 -Action Uninstall
# Install exports MAJARRA_INSTALLED_EXE to later steps through $GITHUB_ENV when that is set.
param(
  [Parameter(Mandatory = $true)][ValidateSet('Install', 'Uninstall')][string]$Action,
  [string]$Installer
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'majarra-install-lib.ps1')

# P0-B8: the install folder comes from the packaged name (extraMetadata.name: majarra), on purpose.
$expectedDir = Join-Path $env:LOCALAPPDATA 'Programs\majarra'
$exe = Join-Path $expectedDir 'Majarra.exe'

if ($Action -eq 'Install') {
  if (-not $Installer -or -not (Test-Path $Installer)) { throw "installer not found: $Installer" }
  $Installer = (Resolve-Path $Installer).Path
  Write-Host "installer: $Installer ($([math]::Round((Get-Item $Installer).Length / 1MB, 1)) MB)"

  # No UAC prompt for a standard user: the installer must ask for the invoker's own token.
  $level = Get-RequestedExecutionLevel $Installer
  Write-Host "installer manifest requestedExecutionLevel: $level"
  if ($level -ne 'asInvoker') { throw "installer asks for '$level'; a per-user installer must run asInvoker" }

  if (Get-MajarraUninstallKey 'HKCU') { throw 'a Majarra HKCU uninstall entry exists before install; runner is not clean' }

  $sw = [Diagnostics.Stopwatch]::StartNew()
  $code = Invoke-Silently -FilePath $Installer -Arguments @('/S') -TimeoutSeconds 180
  if ($code -ne 0) { throw "installer exit code $code" }
  Write-Host "installer exited 0 after $([math]::Round($sw.Elapsed.TotalSeconds, 1)) s"

  $key = Wait-Until -TimeoutSeconds 30 -What 'the exe and the HKCU uninstall entry' -Condition {
    if (Test-Path $exe) { Get-MajarraUninstallKey 'HKCU' }
  }
  if (Get-MajarraUninstallKey 'HKLM') { throw 'Majarra wrote an HKLM uninstall entry; the install must be per-user only' }
  Write-Host "HKCU uninstall entry: $($key.DisplayName) $($key.DisplayVersion)"
  Write-Host "  InstallLocation: $($key.InstallLocation)"
  Write-Host "  UninstallString: $($key.UninstallString)"
  if ($key.UninstallString -notmatch '/currentuser') { throw 'uninstall entry does not carry /currentuser' }
  if ($key.InstallLocation -and ((Resolve-Path $key.InstallLocation).Path.TrimEnd('\') -ne (Resolve-Path $expectedDir).Path.TrimEnd('\'))) {
    throw "InstallLocation $($key.InstallLocation) is not $expectedDir"
  }
  Write-Host "exe: $exe"
  Get-ChildItem $expectedDir | Format-Table Name, Length | Out-Host

  if ($env:GITHUB_ENV) { "MAJARRA_INSTALLED_EXE=$exe" | Out-File $env:GITHUB_ENV -Append -Encoding utf8 }
  Write-Host 'install: ok'
  exit 0
}

# Uninstall
if (-not (Test-Path $exe)) { throw "nothing to uninstall: $exe missing" }
# Playwright closed the app; the uninstaller would stop on a running Majarra.exe.
Wait-Until -TimeoutSeconds 20 -What 'every Majarra.exe to exit' -Condition {
  -not (Get-Process -Name 'Majarra' -ErrorAction SilentlyContinue)
} | Out-Null

$key = Get-MajarraUninstallKey 'HKCU'
if (-not $key) { throw 'no HKCU uninstall entry to run' }
# P5-B3 (AC11): a plain silent uninstall keeps the person's data. The spec ran on a throw-away
# profile, so leave a marker where the real data lives and check it is still there afterwards.
$dataDir = Join-Path $env:APPDATA 'majarra'
$dataDirExisted = Test-Path $dataDir
New-Item -ItemType Directory -Path $dataDir -Force | Out-Null
$marker = Join-Path $dataDir 'uninstall-keeps-data.txt'
Set-Content -Path $marker -Value 'P5-B3' -Encoding ASCII
Invoke-Uninstall $key
Wait-Until -TimeoutSeconds 90 -What 'the install folder and the HKCU uninstall entry to go' -Condition {
  -not (Test-Path $expectedDir) -and -not (Get-MajarraUninstallKey 'HKCU')
} | Out-Null
if (Get-MajarraUninstallKey 'HKLM') { throw 'an HKLM uninstall entry for Majarra exists after uninstall' }
if (-not (Test-Path $marker)) { throw "a silent uninstall deleted $dataDir; it must keep the data unless asked" }
Remove-Item $marker -Force
if (-not $dataDirExisted) { Remove-Item $dataDir -Recurse -Force }
Write-Host "uninstall: ok ($expectedDir and the HKCU entry are gone, $dataDir kept)"
