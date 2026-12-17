<#
.SYNOPSIS
  Real Native Windows Desktop .exe Visual QA for Portable Calculator Tool.
.DESCRIPTION
  Builds the release Windows desktop binary (unless -SkipBuild is passed),
  launches the ACTUAL compiled target\release\portable-calculator-tool.exe
  in deterministic view modes (--view=date|percent|standard|scientific and --mini),
  locates the visible Tauri WebView2 top-level window, captures it into
  target/visual-qa/desktop-exe-*.png via Win32 PrintWindow / DWM screen compositor,
  verifies each capture has real rendered content, and terminates cleanly.
#>
[CmdletBinding()]
param(
  [switch]$SkipBuild,
  [switch]$Graph3D,
  [switch]$Statistics,
  [switch]$Geometry,
  [int]$SettleMs = 2400,
  [string]$OutputDirectory
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent $PSScriptRoot
$OutDir = Join-Path $Root "target\visual-qa"
if ($OutputDirectory) { $OutDir = [IO.Path]::GetFullPath($OutputDirectory) }
$ExePath = Join-Path $Root "target\release\portable-calculator-tool.exe"

$QaTemp = Join-Path ([IO.Path]::GetTempPath()) ("pcalc-exe-qa-" + [guid]::NewGuid().ToString("N"))
$PreviousProfile = $env:WEBVIEW2_USER_DATA_FOLDER
$PreviousArguments = $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS
Push-Location $Root
try {
  if (-not $SkipBuild) {
    Write-Host "desktop-visual-qa: building release portable-calculator-tool.exe..."
    cargo build --release -p portable-calculator-tool --locked
    if ($LASTEXITCODE -ne 0) {
      throw "cargo build --release failed with exit code $LASTEXITCODE"
    }
  }
  if (-not (Test-Path $ExePath)) {
    throw "Missing release binary at $ExePath"
  }

  New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

  Add-Type -AssemblyName System.Drawing
  if (-not ("PcalcWinCaptureV2" -as [type])) {
    Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Text;

public static class PcalcWinCaptureV2 {
  [StructLayout(LayoutKind.Sequential)]
  public struct RECT {
    public int Left;
    public int Top;
    public int Right;
    public int Bottom;
  }

  private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

  [DllImport("user32.dll")]
  private static extern bool SetProcessDpiAwarenessContext(IntPtr dpiContext);

  [DllImport("user32.dll")]
  private static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

  [DllImport("user32.dll")]
  private static extern bool IsWindowVisible(IntPtr hWnd);

  [DllImport("user32.dll")]
  private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  private static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

  [DllImport("user32.dll")]
  private static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

  [DllImport("user32.dll")]
  private static extern bool PrintWindow(IntPtr hWnd, IntPtr hdcBlt, uint nFlags);

  [DllImport("user32.dll")]
  private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

  [DllImport("user32.dll")]
  private static extern bool SetForegroundWindow(IntPtr hWnd);

  [DllImport("user32.dll")]
  private static extern bool PostMessage(IntPtr hWnd, uint message, IntPtr wParam, IntPtr lParam);

  [DllImport("user32.dll")]
  private static extern IntPtr SendMessage(IntPtr hWnd, uint message, IntPtr wParam, IntPtr lParam);

  public static string CloseAppWindows(uint appPid, bool standaloneMini) {
    var minis = new List<KeyValuePair<IntPtr,string>>();
    var main = new List<KeyValuePair<IntPtr,string>>();
    EnumWindows((window, unused) => {
      uint pid;
      GetWindowThreadProcessId(window, out pid);
      if (pid != appPid) return true;
      var caption = new StringBuilder(256);
      GetWindowText(window, caption, caption.Capacity);
      string title = caption.ToString();
      var item = new KeyValuePair<IntPtr,string>(window, title);
      if (title.StartsWith("Portable Calculator \u2014 Mini", StringComparison.Ordinal)) minis.Add(item);
      if (title == "Portable Calculator Tool") main.Add(item);
      return true;
    }, IntPtr.Zero);
    if (standaloneMini) {
      if (minis.Count != 1 || main.Count != 0) throw new InvalidOperationException("Expected exactly one standalone Mini");
    } else if (main.Count != 1) {
      throw new InvalidOperationException("Expected one native Main window, found " + main.Count);
    }
    minis.AddRange(main);
    var closed = new List<string>();
    foreach (var item in minis) {
      if (!PostMessage(item.Key, 0x0010, IntPtr.Zero, IntPtr.Zero))
        throw new InvalidOperationException("Could not send WM_CLOSE to " + item.Value);
      var timer = System.Diagnostics.Stopwatch.StartNew();
      uint owner;
      while (GetWindowThreadProcessId(item.Key, out owner) != 0 && owner == appPid) {
        if (timer.ElapsedMilliseconds > 10000)
          throw new InvalidOperationException("WM_CLOSE left the native window open: " + item.Value);
        System.Threading.Thread.Sleep(40);
      }
      closed.Add(item.Value);
    }
    return String.Join(" -> ", closed);
  }

  public static double IconDifference(IntPtr window, string reference) {
    // WM_GETICON obtains the window's actual caption icon. Compare after compositing
    // both versions over white to tolerate native DPI resampling on transparent edges.
    IntPtr handle = SendMessage(window, 0x007F, IntPtr.Zero, IntPtr.Zero);
    if (handle == IntPtr.Zero) handle = SendMessage(window, 0x007F, new IntPtr(1), IntPtr.Zero);
    if (handle == IntPtr.Zero) throw new InvalidOperationException("Window has no icon.");
    using (Bitmap native = Icon.FromHandle(handle).ToBitmap())
    using (Bitmap source = new Bitmap(reference))
    using (Bitmap actual = new Bitmap(32,32))
    using (Bitmap expected = new Bitmap(32,32)) {
      using (Graphics a = Graphics.FromImage(actual)) { a.Clear(Color.White); a.DrawImage(native,0,0,32,32); }
      using (Graphics b = Graphics.FromImage(expected)) { b.Clear(Color.White); b.DrawImage(source,0,0,32,32); }
      long difference = 0;
      for (int y = 0; y < 32; y++) for (int x = 0; x < 32; x++) {
        Color a = actual.GetPixel(x,y), b = expected.GetPixel(x,y);
        difference += Math.Abs(a.R-b.R) + Math.Abs(a.G-b.G) + Math.Abs(a.B-b.B);
      }
      return difference / (32.0*32*3);
    }
  }

  [DllImport("user32.dll")]
  private static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);

  [DllImport("dwmapi.dll")]
  private static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out RECT pvAttribute, int cbAttribute);

  private const uint PW_RENDERFULLCONTENT = 2;
  private const int DWMWA_EXTENDED_FRAME_BOUNDS = 9;
  private const int SW_RESTORE = 9;
  private static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);
  private static readonly IntPtr HWND_NOTOPMOST = new IntPtr(-2);
  private const uint SWP_NOSIZE = 0x0001;
  private const uint SWP_NOMOVE = 0x0002;
  private const uint SWP_SHOWWINDOW = 0x0040;

  public static void InitDpi() {
    try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch {}
  }

  public static IntPtr FindVisibleWindowForPid(uint targetPid, string expectedTitle) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((hWnd, lParam) => {
      if (!IsWindowVisible(hWnd)) return true;
      uint pid;
      GetWindowThreadProcessId(hWnd, out pid);
      if (pid != targetPid) return true;
      var sb = new StringBuilder(256);
      GetWindowText(hWnd, sb, sb.Capacity);
      string title = sb.ToString();
      RECT r;
      GetWindowRect(hWnd, out r);
      int w = r.Right - r.Left;
      int h = r.Bottom - r.Top;
      if (w >= 200 && h >= 200 && title == expectedTitle) {
        found = hWnd;
        return false;
      }
      return true;
    }, IntPtr.Zero);
    return found;
  }

  private static int SampleDistinctColors(Bitmap bmp) {
    var distinct = new HashSet<int>();
    int stepX = Math.Max(1, bmp.Width / 32);
    int stepY = Math.Max(1, bmp.Height / 32);
    for (int y = 0; y < bmp.Height; y += stepY) {
      for (int x = 0; x < bmp.Width; x += stepX) {
        distinct.Add(bmp.GetPixel(x, y).ToArgb());
      }
    }
    return distinct.Count;
  }

  public static int[] CaptureWindow(IntPtr hWnd, string outPath) {
    InitDpi();
    ShowWindow(hWnd, SW_RESTORE);
    SetWindowPos(hWnd, HWND_TOPMOST, 32, 32, 0, 0, SWP_NOSIZE | SWP_SHOWWINDOW);
    SetForegroundWindow(hWnd);
    System.Threading.Thread.Sleep(250);

    RECT fullRect;
    GetWindowRect(hWnd, out fullRect);
    int fullW = Math.Max(1, fullRect.Right - fullRect.Left);
    int fullH = Math.Max(1, fullRect.Bottom - fullRect.Top);

    RECT dwmRect;
    int hr = DwmGetWindowAttribute(hWnd, DWMWA_EXTENDED_FRAME_BOUNDS, out dwmRect, Marshal.SizeOf(typeof(RECT)));
    RECT targetRect = (hr == 0 && dwmRect.Right > dwmRect.Left && dwmRect.Bottom > dwmRect.Top) ? dwmRect : fullRect;
    int w = Math.Max(1, targetRect.Right - targetRect.Left);
    int h = Math.Max(1, targetRect.Bottom - targetRect.Top);

    // 1. Try PrintWindow with PW_RENDERFULLCONTENT
    using (Bitmap raw = new Bitmap(fullW, fullH, PixelFormat.Format32bppArgb)) {
      using (Graphics g = Graphics.FromImage(raw)) {
        IntPtr hdc = g.GetHdc();
        try {
          PrintWindow(hWnd, hdc, PW_RENDERFULLCONTENT);
        } finally {
          g.ReleaseHdc(hdc);
        }
      }
      int cropX = Math.Max(0, targetRect.Left - fullRect.Left);
      int cropY = Math.Max(0, targetRect.Top - fullRect.Top);
      int cropW = Math.Min(w, fullW - cropX);
      int cropH = Math.Min(h, fullH - cropY);
      if (cropW > 0 && cropH > 0) {
        using (Bitmap cropped = raw.Clone(new Rectangle(cropX, cropY, cropW, cropH), PixelFormat.Format32bppArgb)) {
          int c = SampleDistinctColors(cropped);
          if (c >= 12) {
            cropped.Save(outPath, ImageFormat.Png);
            SetWindowPos(hWnd, HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOSIZE | SWP_NOMOVE);
            return new int[] { cropped.Width, cropped.Height, c, 1 };
          }
        }
      }
    }

    // 2. Capture live DWM composited window pixels via CopyFromScreen (required for WebView2 GPU DirectComposition)
    using (Bitmap screenBmp = new Bitmap(w, h, PixelFormat.Format32bppArgb)) {
      using (Graphics g = Graphics.FromImage(screenBmp)) {
        g.CopyFromScreen(targetRect.Left, targetRect.Top, 0, 0, new Size(w, h), CopyPixelOperation.SourceCopy);
      }
      int c = SampleDistinctColors(screenBmp);
      screenBmp.Save(outPath, ImageFormat.Png);
      SetWindowPos(hWnd, HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOSIZE | SWP_NOMOVE);
      return new int[] { screenBmp.Width, screenBmp.Height, c, 2 };
    }
  }
}
"@
  }

  [PcalcWinCaptureV2]::InitDpi()

  $Targets = @(
    @{ Name = "desktop-exe-mini.png";       Args = @("--view=standard", "--no-single-instance") },
    @{ Name = "desktop-exe-mini-scientific.png"; Args = @("--view=standard", "--no-single-instance") },
    @{ Name = "desktop-exe-about.png";      Args = @("--view=standard", "--no-single-instance") },
    @{ Name = "desktop-exe-date.png";       Args = @("--view=date", "--no-single-instance") },
    @{ Name = "desktop-exe-percent.png";    Args = @("--view=percent", "--no-single-instance") },
    @{ Name = "desktop-exe-standard.png";   Args = @("--view=standard", "--no-single-instance") },
    @{ Name = "desktop-exe-scientific.png"; Args = @("--view=scientific", "--no-single-instance") },
    @{ Name = "desktop-exe-programmer.png"; Args = @("--view=programmer", "--no-single-instance") },
    @{ Name = "desktop-exe-units.png";      Args = @("--view=units", "--no-single-instance") },
    @{ Name = "desktop-exe-graphing.png";   Args = @("--view=graphing", "--no-single-instance") },
    @{ Name = "desktop-exe-daylight.png";   Args = @("--view=graphing", "--theme=daylight", "--no-single-instance") },
    @{ Name = "desktop-exe-retro.png";      Args = @("--view=standard", "--theme=retro", "--no-single-instance") },
    @{ Name = "desktop-exe-arabic-rtl.png"; Args = @("--view=date", "--lang=ar", "--no-single-instance") },
    @{ Name = "desktop-exe-palette.png";    Args = @("--view=standard", "--no-single-instance") },
    @{ Name = "desktop-exe-aaa-contrast.png"; Args = @("--view=date", "--contrast=more", "--scale=150", "--no-single-instance") }
  )
  if ($Graph3D) {
    $Targets = @(
      @{ Name = "desktop-exe-surface-plane.png"; Args = @("--view=scientific", "--no-single-instance") },
      @{ Name = "desktop-exe-cross-section.png"; Args = @("--view=scientific", "--theme=daylight", "--no-single-instance") },
      @{ Name = "desktop-exe-line-plane.png"; Args = @("--view=scientific", "--no-single-instance") },
      @{ Name = "desktop-exe-mini-3d.png"; Args = @("--mini", "--view=scientific", "--no-single-instance") },
      @{ Name = "desktop-exe-synchronized-3d.png"; Args = @("--view=scientific", "--theme=retro", "--no-single-instance") }
    )
  }

  $Captured = @()
  if ($Statistics) {
    $Targets = foreach ($scene in @("lists", "box", "histogram", "brokenLine", "bar", "pie", "qq", "density", "regression", "three-graphs", "test", "anova", "interaction", "interval")) {
      $theme = if ($scene -in @("box","qq","test","interval")) { "daylight" } elseif ($scene -in @("pie","anova")) { "retro" } else { "terminal" }
      @{ Name = "desktop-exe-stat-$scene.png"; Args = @("--view=scientific", "--theme=$theme", "--no-single-instance") }
    }
    $Targets += @{ Name = "desktop-exe-mini-stat.png"; Args = @("--mini", "--view=scientific", "--no-single-instance") }
  }
  $CaptureDetails = @()
  if ($Geometry) {
    $Targets = @(
      @{ Name = "desktop-exe-geometry-lock.png"; Args = @("--view=scientific", "--no-single-instance") },
      @{ Name = "desktop-exe-geometry-euler.png"; Args = @("--view=scientific", "--theme=daylight", "--no-single-instance") },
      @{ Name = "desktop-exe-geometry-lens.png"; Args = @("--view=scientific", "--theme=retro", "--lang=ja", "--no-single-instance") },
      @{ Name = "desktop-exe-geometry-locus.png"; Args = @("--view=scientific", "--no-single-instance") },
      @{ Name = "desktop-exe-mini-geometry.png"; Args = @("--mini", "--view=scientific", "--lang=ar", "--no-single-instance") }
    )
  }
  New-Item -ItemType Directory -Path $QaTemp | Out-Null
  $env:WEBVIEW2_USER_DATA_FOLDER = $QaTemp
  $smokeOut = Join-Path $QaTemp "smoke.log"
  $smoke = Start-Process -FilePath $ExePath -ArgumentList "--smoke-test" -WindowStyle Hidden -RedirectStandardOutput $smokeOut -PassThru
  $null = $smoke.Handle
  if (-not $smoke.WaitForExit(45000)) {
    Stop-Process -Id $smoke.Id -Force
    throw "Release executable --smoke-test timed out."
  }
  $smokeText = Get-Content -Raw -LiteralPath $smokeOut
  $version = (Get-Content -Encoding utf8 -Raw -LiteralPath "src-tauri/tauri.conf.json" | ConvertFrom-Json).version
  $expectedSmoke = "SMOKE_TEST_OK portable-calc-smoke-test app=" + $version + " "
  if ($smoke.ExitCode -ne 0 -or !$smokeText -or !$smokeText.Contains($expectedSmoke)) {
    throw "Release executable --smoke-test failed (exit $($smoke.ExitCode)): $smokeText"
  }
  Write-Host $smokeText

  foreach ($t in $Targets) {
    $outFile = Join-Path $OutDir $t.Name
    $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
    $listener.Start()
    $port = $listener.LocalEndpoint.Port
    $listener.Stop()
    $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=$port --remote-debugging-address=127.0.0.1"
    $scene = $t.Name.Substring("desktop-exe-".Length).Replace(".png", "")
    # Each process has a fresh WebView2 browser and an in-memory Rust DocStore.
    $env:WEBVIEW2_USER_DATA_FOLDER = Join-Path $QaTemp $scene
    $proc = Start-Process -FilePath $ExePath -ArgumentList ($t.Args + "--visual-qa") -PassThru
    try {
      if ($Geometry) {
        node scripts/desktop-geometry-qa.mjs $port $scene
      } elseif ($Statistics) {
        node scripts/desktop-stat-qa.mjs $port $scene
      } elseif ($Graph3D) {
        node scripts/desktop-3d-qa.mjs $port $scene
      } else {
        node scripts/desktop-ui-qa.mjs $port $scene
      }
      if ($LASTEXITCODE -ne 0) { throw "Release WebView2 UI check failed for $scene." }
      $deadline = (Get-Date).AddSeconds(20)
      $hwnd = [IntPtr]::Zero
      $expectedTitle = if ($scene.StartsWith("mini")) { "Portable Calculator " + [char]0x2014 + " Mini" } else { "Portable Calculator Tool" }
      while ((Get-Date) -lt $deadline) {
        if ($proc.HasExited) {
          throw "Process exited early (code $($proc.ExitCode)) for $($t.Name)"
        }
        $hwnd = [PcalcWinCaptureV2]::FindVisibleWindowForPid([uint32]$proc.Id, $expectedTitle)
        if ($hwnd -ne [IntPtr]::Zero) {
          break
        }
        Start-Sleep -Milliseconds 120
      }
      if ($hwnd -eq [IntPtr]::Zero) {
        throw "Timed out waiting for visible Portable Calculator window for $($t.Name)"
      }

      # Allow WebView2 + Rust IPC boot + initial paint to complete
      $iconError = [PcalcWinCaptureV2]::IconDifference($hwnd, (Join-Path $Root "src-tauri/icons/32x32.png"))
      if ($iconError -gt 30) { throw "Title-bar artwork differs from the project icon ($iconError mean RGB difference)." }
      Start-Sleep -Milliseconds $SettleMs
      $stats = [PcalcWinCaptureV2]::CaptureWindow($hwnd, $outFile)
      $w = $stats[0]
      $h = $stats[1]
      $colors = $stats[2]
      $method = if ($stats[3] -eq 1) { "PrintWindow" } else { "DWM-Screen" }
      if ($colors -lt 8) {
        Start-Sleep -Milliseconds 1500
        $stats = [PcalcWinCaptureV2]::CaptureWindow($hwnd, $outFile)
        $w = $stats[0]
        $h = $stats[1]
        $colors = $stats[2]
        $method = if ($stats[3] -eq 1) { "PrintWindow" } else { "DWM-Screen" }
      }
      if ($colors -lt 8) {
        throw "Captured window for $($t.Name) appears blank ($colors distinct sampled colors)."
      }
      $Captured += "$outFile (${w}x${h}, $colors colors, $method)"
      if ($Graph3D -or $Statistics -or $Geometry) {
        $CaptureDetails += [ordered]@{
          scene = $scene; file = $t.Name; width = $w; height = $h
          sampledColors = $colors; captureMethod = $method
          sha256 = (Get-FileHash -LiteralPath $outFile -Algorithm SHA256).Hash.ToLowerInvariant()
        }
      }
      $closed = [PcalcWinCaptureV2]::CloseAppWindows([uint32]$proc.Id, ($scene -in @("mini-3d","mini-stat","mini-geometry")))
      Write-Host "desktop-visual-qa closed $scene HWNDs in order: $closed"
      if (!$proc.WaitForExit(10000)) { throw "Closing all $scene windows did not exit the application." }
      $deadline = (Get-Date).AddSeconds(12)
      do {
        $orphans = @(Get-CimInstance Win32_Process -Filter "Name = 'msedgewebview2.exe'" | Where-Object {
          $_.CommandLine -and $_.CommandLine.Contains($env:WEBVIEW2_USER_DATA_FOLDER)
        })
        if ($orphans.Count -gt 0) { Start-Sleep -Milliseconds 200 }
      } while ($orphans.Count -gt 0 -and (Get-Date) -lt $deadline)
      if ($orphans.Count -gt 0) { throw "WebView2 processes survived closing $scene." }
    } finally {
      if (-not $proc.HasExited) {
        Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
        $proc.WaitForExit(3000) | Out-Null
      }
    }
  }

  $remaining = @(Get-CimInstance Win32_Process -Filter "Name = 'msedgewebview2.exe'" | Where-Object {
    $_.CommandLine -and $_.CommandLine.Contains($QaTemp)
  })
  if ($remaining.Count) { throw "A WebView2 process survived the complete desktop run." }
  if ($Graph3D -or $Statistics -or $Geometry) {
    $receipt = [ordered]@{
      capturedUtc = [DateTime]::UtcNow.ToString("o"); version = $version
      executableSha256 = (Get-FileHash -LiteralPath $ExePath -Algorithm SHA256).Hash.ToLowerInvariant()
      smoke = $smokeText.Trim(); orphanCount = $remaining.Count; scenes = $CaptureDetails
    }
    $filename = if ($Geometry) { "geometry-native.json" } elseif ($Statistics) { "statistics-native.json" } else { "graph3d-native.json" }
    [IO.File]::WriteAllText((Join-Path $OutDir $filename), ($receipt | ConvertTo-Json -Depth 5))
  }
  Write-Host "ORPHAN_PROCESS_COUNT=$($remaining.Count)"
  Write-Host "desktop-visual-qa OK: captured $($Captured.Count) real native Windows .exe screenshots:"
  foreach ($line in $Captured) {
    Write-Host "  - $line"
  }
} finally {
  $env:WEBVIEW2_USER_DATA_FOLDER = $PreviousProfile
  $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = $PreviousArguments
  if (Test-Path -LiteralPath $QaTemp) {
    $qaPath = (Resolve-Path -LiteralPath $QaTemp).Path
    $tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')
    if ((Split-Path -Parent $qaPath) -eq $tempRoot -and (Split-Path -Leaf $qaPath) -match '^pcalc-exe-qa-[0-9a-f]{32}$') {
      Remove-Item -LiteralPath $qaPath -Recurse -Force -ErrorAction SilentlyContinue
    }
  }
  Pop-Location
}
