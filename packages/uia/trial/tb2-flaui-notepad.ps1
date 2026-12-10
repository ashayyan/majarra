# T-B2: one FlaUI UIA3 (native COM IUIAutomation) run against Notepad.
# ASCII-only so Windows PowerShell 5.1 parses it. Arabic test string built from code points.
param([string]$OutFile = 'tb2-result.json')
$ErrorActionPreference = 'Stop'
$result = [ordered]@{ ps = $PSVersionTable.PSVersion.ToString(); edition = $PSEdition; os = [Environment]::OSVersion.VersionString }

# Pinned packages (FlaUI 5.0.0 depends on Interop.UIAutomationClient 10.19041.0).
$pkgs = @(
  @{ id = 'interop.uiautomationclient'; ver = '10.19041.0' },
  @{ id = 'flaui.core'; ver = '5.0.0' },
  @{ id = 'flaui.uia3'; ver = '5.0.0' }
)
$tfms = if ($PSEdition -eq 'Core') { @('net8.0-windows7.0', 'net6.0-windows7.0', 'netcoreapp3.1', 'netstandard2.0', 'net45') } else { @('net48', 'net45', 'netstandard2.0') }
$root = Join-Path $env:RUNNER_TEMP 'tb2-nuget'
New-Item -ItemType Directory -Force -Path $root | Out-Null
$loaded = @()
foreach ($p in $pkgs) {
  $zip = Join-Path $root "$($p.id).$($p.ver).zip"
  $dir = Join-Path $root "$($p.id).$($p.ver)"
  Invoke-WebRequest -UseBasicParsing -Uri "https://api.nuget.org/v3-flatcontainer/$($p.id)/$($p.ver)/$($p.id).$($p.ver).nupkg" -OutFile $zip
  Expand-Archive -Path $zip -DestinationPath $dir -Force
  $lib = $null
  foreach ($t in $tfms) { $c = Join-Path $dir "lib\$t"; if (Test-Path $c) { $lib = $c; break } }
  if (-not $lib) { throw "no lib folder for $($p.id): $((Get-ChildItem (Join-Path $dir 'lib')).Name -join ',')" }
  Get-ChildItem $lib -Filter *.dll | ForEach-Object { Add-Type -Path $_.FullName; $loaded += "$($p.id)/$(Split-Path $lib -Leaf)/$($_.Name)" }
}
$result.loaded = $loaded

$cp = @(0x0645,0x0631,0x062D,0x0628,0x0627,0x20,0x0645,0x0646,0x20,0x0645,0x062C,0x0631,0x0629,0x20,0x0661,0x0662,0x0663)
$text = (-join ($cp | ForEach-Object { [char]$_ })) + ' - Majarra 123'
$result.expected_len = $text.Length

$automation = New-Object FlaUI.UIA3.UIA3Automation
$app = $null
try {
  $sw = [Diagnostics.Stopwatch]::StartNew()
  $app = [FlaUI.Core.Application]::Launch('notepad.exe')
  $win = $app.GetMainWindow($automation, [TimeSpan]::FromSeconds(15))
  $result.launch_ms = $sw.ElapsedMilliseconds
  $result.window = $win.Name
  $cf = $automation.ConditionFactory
  $edit = $win.FindFirstDescendant($cf.ByControlType([FlaUI.Core.Definitions.ControlType]::Edit))
  if (-not $edit) { $edit = $win.FindFirstDescendant($cf.ByClassName('Edit')) }
  if (-not $edit) {
    $result.tree = @($win.FindAllDescendants() | Select-Object -First 25 | ForEach-Object { "$($_.ControlType)/$($_.ClassName)" })
    throw 'no Edit element found'
  }
  $result.edit = [ordered]@{
    control_type = "$($edit.ControlType)"; class = $edit.ClassName; framework = $edit.FrameworkType.ToString()
    value_pattern = $edit.Patterns.Value.IsSupported; text_pattern = $edit.Patterns.Text.IsSupported
  }
  if ($edit.Patterns.Value.IsSupported) {
    $sw.Restart(); $edit.Patterns.Value.Pattern.SetValue($text); $result.write_ms = $sw.ElapsedMilliseconds
    $sw.Restart(); $read = $edit.Patterns.Value.Pattern.Value.Value; $result.read_value_ms = $sw.ElapsedMilliseconds
    $result.value_roundtrip = ($read -eq $text)
    $result.value_read_len = "$read".Length
  } else { $result.value_roundtrip = $false; $result.note = 'ValuePattern not supported' }
  if ($edit.Patterns.Text.IsSupported) {
    $t = $edit.Patterns.Text.Pattern.DocumentRange.GetText(-1)
    $result.text_roundtrip = ($t.TrimEnd("`r", "`n") -eq $text)
  }
  $result.verdict = if ($result.value_roundtrip) { 'PASS' } else { 'FAIL' }
} catch {
  $result.verdict = 'ERROR'
  $result.error = $_.Exception.Message
} finally {
  if ($app) { try { $app.Kill() } catch {} }
  $automation.Dispose()
}
$json = $result | ConvertTo-Json -Compress -Depth 5
$json | Set-Content -Encoding utf8 -Path $OutFile
Write-Host "::notice title=tb2-result::$json"
if ($result.verdict -ne 'PASS') { exit 1 }
