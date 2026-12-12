# Helpers shared by install-smoke.ps1 (runner user, pwsh 7) and standard-user-smoke.ps1
# (a standard user under Task Scheduler, Windows PowerShell 5.1). Keep it 5.1-compatible.

$script:UninstallSubKey = 'Software\Microsoft\Windows\CurrentVersion\Uninstall'

# The Majarra entry under HKCU or HKLM (both registry views for HKLM), or $null.
function Get-MajarraUninstallKey([ValidateSet('HKCU', 'HKLM')][string]$Hive) {
  $roots = @("${Hive}:\$script:UninstallSubKey")
  if ($Hive -eq 'HKLM') { $roots += 'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall' }
  foreach ($root in $roots) {
    $hit = Get-ChildItem -Path $root -ErrorAction SilentlyContinue |
      ForEach-Object { Get-ItemProperty -Path $_.PSPath -ErrorAction SilentlyContinue } |
      Where-Object { $_.DisplayName -like 'Majarra*' } |
      Select-Object -First 1
    if ($hit) { return $hit }
  }
  return $null
}

# requestedExecutionLevel from the exe's embedded manifest ('asInvoker', 'highestAvailable',
# 'requireAdministrator'), or 'none'. The manifest is a plain-text resource in the NSIS stub,
# ahead of the compressed payload, so the first few MB are enough.
function Get-RequestedExecutionLevel([string]$Path) {
  $stream = [IO.File]::OpenRead($Path)
  try {
    $buffer = New-Object byte[] ([int][Math]::Min($stream.Length, 4MB))
    $read = $stream.Read($buffer, 0, $buffer.Length)
  } finally { $stream.Dispose() }
  $text = [Text.Encoding]::GetEncoding(28591).GetString($buffer, 0, $read)
  $m = [regex]::Match($text, 'requestedExecutionLevel\s+level\s*=\s*["''](\w+)["'']')
  if ($m.Success) { return $m.Groups[1].Value }
  return 'none'
}

# Start an exe, wait for that process (not its descendants) up to the timeout, return its exit code.
function Invoke-Silently([string]$FilePath, [string[]]$Arguments, [int]$TimeoutSeconds) {
  $p = Start-Process -FilePath $FilePath -ArgumentList $Arguments -PassThru
  $null = $p.Handle # keep the handle, or ExitCode can come back empty once the process is gone
  if (-not $p.WaitForExit($TimeoutSeconds * 1000)) {
    Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
    throw "$FilePath did not exit within $TimeoutSeconds s"
  }
  return $p.ExitCode
}

# Poll a script block until it returns something truthy; return that, or throw after the timeout.
function Wait-Until([scriptblock]$Condition, [int]$TimeoutSeconds, [string]$What) {
  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  while ($true) {
    $result = & $Condition
    if ($result) { return $result }
    if ((Get-Date) -gt $deadline) { throw "timed out after $TimeoutSeconds s waiting for $What" }
    Start-Sleep -Milliseconds 500
  }
}

# Run the uninstaller silently from the uninstall entry. The NSIS uninstaller copies itself to
# %TEMP% and returns at once, so the caller polls for the folder and the key to go.
# Extra arguments (P5-B3: --delete-app-data) go to the uninstaller after /S.
function Invoke-Uninstall($Key, [string[]]$Extra = @()) {
  $command = $Key.QuietUninstallString
  if (-not $command) { $command = "$($Key.UninstallString) /S" }
  Write-Host "uninstall command: $command"
  $m = [regex]::Match($command, '^\s*"([^"]+)"\s*(.*)$')
  if (-not $m.Success) { throw "cannot parse uninstall command: $command" }
  $uninstaller = $m.Groups[1].Value
  $arguments = @($m.Groups[2].Value -split '\s+' | Where-Object { $_ })
  if ($arguments -notcontains '/S') { $arguments += '/S' }
  $arguments += $Extra
  if (-not (Test-Path $uninstaller)) { throw "uninstaller not found: $uninstaller" }
  $code = Invoke-Silently -FilePath $uninstaller -Arguments $arguments -TimeoutSeconds 120
  # Only the hand-off to the %TEMP% copy is timed here; whether the uninstall worked is what the caller polls.
  Write-Host "uninstaller (first stage) exit code: $code"
}
