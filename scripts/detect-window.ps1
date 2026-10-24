param(
  [string]$ConfigPath
)

if ([string]::IsNullOrWhiteSpace($ConfigPath)) {
  Write-Error '缺少 ConfigPath 参数。'
  exit 1
}

$config = Get-Content -Raw -Encoding UTF8 -Path $ConfigPath | ConvertFrom-Json
$title = [string]$config.targetWindowTitle
$mode = [string]$config.matchMode

if ([string]::IsNullOrWhiteSpace($title)) {
  Write-Error '请先配置目标窗口标题。'
  exit 1
}

Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public class Win32Detect {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
}
"@

$matched = $null
[Win32Detect]::EnumWindows({
  param($hWnd, $lParam)
  if (-not [Win32Detect]::IsWindowVisible($hWnd)) { return $true }
  $builder = New-Object System.Text.StringBuilder 512
  [void][Win32Detect]::GetWindowText($hWnd, $builder, $builder.Capacity)
  $windowTitle = $builder.ToString()
  if ([string]::IsNullOrWhiteSpace($windowTitle)) { return $true }
  $isMatch = $false
  if ($mode -eq 'exact') {
    $isMatch = ($windowTitle -eq $title)
  } else {
    $isMatch = $windowTitle.Contains($title)
  }
  if ($isMatch) {
    $rect = New-Object Win32Detect+RECT
    [Win32Detect]::GetWindowRect($hWnd, [ref]$rect) | Out-Null
    $script:matched = @{
      title = $windowTitle
      left = $rect.Left
      top = $rect.Top
      width = $rect.Right - $rect.Left
      height = $rect.Bottom - $rect.Top
    }
    return $false
  }
  return $true
}, [IntPtr]::Zero) | Out-Null

if ($null -eq $matched) {
  Write-Error "未找到目标窗口：$title"
  exit 2
}

$matched | ConvertTo-Json -Compress
