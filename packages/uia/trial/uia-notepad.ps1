<#
  Trial T2: drive Notepad through Windows UI Automation, enter Arabic text,
  read it back, and fail (exit 1) unless the read-back matches exactly.

  Two input methods are tried independently so we learn which one Majarra
  can rely on:
    A. ValuePattern.SetValue        (no keyboard, no focus needed)
    B. SendInput KEYEVENTF_UNICODE  (real typing, needs foreground focus)

  Writes a JSON result file and prints a short summary. Read-only on disk
  except for the result file; the Notepad window is closed without saving.
#>
param(
  [string]$OutFile = "t2-result.json",
  # Built from escapes: Windows PowerShell 5.1 reads a BOM-less .ps1 as ANSI.
  [string]$Expected = ''
)
if (-not $Expected) {
  $ar = [char[]](0x0645,0x0631,0x062D,0x0628,0x0627,0x20,0x0645,0x0646,0x20,0x0645,0x062C,0x0631,0x0629,0x20,0x0661,0x0662,0x0663)
  $Expected = (-join $ar) + ' - Majarra 123'
}

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class UniInput {
  [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Explicit)] struct UNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public UNION u; }
  [DllImport("user32.dll", SetLastError=true)] static extern uint SendInput(uint n, INPUT[] inputs, int size);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr SendMessageW(IntPtr h, uint msg, IntPtr w, string l);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr SendMessageW(IntPtr h, uint msg, IntPtr w, System.Text.StringBuilder l);
  [DllImport("user32.dll")] static extern IntPtr SendMessageW(IntPtr h, uint msg, IntPtr w, IntPtr l);
  public static bool SetText(IntPtr h, string s) { return SendMessageW(h, 0x000C, IntPtr.Zero, s) != IntPtr.Zero; }
  public static string GetText(IntPtr h) {
    int n = (int)SendMessageW(h, 0x000E, IntPtr.Zero, IntPtr.Zero);
    var sb = new System.Text.StringBuilder(n + 1);
    SendMessageW(h, 0x000D, (IntPtr)(n + 1), sb);
    return sb.ToString();
  }
  const uint INPUT_KEYBOARD = 1, KEYEVENTF_UNICODE = 0x0004, KEYEVENTF_KEYUP = 0x0002;
  public static uint Type(string s) {
    var list = new INPUT[s.Length * 2];
    for (int i = 0; i < s.Length; i++) {
      list[2*i].type = INPUT_KEYBOARD;   list[2*i].u.ki.wScan = s[i];   list[2*i].u.ki.dwFlags = KEYEVENTF_UNICODE;
      list[2*i+1].type = INPUT_KEYBOARD; list[2*i+1].u.ki.wScan = s[i]; list[2*i+1].u.ki.dwFlags = KEYEVENTF_UNICODE | KEYEVENTF_KEYUP;
    }
    return SendInput((uint)list.Length, list, Marshal.SizeOf(typeof(INPUT)));
  }
}
"@

$A = [System.Windows.Automation.AutomationElement]
$CT = [System.Windows.Automation.ControlType]
$Scope = [System.Windows.Automation.TreeScope]

function Find-NotepadWindow([int]$timeoutSec = 30) {
  $cond = New-Object System.Windows.Automation.PropertyCondition($A::ClassNameProperty, 'Notepad')
  $deadline = (Get-Date).AddSeconds($timeoutSec)
  while ((Get-Date) -lt $deadline) {
    $w = $A::RootElement.FindFirst($Scope::Children, $cond)
    if ($w) { return $w }
    Start-Sleep -Milliseconds 250
  }
  throw "Notepad window not found within $timeoutSec s"
}

