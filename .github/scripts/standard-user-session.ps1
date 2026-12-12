# P0-Q4: runs AS the standard (non-admin) user, started by standard-user-smoke.ps1 through Task
# Scheduler (/RL LIMITED). Windows PowerShell 5.1. Installs per-user, launches the installed app,
# quits it and uninstalls, then writes <Work>\result.json for the admin side to check.
param([Parameter(Mandatory = $true)][string]$Work)

$ErrorActionPreference = 'Stop'
$r = [ordered]@{}
Start-Transcript -Path (Join-Path $Work 'as-user.log') -Force | Out-Null
try {
  . (Join-Path $Work 'majarra-install-lib.ps1')

  $id = [Security.Principal.WindowsIdentity]::GetCurrent()
  $r.user = $id.Name
  $r.isAdmin = ([Security.Principal.WindowsPrincipal]$id).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  $r.integrity = ((whoami /groups) | Select-String 'Mandatory Label' | Select-Object -First 1).ToString().Trim()
  $r.localAppData = $env:LOCALAPPDATA

  $expectedDir = Join-Path $env:LOCALAPPDATA 'Programs\majarra'
  $exe = Join-Path $expectedDir 'Majarra.exe'
  $r.expectedDir = $expectedDir

  $sw = [Diagnostics.Stopwatch]::StartNew()
  $r.installerExit = Invoke-Silently -FilePath (Join-Path $Work 'setup.exe') -Arguments @('/S') -TimeoutSeconds 180
  $key = Wait-Until -TimeoutSeconds 30 -What 'the exe and the HKCU uninstall entry' -Condition {
    if (Test-Path $exe) { Get-MajarraUninstallKey 'HKCU' }
  }
  $r.installSeconds = [math]::Round($sw.Elapsed.TotalSeconds, 1)
  $r.exeInstalled = Test-Path $exe
  $r.hkcuDisplayName = $key.DisplayName
  $r.hkcuInstallLocation = $key.InstallLocation
  $r.hkcuUninstallString = $key.UninstallString
  $r.hklmEntry = [bool](Get-MajarraUninstallKey 'HKLM')

  # Launch as installed (no Playwright here: this session has no interactive desktop). Main opens
  # the store in userData once the app is ready, so majarra.db showing up proves main started.
  $profileDir = Join-Path $Work 'profile'
  $app = Start-Process -FilePath $exe -ArgumentList "--user-data-dir=$profileDir" -PassThru
  $null = $app.Handle
  $db = Join-Path $profileDir 'majarra.db'
  $deadline = (Get-Date).AddSeconds(30)
  while (-not (Test-Path $db) -and -not $app.HasExited -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 500 }
  $r.dbCreated = Test-Path $db
  Start-Sleep -Seconds 5
  $r.appAliveAfterStart = -not $app.HasExited
  if ($app.HasExited) { $r.appExitCode = $app.ExitCode }
  Get-Process -Name 'Majarra' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
  Wait-Until -TimeoutSeconds 20 -What 'every Majarra.exe to exit' -Condition {
    -not (Get-Process -Name 'Majarra' -ErrorAction SilentlyContinue)
  } | Out-Null

  # P5-B3 (AC11): `--delete-app-data` wipes the person's data folder as a standard user too.
  $dataDir = Join-Path $env:APPDATA 'majarra'
  New-Item -ItemType Directory -Path $dataDir -Force | Out-Null
  Set-Content -Path (Join-Path $dataDir 'wipe-me.txt') -Value 'P5-B3' -Encoding ASCII
  Invoke-Uninstall $key @('--delete-app-data')
  Wait-Until -TimeoutSeconds 90 -What 'the install folder and the HKCU uninstall entry to go' -Condition {
    -not (Test-Path $expectedDir) -and -not (Get-MajarraUninstallKey 'HKCU')
  } | Out-Null
  $r.uninstalled = $true
  $r.appDataWiped = -not (Test-Path $dataDir)
} catch {
  $r.error = ($_ | Out-String).Trim()
} finally {
  Stop-Transcript | Out-Null
  $tmp = Join-Path $Work 'result.tmp'
  $r | ConvertTo-Json | Set-Content -Path $tmp -Encoding UTF8
  Move-Item -Path $tmp -Destination (Join-Path $Work 'result.json') -Force
}
