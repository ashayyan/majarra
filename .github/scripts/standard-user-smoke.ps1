# P0-Q4: install, launch and uninstall the NSIS build as a genuine standard user (member of Users
# only, medium-integrity token), not the runner's admin account. Recipe from trial T-Q1
# (docs/trials/T4.md): a local user with "Log on as a batch job" runs standard-user-session.ps1
# through Task Scheduler with /RL LIMITED. Run from the repo root on a throw-away CI runner:
#   pwsh .github/scripts/standard-user-smoke.ps1 -Installer apps/desktop/main/release/Majarra-Setup-x.y.z.exe
# Logs and result.json are copied to install-logs/ for the failure artifact.
param([Parameter(Mandatory = $true)][string]$Installer)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'majarra-install-lib.ps1')

$work = 'C:\majarra-q4'
$user = 'majarra-q4'
$task = 'MajarraQ4StandardUser'
$logs = Join-Path (Get-Location) 'install-logs'

# Script blocks see the caller's variables by dynamic scope, so the parameter name must not shadow
# one the blocks use (a block naming $command once got this scriptblock, sent as -encodedCommand).
function Invoke-Native([string]$NativeWhat, [scriptblock]$NativeBlock) {
  $out = & $NativeBlock 2>&1
  if ($LASTEXITCODE -ne 0) { throw "$NativeWhat failed (exit $LASTEXITCODE): $out" }
}

try {
  if (-not (Test-Path $Installer)) { throw "installer not found: $Installer" }
  New-Item -ItemType Directory -Path $work -Force | Out-Null
  Copy-Item $Installer (Join-Path $work 'setup.exe') -Force
  Copy-Item (Join-Path $PSScriptRoot 'majarra-install-lib.ps1'), (Join-Path $PSScriptRoot 'standard-user-session.ps1') $work -Force
  Remove-Item (Join-Path $work 'result.json') -ErrorAction SilentlyContinue
  Invoke-Native 'icacls' { icacls $work /grant 'Users:(OI)(CI)M' }

  $pw = 'Mq4!' + [guid]::NewGuid().ToString('N')
  Write-Host "::add-mask::$pw"
  # /Y: net user asks Y/N (and fails non-interactively) for passwords over 14 characters (T-Q1).
  Invoke-Native 'net user /add' { net user $user $pw /add /Y }
  if (-not (Get-LocalUser -Name $user -ErrorAction SilentlyContinue)) { throw "$user was not created" }
  if (Get-LocalGroupMember -Group 'Administrators' | Where-Object { $_.Name -like "*\$user" }) {
    throw "$user must not be an administrator"
  }
  Write-Host "$user created; not in Administrators"

  # Task Scheduler password logon needs "Log on as a batch job". It grants no admin rights.
  $inf = Join-Path $work 'rights.inf'
  # secedit can exit non-zero on harmless warnings, so its exit codes are logged, not fatal: the task
  # logon below fails loudly if the right is missing.
  secedit /export /cfg $inf /areas USER_RIGHTS | Out-Null
  Write-Host "secedit /export exit $LASTEXITCODE"
  $lines = Get-Content $inf
  if ($lines -match '^SeBatchLogonRight') {
    $lines = $lines -replace '^(SeBatchLogonRight = .*)$', "`$1,$user"
  } else {
    $lines = $lines -replace '^\[Privilege Rights\]$', "[Privilege Rights]`r`nSeBatchLogonRight = $user"
  }
  $lines | Set-Content $inf -Encoding Unicode
  secedit /configure /db (Join-Path $work 'rights.sdb') /cfg $inf /areas USER_RIGHTS | Out-Null
  Write-Host "secedit /configure exit $LASTEXITCODE"

  $taskCommand = "powershell.exe -NoProfile -ExecutionPolicy Bypass -File $work\standard-user-session.ps1 -Work $work"
  Invoke-Native 'schtasks /Create' { schtasks /Create /TN $task /TR $taskCommand /SC ONCE /ST 23:59 /RU $user /RP $pw /RL LIMITED /F }
  Invoke-Native 'schtasks /Run' { schtasks /Run /TN $task }

  $resultFile = Join-Path $work 'result.json'
  Wait-Until -TimeoutSeconds 360 -What "the $user task to write result.json" -Condition { Test-Path $resultFile } | Out-Null
  schtasks /Query /TN $task /V /FO LIST | Select-String 'Status|Last Result|Run As User' | Out-Host
  $r = Get-Content $resultFile -Raw | ConvertFrom-Json
  $r | Format-List | Out-Host

  $problems = @()
  if ($r.error) { $problems += "error as ${user}: $($r.error)" }
  if ($r.isAdmin -ne $false) { $problems += 'the task token is an administrator; the test is invalid' }
  if ("$($r.integrity)" -notmatch 'Medium Mandatory Level') { $problems += "integrity is not medium: $($r.integrity)" }
  if ($r.installerExit -ne 0) { $problems += "installer exit code $($r.installerExit)" }
  if (-not $r.exeInstalled) { $problems += "Majarra.exe not installed in $($r.expectedDir)" }
  if ("$($r.expectedDir)" -notlike "*\Users\$user*\AppData\Local\Programs\majarra") { $problems += "install folder $($r.expectedDir) is not in ${user}'s profile" }
  if ("$($r.hkcuUninstallString)" -notmatch '/currentuser') { $problems += "HKCU uninstall entry missing or not per-user: $($r.hkcuUninstallString)" }
  if ($r.hklmEntry -ne $false) { $problems += 'an HKLM uninstall entry appeared during the standard-user install' }
  if (-not $r.dbCreated) { $problems += 'the installed app never created majarra.db in its profile' }
  if (-not $r.appAliveAfterStart) { $problems += "the installed app exited early (exit code $($r.appExitCode))" }
  if (-not $r.uninstalled) { $problems += 'uninstall as the standard user did not finish' }
  if ($r.uninstalled -and $r.appDataWiped -ne $true) { $problems += 'uninstall with --delete-app-data left the data folder' }
  if (Get-MajarraUninstallKey 'HKLM') { $problems += 'an HKLM uninstall entry for Majarra exists' }
  if (Get-MajarraUninstallKey 'HKCU') { $problems += "the runner user's HKCU has a Majarra entry; the install went to the wrong hive" }
  if ($problems) { throw ("standard-user install smoke failed:`n- " + ($problems -join "`n- ")) }
  Write-Host "standard user: install $($r.installSeconds) s, app started, uninstall clean, data wiped on request"
} finally {
  New-Item -ItemType Directory -Path $logs -Force | Out-Null
  foreach ($name in 'result.json', 'as-user.log') {
    $file = Join-Path $work $name
    if (Test-Path $file) { Copy-Item $file $logs -Force }
  }
  if (Test-Path (Join-Path $work 'as-user.log')) {
    Write-Host '--- as-user.log ---'
    Get-Content (Join-Path $work 'as-user.log') | Out-Host
  }
}
