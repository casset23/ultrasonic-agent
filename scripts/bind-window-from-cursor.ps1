param(
  [string]$TargetHwnd
)

Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public class Win32Bind {
  [StructLayout(LayoutKind.Sequential)]
  public struct POINT { public int X; public int Y; }
  [StructLayout(LayoutKind.Sequential)]
  public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT point);
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT point);
  [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr hWnd, uint gaFlags);
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
  [DllImport("user32.dll")] public static extern int GetClassName(IntPtr hWnd, StringBuilder text, int count);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
  public const uint GA_ROOT = 2;
}
"@

function Get-WindowInfo($targetHwnd) {
  if ($targetHwnd -eq [IntPtr]::Zero -or -not [Win32Bind]::IsWindow($targetHwnd)) {
    Write-Error 'Target window is invalid.'
    exit 1
  }

  $titleBuilder = New-Object System.Text.StringBuilder 512
  [void][Win32Bind]::GetWindowText($targetHwnd, $titleBuilder, $titleBuilder.Capacity)

  $classBuilder = New-Object System.Text.StringBuilder 512
  [void][Win32Bind]::GetClassName($targetHwnd, $classBuilder, $classBuilder.Capacity)

  $rect = New-Object Win32Bind+RECT
  [Win32Bind]::GetWindowRect($targetHwnd, [ref]$rect) | Out-Null

  $processId = 0
  [Win32Bind]::GetWindowThreadProcessId($targetHwnd, [ref]$processId) | Out-Null
  $processName = ''
  try {
    $processName = (Get-Process -Id $processId -ErrorAction Stop).ProcessName
  } catch {
  }

  return @{
    hwnd = $targetHwnd.ToInt64().ToString()
    title = $titleBuilder.ToString()
    className = $classBuilder.ToString()
    processId = $processId.ToString()
    processName = $processName
    left = $rect.Left
    top = $rect.Top
    width = $rect.Right - $rect.Left
    height = $rect.Bottom - $rect.Top
  }
}

$target = [IntPtr]::Zero
if (-not [string]::IsNullOrWhiteSpace($TargetHwnd)) {
  try {
    $candidate = [IntPtr]::new([int64]$TargetHwnd)
    if ([Win32Bind]::IsWindow($candidate)) {
      $target = $candidate
    }
  } catch {
  }
}

if ($target -eq [IntPtr]::Zero) {
  $point = New-Object Win32Bind+POINT
  [Win32Bind]::GetCursorPos([ref]$point) | Out-Null
  $hwnd = [Win32Bind]::WindowFromPoint($point)
  $target = [Win32Bind]::GetAncestor($hwnd, [Win32Bind]::GA_ROOT)
}

if ($target -eq [IntPtr]::Zero) {
  Write-Error 'No window found.'
  exit 1
}

Get-WindowInfo $target | ConvertTo-Json -Compress
