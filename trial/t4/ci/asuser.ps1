# Runs as the standard (non-admin) user t4user via Task Scheduler. Writes C:\t4\result.json.
$ErrorActionPreference = 'Continue'
$r = [ordered]@{}
try {
  $id = [Security.Principal.WindowsIdentity]::GetCurrent()
  $pr = [Security.Principal.WindowsPrincipal]$id
  $r.user = $id.Name
  $r.isAdmin = $pr.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  $r.integrity = ((whoami /groups) | Select-String 'Mandatory Label').ToString().Trim()
  $r.localAppData = $env:LOCALAPPDATA

  $sw = [Diagnostics.Stopwatch]::StartNew()
  $p = Start-Process 'C:\t4\setup.exe' -ArgumentList '/S' -Wait -PassThru
  $r.installerExit = $p.ExitCode
  $exe = $null
  for ($i = 0; $i -lt 60 -and -not $exe; $i++) {
    $exe = Get-ChildItem "$env:LOCALAPPDATA\Programs" -Recurse -Filter 'MajarraT4.exe' -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty FullName
    if (-not $exe) { Start-Sleep 1 }
  }
  $r.installMs = $sw.ElapsedMilliseconds
  $r.exe = $exe
  $u = Get-ChildItem 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall' -ErrorAction SilentlyContinue | ForEach-Object { Get-ItemProperty $_.PSPath } | Where-Object DisplayName -like '*Majarra*' | Select-Object -First 1
  $r.hkcuUninstall = if ($u) { $u.UninstallString } else { $null }
  $r.hklmUninstall = [bool](Get-ChildItem 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall','HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall' -ErrorAction SilentlyContinue | ForEach-Object { Get-ItemProperty $_.PSPath } | Where-Object DisplayName -like '*Majarra*')

  if ($exe) {
    $app = Start-Process $exe -PassThru
    Start-Sleep 10
    $app.Refresh()
    $r.appAliveAfter10s = -not $app.HasExited
    $r.appExitCode = if ($app.HasExited) { $app.ExitCode } else { $null }
    $r.userDataCreated = Test-Path "$env:APPDATA\MajarraT4"
    Get-Process MajarraT4 -ErrorAction SilentlyContinue | Stop-Process -Force
  }
} catch { $r.error = $_.ToString() }
$r | ConvertTo-Json | Out-File 'C:\t4\result.json' -Encoding utf8
