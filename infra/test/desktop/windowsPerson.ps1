# What a person does at the screen of a Windows PC, for windowsAppRun.ts (windowsHand.ts). It is asked with the files
# 1.json, 2.json and so on of $Folder, each JSON { act, one, two }, and answers with JSON { result, error } in
# 1.answer.json and so on, until it is asked to leave.
param([Parameter(Mandatory)][string]$Folder)

$ErrorActionPreference = 'Stop'

Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

[ComImport, Guid("2e941141-7f97-4756-ba1d-9decde894a3d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IApplicationActivationManager {
  void ActivateApplication([MarshalAs(UnmanagedType.LPWStr)] string app, [MarshalAs(UnmanagedType.LPWStr)] string arguments, uint options, out uint processId);
}

[ComImport, Guid("53E31837-6600-4A81-9395-75CFFE746F94"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface INotificationActivationCallback {
  void Activate([MarshalAs(UnmanagedType.LPWStr)] string app, [MarshalAs(UnmanagedType.LPWStr)] string launch, IntPtr data, uint count);
}

public static class Person {
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
  static extern int GetPackageFullName(IntPtr process, ref uint length, StringBuilder name);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern bool SystemParametersInfo(uint action, uint number, IntPtr value, uint change);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern void mouse_event(uint flags, uint x, uint y, uint data, UIntPtr extra);
  [DllImport("user32.dll")] static extern void keybd_event(byte key, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindowExW(IntPtr parent, IntPtr after, string kind, string title);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr window, int attribute, out int value, int size);

  static object Create(string clsid) { return Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid(clsid), true)); }

  public static uint Start(string app) {
    uint processId;
    ((IApplicationActivationManager)Create("45BA127D-10A8-46EA-8AB7-56EA9078943C")).ActivateApplication(app, null, 0, out processId);
    return processId;
  }

  public static void CallToastClass(string clsid, string launch) {
    ((INotificationActivationCallback)Create(clsid)).Activate("", launch, IntPtr.Zero, 0);
  }

  public static string PackageOf(int processId) {
    using (var process = Process.GetProcessById(processId)) {
      uint length = 256;
      var name = new StringBuilder((int)length);
      int error = GetPackageFullName(process.Handle, ref length, name);
      return error == 0 ? name.ToString() : "none (" + error + ")";
    }
  }

  public static void SeePixels() { SetProcessDPIAware(); }

  // SPI_SETMESSAGEDURATION, "Dismiss notifications after this amount of time" in Settings > Accessibility.
  public static bool KeepBanners(int seconds) { return SystemParametersInfo(0x2017, 0, new IntPtr(seconds), 3); }

  public static void Click(int x, int y) {
    SetCursorPos(x, y);
    System.Threading.Thread.Sleep(150);
    mouse_event(0x0002, 0, 0, 0, UIntPtr.Zero);
    mouse_event(0x0004, 0, 0, 0, UIntPtr.Zero);
  }

  // EnumWindows, and UI Automation's root with it, leave out the windows of Windows itself: a banner, the notification
  // center, the questions of a first start. A window that is there but not drawn is "cloaked" (DWMWA_CLOAKED).
  public static IntPtr[] Shown() {
    var shown = new List<IntPtr>();
    for (var window = FindWindowExW(IntPtr.Zero, IntPtr.Zero, null, null); window != IntPtr.Zero; window = FindWindowExW(IntPtr.Zero, window, null, null)) {
      int cloaked;
      if (IsWindowVisible(window) && (DwmGetWindowAttribute(window, 14, out cloaked, 4) != 0 || cloaked == 0)) shown.Add(window);
    }
    return shown.ToArray();
  }

  public static void PressEnter() {
    keybd_event(0x0D, 0, 0, UIntPtr.Zero);
    keybd_event(0x0D, 0, 2, UIntPtr.Zero);
  }

  public static void PressWindowsAndN() {
    keybd_event(0x5B, 0, 0, UIntPtr.Zero);
    keybd_event(0x4E, 0, 0, UIntPtr.Zero);
    keybd_event(0x4E, 0, 2, UIntPtr.Zero);
    keybd_event(0x5B, 0, 2, UIntPtr.Zero);
  }
}
'@

Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Windows.Forms, System.Drawing
$within = [Windows.Automation.TreeScope]::Subtree

# Every window on the screen. One that goes away while it is read is left out.
function Get-Shown {
  foreach ($window in [Person]::Shown()) { try { [Windows.Automation.AutomationElement]::FromHandle($window) } catch { } }
}

function Get-Windows {
  return (Get-Shown | ForEach-Object {
    $window = $_
    try {
      $owner = (Get-Process -Id $window.Current.ProcessId -ErrorAction SilentlyContinue).ProcessName
      $line = "$($window.Current.Name) [$($window.Current.ClassName), $owner]"
      # The app's own window says a whole page; one of Windows says why it is there.
      if ($window.Current.ClassName -match 'CoreWindow|ControlCenter|#32770|Shell_|ApplicationFrame|Xaml') {
        $said = $window.FindAll($within, [Windows.Automation.Condition]::TrueCondition) | ForEach-Object { $_.Current.Name }
        $line += ': ' + (($said | Where-Object { $_ } | Select-Object -Unique -First 60) -join ' | ')
      }
      $line
    } catch { }
  }) -join "`n     "
}

function New-Match($property, $value) { return New-Object Windows.Automation.PropertyCondition($property, $value) }

function Find-Shown($condition) {
  foreach ($window in Get-Shown) {
    try { $found = $window.FindFirst($within, $condition) } catch { $found = $null }
    if ($found) { return $found }
  }
}

function Find-OnScreen([string]$text, [int]$seconds) {
  $named = New-Match ([Windows.Automation.AutomationElement]::NameProperty) $text
  $until = (Get-Date).AddSeconds($seconds)
  do {
    $found = Find-Shown $named
    if ($found) { return $found }
    Start-Sleep -Milliseconds 200
  } while ((Get-Date) -lt $until)
  throw "nothing on the screen says '$text' after $seconds s. The windows:`n     $(Get-Windows)"
}

function Save-Picture([string]$file) {
  $screen = [Windows.Forms.SystemInformation]::VirtualScreen
  $picture = New-Object Drawing.Bitmap $screen.Width, $screen.Height
  [Drawing.Graphics]::FromImage($picture).CopyFromScreen($screen.Location, [Drawing.Point]::Empty, $screen.Size)
  $picture.Save($file)
}

function Open-NotificationCenter([string]$how) {
  switch ($how) {
    'link' { Start-Process 'ms-actioncenter:' }
    'clock' {
      $clock = Get-Shown | Where-Object { $_.Current.ClassName -eq 'Shell_TrayWnd' } | ForEach-Object {
        $_.FindAll($within, [Windows.Automation.Condition]::TrueCondition)
      } | Where-Object { $_.Current.Name -match 'Notification|Clock|disturb' } | Sort-Object { $_.Current.BoundingRectangle.X } | Select-Object -Last 1
      if ($clock) { Click-Middle $clock | Out-Null }
    }
    'keys' { [Person]::PressWindowsAndN() }
  }
}

# On a small screen the open calendar leaves the notifications above it one line, and Windows remembers that it is open.
function Close-Calendar {
  $open = Find-Shown (New-Match ([Windows.Automation.AutomationElement]::NameProperty) 'Collapse Calendar')
  if (-not $open) { return }
  Click-Middle $open | Out-Null
  Start-Sleep -Milliseconds 600
}

# The center shows one notification of an app and "+2 notifications" for the others. Of two that came at once, which one
# that is differs from run to run.
function Open-Groups {
  Close-Calendar
  foreach ($window in Get-Shown | Where-Object { $_.Current.ClassName -match 'CoreWindow|ControlCenter' }) {
    $window.FindAll($within, [Windows.Automation.Condition]::TrueCondition) |
      Where-Object { $_.Current.Name -match '^\+\d+ notification' } | Select-Object -First 1 | ForEach-Object {
        Click-Middle $_ | Out-Null
        return $true
      }
  }
}

# Do Not Disturb, which is on at a hosted runner, shows no banner: the notification is in the notification center then.
function Find-Notification([string]$text) {
  try { return Find-OnScreen $text 5 } catch { }
  foreach ($how in 'link', 'clock', 'keys') {
    try { Open-NotificationCenter $how } catch { }
    try { return Find-OnScreen $text 6 } catch { $last = $_ }
    try { if (Open-Groups) { return Find-OnScreen $text 6 } } catch { $last = $_ }
    Save-Picture (Join-Path $Folder "$next-center-by-$how.png")
  }
  throw $last
}

# Finds it as a person would who then clicks in it: in view, and asked for again once it stands still.
function Show-Notification([string]$title) {
  Find-Notification $title | Out-Null
  Close-Calendar
  Start-Sleep -Milliseconds 600
}

# Everything in the notification around `$said`, its title: each one in the center has a button that clears it alone.
function Get-Parts($window, $said) {
  $clears = New-Match ([Windows.Automation.AutomationElement]::NameProperty) 'Clear this notification'
  $around = $said
  do {
    $around = [Windows.Automation.TreeWalker]::ControlViewWalker.GetParent($around)
    if (-not $around -or [Windows.Automation.Automation]::Compare($around, $window)) { $around = $window; break }
  } until ($around.FindFirst($within, $clears))
  return $around.FindAll($within, [Windows.Automation.Condition]::TrueCondition)
}

# A field or a button of the notification `title`. The center folds it: an arrow beside its time opens it.
function Find-Part([string]$title, $kind, [string]$name) {
  $says = New-Match ([Windows.Automation.AutomationElement]::NameProperty) $title
  $seen = 'nothing'
  $until = (Get-Date).AddSeconds(8)
  do {
    foreach ($window in Get-Shown) {
      try {
        $said = $window.FindFirst($within, $says)
        if (-not $said) { continue }
        $parts = Get-Parts $window $said
        $found = $parts | Where-Object { $_.Current.ControlType.Id -eq $kind.Id -and (-not $name -or $_.Current.Name -eq $name) } | Select-Object -First 1
        if ($found) { return $found }
        $seen = ($parts | Select-Object -First 40 | ForEach-Object { "$($_.Current.ControlType.ProgrammaticName) '$($_.Current.Name)'" }) -join ', '
        # In full: "Expand Calendar" is a button of the same window.
        $arrow = $parts | Where-Object { $_.Current.Name -like '*Expand this notification*' } | Select-Object -First 1
        if ($arrow) { Click-Middle $arrow | Out-Null }
      } catch { $seen = "$_" }
    }
    Start-Sleep -Milliseconds 600
  } while ((Get-Date) -lt $until)
  throw "the notification '$title' has no $($kind.ProgrammaticName) '$name'. In it: $seen. The windows:`n     $(Get-Windows)"
}

# A PC that nobody used yet asks for its owner's privacy settings, over the whole screen and before there is a taskbar.
function Close-FirstQuestions {
  $kind = [Windows.Automation.AutomationElement]::ClassNameProperty
  $isButton = New-Match ([Windows.Automation.AutomationElement]::ControlTypeProperty) ([Windows.Automation.ControlType]::Button)
  $done = @()
  $until = (Get-Date).AddSeconds(120)
  do {
    $asks = Find-Shown (New-Match $kind 'Shell_OOBEProxy')
    if (-not $asks) {
      if (Find-Shown (New-Match $kind 'Shell_TrayWnd')) { return "a taskbar; before it: $($done -join ', ')" }
      Start-Sleep -Milliseconds 500
      continue
    }
    $button = $null
    foreach ($name in 'Accept', 'Next') {
      $isNamed = New-Match ([Windows.Automation.AutomationElement]::NameProperty) $name
      if (-not $button) { $button = Find-Shown (New-Object Windows.Automation.AndCondition($isButton, $isNamed)) }
    }
    if ($button) {
      $done += $button.Current.Name
      Click-Middle $button | Out-Null
    } elseif ($done.Count % 2) {
      $done += 'Enter'
      [Person]::PressEnter()
    } else {
      # Where that button is, for a page that tells nobody of its buttons.
      $done += 'a click'
      $screen = [Windows.Forms.SystemInformation]::PrimaryMonitorSize
      [Person]::Click([int]($screen.Width * 0.847), [int]($screen.Height * 0.855))
    }
    Start-Sleep -Milliseconds 2000
    if ($done.Count -le 6) { Save-Picture (Join-Path $Folder "$next-question-$($done.Count).png") }
  } while ((Get-Date) -lt $until)
  throw "no taskbar after 120 s; done: $($done -join ', '). The windows:`n     $(Get-Windows)"
}

# What is out of view has an empty box, without a middle, and what slides in has another box a moment later.
function Click-Middle($element) {
  $box = $null
  $until = (Get-Date).AddSeconds(3)
  do {
    $before = $box
    $box = $element.Current.BoundingRectangle
    if (-not $box.IsEmpty -and $box -eq $before) { break }
    Start-Sleep -Milliseconds 150
  } while ((Get-Date) -lt $until)
  if ($box.IsEmpty) { throw "'$($element.Current.Name)' is out of view" }
  $x = [int]($box.X + $box.Width / 2)
  $y = [int]($box.Y + $box.Height / 2)
  [Person]::Click($x, $y)
  return "clicked at $x, $y"
}

function Invoke-Act {
  switch ($asked.act) {
    'run' { return (& $asked.one | Out-String -Width 4000).Trim() }
    'session' {
      $label = (whoami /groups | Select-String 'Mandatory Label' | Out-String).Trim() -replace '\s+', ' '
      $shell = (Get-Process explorer -ErrorAction SilentlyContinue | Measure-Object).Count
      return "session $((Get-Process -Id $PID).SessionId), $label, $shell explorer, banners for 60 s: $([Person]::KeepBanners(60))"
    }
    'start' { return [Person]::Start($asked.one) }
    'open' { Start-Process $asked.one; return 'opened' }
    'windows' { return Get-Windows }
    'closeFirstQuestions' { return Close-FirstQuestions }
    'package' { return [Person]::PackageOf([int]$asked.one) }
    'callToastClass' { [Person]::CallToastClass($asked.one, $asked.two); return 'called' }
    'click' {
      Show-Notification $asked.one
      return Click-Middle (Find-OnScreen $asked.one 2)
    }
    'press' {
      # "Reply=On my way": this text into its field first.
      $button, $text = $asked.two -split '=', 2
      Show-Notification $asked.one
      if ($text) {
        Click-Middle (Find-Part $asked.one ([Windows.Automation.ControlType]::Edit)) | Out-Null
        [Windows.Forms.SendKeys]::SendWait($text)
        Start-Sleep -Milliseconds 300
        Save-Picture (Join-Path $Folder "$next-typed.png")
      }
      return Click-Middle (Find-Part $asked.one ([Windows.Automation.ControlType]::Button) $button)
    }
    'picture' { Save-Picture $asked.one; return $asked.one }
  }
  throw "no act $($asked.act)"
}

[Person]::SeePixels()
$next = 1
$latest = (Get-Date).AddHours(2)
while ((Get-Date) -lt $latest) {
  $request = Join-Path $Folder "$next.json"
  if (-not (Test-Path -LiteralPath $request)) { Start-Sleep -Milliseconds 50; continue }
  $asked = Get-Content -Raw -Encoding UTF8 -LiteralPath $request | ConvertFrom-Json
  if ($asked.act -eq 'leave') { break }
  try { $answer = @{ result = "$(Invoke-Act)" } }
  catch { $answer = @{ error = "$($_.Exception.Message) $($_.InvocationInfo.PositionMessage)" } }
  # Renamed when it is whole: the asker reads the file as soon as it is there.
  $file = Join-Path $Folder "$next.answer.json"
  [IO.File]::WriteAllText("$file.part", ($answer | ConvertTo-Json -Compress))
  Move-Item -LiteralPath "$file.part" -Destination $file
  $next++
}
