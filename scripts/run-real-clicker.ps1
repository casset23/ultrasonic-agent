param(
  [string]$RuntimePath
)

if ([string]::IsNullOrWhiteSpace($RuntimePath)) {
  Write-Error 'Missing RuntimePath.'
  exit 1
}

$data = Get-Content -Raw -Encoding UTF8 -Path $RuntimePath | ConvertFrom-Json
$config = $data.config
$payload = $data.payload
$title = [string]$config.targetWindowTitle
$mode = [string]$config.matchMode
$targetMode = [string]$config.targetMode
$boundWindow = $config.boundWindow
$boundHwnd = ''
if ($null -ne $boundWindow) {
  $boundHwnd = [string]$boundWindow.hwnd
}
$coordinateMode = [string]$config.coordinateMode
$delayMs = [int]$config.delayMs
$clearBeforePaste = [bool]$config.clearBeforePaste
$autoConfirm = [bool]$config.autoConfirm

if ([string]::IsNullOrWhiteSpace($title) -and [string]::IsNullOrWhiteSpace($boundHwnd)) {
  Write-Error 'Missing target window binding.'
  exit 1
}

if ($null -eq $config.findingPoint -or $null -eq $config.conclusionPoint) {
  Write-Error 'Missing finding or conclusion point.'
  exit 1
}

$phaseDelayMs = [Math]::Max($delayMs, 1000)

Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public class Win32Clicker {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
  [DllImport("user32.dll")] public static extern int GetClassName(IntPtr hWnd, StringBuilder text, int count);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extraInfo);
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
  [DllImport("user32.dll", SetLastError = true)] public static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
  public const int INPUT_KEYBOARD = 1;
  public const uint KEYEVENTF_KEYUP = 0x0002;
  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public InputUnion U; }
  [StructLayout(LayoutKind.Explicit)] public struct InputUnion { [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public UIntPtr dwExtraInfo; }
}
"@

function Get-WindowTitle($hWnd) {
  $builder = New-Object System.Text.StringBuilder 512
  [void][Win32Clicker]::GetWindowText($hWnd, $builder, $builder.Capacity)
  return $builder.ToString()
}

function Get-WindowClassName($hWnd) {
  $builder = New-Object System.Text.StringBuilder 512
  [void][Win32Clicker]::GetClassName($hWnd, $builder, $builder.Capacity)
  return $builder.ToString()
}

function Get-TargetWindowByTitle($targetTitle, $matchMode) {
  $script:matched = [IntPtr]::Zero
  [Win32Clicker]::EnumWindows({
    param($hWnd, $lParam)
    if (-not [Win32Clicker]::IsWindowVisible($hWnd)) { return $true }
    $windowTitle = Get-WindowTitle $hWnd
    if ([string]::IsNullOrWhiteSpace($windowTitle)) { return $true }

    $isMatch = $false
    if ($matchMode -eq 'exact') {
      $isMatch = ($windowTitle -eq $targetTitle)
    } else {
      $isMatch = $windowTitle.Contains($targetTitle)
    }

    if ($isMatch) {
      $script:matched = $hWnd
      return $false
    }

    return $true
  }, [IntPtr]::Zero) | Out-Null

  return $script:matched
}

function Get-ReboundWindow($windowInfo) {
  $script:matched = [IntPtr]::Zero
  [Win32Clicker]::EnumWindows({
    param($hWnd, $lParam)
    if (-not [Win32Clicker]::IsWindowVisible($hWnd)) { return $true }

    $titleCandidate = Get-WindowTitle $hWnd
    $classCandidate = Get-WindowClassName $hWnd
    $windowPid = 0
    [Win32Clicker]::GetWindowThreadProcessId($hWnd, [ref]$windowPid) | Out-Null

    $titleOk = $true
    $classOk = $true
    $pidOk = $true

    if (-not [string]::IsNullOrWhiteSpace([string]$windowInfo.title)) {
      $titleOk = ($titleCandidate -eq [string]$windowInfo.title)
    }
    if (-not [string]::IsNullOrWhiteSpace([string]$windowInfo.className)) {
      $classOk = ($classCandidate -eq [string]$windowInfo.className)
    }
    if (-not [string]::IsNullOrWhiteSpace([string]$windowInfo.processId)) {
      $pidOk = ($windowPid.ToString() -eq [string]$windowInfo.processId)
    }

    if ($titleOk -and $classOk -and $pidOk) {
      $script:matched = $hWnd
      return $false
    }

    return $true
  }, [IntPtr]::Zero) | Out-Null

  return $script:matched
}