function Find-TextArea($win, [int]$timeoutSec = 20) {
  # The window appears before its text control is in the UIA tree, so poll.
  $deadline = (Get-Date).AddSeconds($timeoutSec)
  while ((Get-Date) -lt $deadline) {
    foreach ($t in @($CT::Document, $CT::Edit)) {
      $c = New-Object System.Windows.Automation.PropertyCondition($A::ControlTypeProperty, $t)
      $e = $win.FindFirst($Scope::Descendants, $c)
      if ($e) { return $e }
    }
    foreach ($cls in @('RichEditD2DPT', 'Edit')) {
      $c = New-Object System.Windows.Automation.PropertyCondition($A::ClassNameProperty, $cls)
      $e = $win.FindFirst($Scope::Descendants, $c)
      if ($e) { return $e }
    }
    Start-Sleep -Milliseconds 300
  }
  return $null
}

function Dump-Tree($el, [int]$depth = 0, [int]$max = 6) {
  $out = @()
  if ($depth -gt $max) { return $out }
  $w = [System.Windows.Automation.TreeWalker]::RawViewWalker
  $ch = $w.GetFirstChild($el)
  while ($ch) {
    $out += ('  ' * $depth) + "$($ch.Current.ControlType.ProgrammaticName) class=$($ch.Current.ClassName) name=$($ch.Current.Name)"
    $out += Dump-Tree $ch ($depth + 1) $max
    $ch = $w.GetNextSibling($ch)
  }
  return $out
}

function Write-Result($result) {
  $json = $result | ConvertTo-Json -Depth 6
  [System.IO.File]::WriteAllText((Join-Path (Get-Location) $OutFile), $json, (New-Object System.Text.UTF8Encoding($false)))
  Write-Output $json
}

function Read-Text($el) {
  $p = $null
  if ($el.TryGetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern, [ref]$p)) {
    return @{ via = 'TextPattern'; text = $p.DocumentRange.GetText(-1) }
  }
  if ($el.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$p)) {
    return @{ via = 'ValuePattern'; text = $p.Current.Value }
  }
  return @{ via = 'none'; text = $null }
}

function Normalize([string]$s) { if ($null -eq $s) { return $null }; return ($s -replace "`r", '' ).TrimEnd("`n") }

$result = [ordered]@{
  os = [System.Environment]::OSVersion.VersionString
  runner = $env:ImageOS
  powershell = "$($PSVersionTable.PSEdition) $($PSVersionTable.PSVersion)"
  expected = $Expected
  methods = @()
}

$sw = [System.Diagnostics.Stopwatch]::StartNew()
Start-Process notepad.exe | Out-Null
$win = Find-NotepadWindow
$result.window_name = $win.Current.Name
$area = Find-TextArea $win
$result.launch_ms = $sw.ElapsedMilliseconds
if (-not $area) {
  $result.pass = $false
  $result.error = 'No text control found in Notepad UIA tree'
  $result.tree = Dump-Tree $win
  Get-Process notepad -ErrorAction SilentlyContinue | Stop-Process -Force
  Write-Result $result
  exit 1
}
$result.text_control = @{
  class = $area.Current.ClassName
  type = $area.Current.ControlType.ProgrammaticName
  offscreen = $area.Current.IsOffscreen
  enabled = $area.Current.IsEnabled
  keyboard_focusable = $area.Current.IsKeyboardFocusable
  framework = $area.Current.FrameworkId
  patterns = @($area.GetSupportedPatterns() | ForEach-Object { $_.ProgrammaticName })
}
$result.session = @{
  id = (Get-Process -Id $PID).SessionId
  user_interactive = [Environment]::UserInteractive
  notepad_path = (Get-Process notepad | Select-Object -First 1).Path
}

# A. ValuePattern.SetValue
$m = [ordered]@{ name = 'ValuePattern.SetValue' }
try {
  $vp = $null
  if ($area.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$vp) -and -not $vp.Current.IsReadOnly) {
    $t0 = $sw.ElapsedMilliseconds
    $vp.SetValue($Expected)
    Start-Sleep -Milliseconds 300
    $r = Read-Text $area
    $m.ms = $sw.ElapsedMilliseconds - $t0
    $m.read_via = $r.via
    $m.read_back = $r.text
    $m.pass = ((Normalize $r.text) -eq $Expected)
  } else { $m.pass = $false; $m.error = 'ValuePattern missing or read-only' }
} catch { $m.pass = $false; $m.error = $_.Exception.Message }
$result.methods += $m

# B. SendInput unicode typing (clear first)
$m = [ordered]@{ name = 'SendInput.Unicode' }
try {
  $vp = $null
  if ($area.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$vp) -and -not $vp.Current.IsReadOnly) { $vp.SetValue('') }
  elseif ($area.Current.NativeWindowHandle) { [UniInput]::SetText([IntPtr]$area.Current.NativeWindowHandle, '') | Out-Null }
  $hwnd = [IntPtr]$win.Current.NativeWindowHandle
  [UniInput]::SetForegroundWindow($hwnd) | Out-Null
  try { $area.SetFocus() } catch { $m.setfocus_error = $_.Exception.Message }
  Start-Sleep -Milliseconds 300
  $t0 = $sw.ElapsedMilliseconds
  $sent = [UniInput]::Type($Expected)
  Start-Sleep -Milliseconds 800
  $r = Read-Text $area
  $m.ms = $sw.ElapsedMilliseconds - $t0
  $m.events_sent = $sent
  $hEdit = [IntPtr]$area.Current.NativeWindowHandle
  if ($hEdit -ne [IntPtr]::Zero) {
    $w32 = [UniInput]::GetText($hEdit)
    $m.win32_read_back_pass = ((Normalize $w32) -eq $Expected)
    $m.win32_read_back_len = $w32.Length
  }
  $m.read_via = $r.via
  $m.read_back = $r.text
  $m.pass = ((Normalize $r.text) -eq $Expected)
} catch { $m.pass = $false; $m.error = $_.Exception.Message }
$result.methods += $m

# C. Win32 WM_SETTEXT / WM_GETTEXT on the control's HWND (not UIA; for comparison only)
$m = [ordered]@{ name = 'Win32.WM_SETTEXT'; uia = $false }
try {
  $h = [IntPtr]$area.Current.NativeWindowHandle
  if ($h -eq [IntPtr]::Zero) { throw 'text control has no HWND' }
  $t0 = $sw.ElapsedMilliseconds
  [UniInput]::SetText($h, $Expected) | Out-Null
  $txt = [UniInput]::GetText($h)
  $m.ms = $sw.ElapsedMilliseconds - $t0
  $m.read_back = $txt
  $m.pass = ((Normalize $txt) -eq $Expected)
  $r = Read-Text $area
  $m.uia_read_via = $r.via
  $m.uia_read_pass = ((Normalize $r.text) -eq $Expected)
} catch { $m.pass = $false; $m.error = $_.Exception.Message }
$result.methods += $m

# Close without saving: kill every Notepad we may have started.
Get-Process notepad -ErrorAction SilentlyContinue | Stop-Process -Force
$result.total_ms = $sw.ElapsedMilliseconds
# The trial is about UIA, so only methods A and B count toward pass.
$result.pass = [bool](@($result.methods | Where-Object { $_.pass -and $_.uia -ne $false }).Count -gt 0)

Write-Result $result
if ($env:GITHUB_STEP_SUMMARY) {
  $lines = @("### T2 UIA Notepad ($($result.runner), $($result.powershell))", "", "| Method | Pass | ms | Read via | Error |", "|---|---|---|---|---|")
  foreach ($x in $result.methods) { $lines += "| $($x.name) | $($x.pass) | $($x.ms) | $($x.read_via) | $($x.error) |" }
  $lines += "", "Control: $($result.text_control.class) / $($result.text_control.type). Launch $($result.launch_ms) ms."
  [System.IO.File]::AppendAllText($env:GITHUB_STEP_SUMMARY, ($lines -join "`n") + "`n", (New-Object System.Text.UTF8Encoding($false)))
}
if (-not $result.pass) { exit 1 }