function Send-KeyInput($virtualKey, $isKeyUp) {
  $input = New-Object Win32Clicker+INPUT
  $input.type = [Win32Clicker]::INPUT_KEYBOARD
  $keyboardInput = New-Object Win32Clicker+KEYBDINPUT
  $keyboardInput.wVk = [uint16]$virtualKey
  $keyboardInput.wScan = 0
  $keyboardInput.dwFlags = $(if ($isKeyUp) { [Win32Clicker]::KEYEVENTF_KEYUP } else { 0 })
  $keyboardInput.time = 0
  $keyboardInput.dwExtraInfo = [UIntPtr]::Zero
  $input.U.ki = $keyboardInput
  [void][Win32Clicker]::SendInput(1, @($input), [System.Runtime.InteropServices.Marshal]::SizeOf([type][Win32Clicker+INPUT]))
}

function Send-ControlKeyCombo($virtualKey) {
  Send-KeyInput 0x11 $false
  Start-Sleep -Milliseconds 80
  Send-KeyInput $virtualKey $false
  Start-Sleep -Milliseconds 80
  Send-KeyInput $virtualKey $true
  Start-Sleep -Milliseconds 80
  Send-KeyInput 0x11 $true
}

function Send-SingleKey($virtualKey) {
  Send-KeyInput $virtualKey $false
  Start-Sleep -Milliseconds 80
  Send-KeyInput $virtualKey $true
}

function Activate-Window($hWnd, $sleepMs) {
  [Win32Clicker]::ShowWindow($hWnd, 9) | Out-Null
  Start-Sleep -Milliseconds 200
  [Win32Clicker]::SetForegroundWindow($hWnd) | Out-Null
  Start-Sleep -Milliseconds $sleepMs
}

function Get-AbsolutePoint($point, $rect, $mode) {
  $x = [int]$point.x
  $y = [int]$point.y

  if ($mode -eq 'window-relative') {
    $x = $rect.Left + $x
    $y = $rect.Top + $y
  }

  return @{ x = $x; y = $y }
}

function Focus-InputAtPoint($point, $rect, $mode, $sleepMs) {
  $absolutePoint = Get-AbsolutePoint $point $rect $mode
  [Win32Clicker]::SetCursorPos($absolutePoint.x, $absolutePoint.y) | Out-Null
  [Win32Clicker]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
  [Win32Clicker]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds $sleepMs
  [Win32Clicker]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
  [Win32Clicker]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds $sleepMs
}

function Replace-InputText($text, $sleepMs, $shouldClear) {
  if ($shouldClear) {
    Send-ControlKeyCombo 0x41
    Start-Sleep -Milliseconds $sleepMs
    Send-SingleKey 0x08
    Start-Sleep -Milliseconds $sleepMs
  }

  Set-Clipboard -Value ([string]$text)
  Start-Sleep -Milliseconds $sleepMs
  Send-ControlKeyCombo 0x56
  Start-Sleep -Milliseconds $sleepMs
}

function Invoke-FindingPaste($point, $text, $rect, $mode, $sleepMs, $shouldClear) {
  Focus-InputAtPoint $point $rect $mode $sleepMs
  Replace-InputText $text $sleepMs $shouldClear
}

function Invoke-ConclusionPaste($point, $text, $rect, $mode, $sleepMs, $shouldClear, $hWnd) {
  Activate-Window $hWnd $sleepMs
  Focus-InputAtPoint $point $rect $mode $sleepMs
  Start-Sleep -Milliseconds $sleepMs
  Focus-InputAtPoint $point $rect $mode $sleepMs
  Replace-InputText $text $sleepMs $shouldClear
}

$hwnd = [IntPtr]::Zero
if (-not [string]::IsNullOrWhiteSpace($boundHwnd)) {
  try {
    $candidate = [IntPtr]::new([int64]$boundHwnd)
    if ([Win32Clicker]::IsWindow($candidate)) {
      $hwnd = $candidate
    }
  } catch {
  }
}

if ($hwnd -eq [IntPtr]::Zero -and $targetMode -eq 'bound' -and $null -ne $boundWindow) {
  $hwnd = Get-ReboundWindow $boundWindow
}

if ($hwnd -eq [IntPtr]::Zero -and -not [string]::IsNullOrWhiteSpace($title)) {
  $hwnd = Get-TargetWindowByTitle $title $mode
}

if ($hwnd -eq [IntPtr]::Zero) {
  Write-Error 'Window not found. Please re-bind target window.'
  exit 2
}

Activate-Window $hwnd $phaseDelayMs

$rect = New-Object Win32Clicker+RECT
[Win32Clicker]::GetWindowRect($hwnd, [ref]$rect) | Out-Null

Invoke-FindingPaste $config.findingPoint $payload.finding $rect $coordinateMode $phaseDelayMs $clearBeforePaste
Start-Sleep -Milliseconds $phaseDelayMs
Invoke-ConclusionPaste $config.conclusionPoint $payload.conclusion $rect $coordinateMode $phaseDelayMs $clearBeforePaste $hwnd

if ($autoConfirm -and $null -ne $config.confirmPoint) {
  Activate-Window $hwnd $phaseDelayMs
  Focus-InputAtPoint $config.confirmPoint $rect $coordinateMode $phaseDelayMs
}

Write-Output 'PowerShell clicker completed.'
