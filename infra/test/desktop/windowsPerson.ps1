# What a person does at the screen of a Windows PC, for runWindowsPackage.ts (windowsHand.ts). It is asked with the files
# 1.json, 2.json and so on of $Folder, each JSON { act, one, two }, and answers with JSON { result, error } in
# 1.answer.json and so on, until it is asked to leave.
param([Parameter(Mandatory)][string]$Folder)

$ErrorActionPreference = 'Stop'

Add-Type -TypeDefinition @'
using System;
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

  public static void PressWindowsAndN() {
    keybd_event(0x5B, 0, 0, UIntPtr.Zero);
    keybd_event(0x4E, 0, 0, UIntPtr.Zero);
    keybd_event(0x4E, 0, 2, UIntPtr.Zero);
    keybd_event(0x5B, 0, 2, UIntPtr.Zero);
  }
}
'@

function Get-Windows {
  Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
  $everything = [Windows.Automation.Condition]::TrueCondition
  $windows = [Windows.Automation.AutomationElement]::RootElement.FindAll([Windows.Automation.TreeScope]::Children, $everything)
  return ($windows | ForEach-Object {
    $owner = (Get-Process -Id $_.Current.ProcessId -ErrorAction SilentlyContinue).ProcessName
    $line = "$($_.Current.Name) [$($_.Current.ClassName), $owner]"
    # The app's own window says a whole page; a question of Windows, or of a program, says why it is there.
    if ($_.Current.ClassName -match 'CoreWindow|ControlCenter|#32770|Shell_Dialog|ApplicationFrame') {
      $window = $_
      $said = try { $window.FindAll([Windows.Automation.TreeScope]::Descendants, $everything) | ForEach-Object { $_.Current.Name } } catch { "$_" }
      $line += ': ' + (($said | Where-Object { $_ } | Select-Object -First 60) -join ' | ')
    }
    $line
  }) -join "`n     "
}

function Find-OnScreen([string]$text, [int]$seconds) {
  Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
  $root = [Windows.Automation.AutomationElement]::RootElement
  $named = New-Object Windows.Automation.PropertyCondition([Windows.Automation.AutomationElement]::NameProperty, $text)
  $until = (Get-Date).AddSeconds($seconds)
  do {
    # A window that goes away while it is read is an error of the whole search.
    try { $found = $root.FindFirst([Windows.Automation.TreeScope]::Descendants, $named) } catch { $found = $null }
    if ($found) { return $found }
    Start-Sleep -Milliseconds 200
  } while ((Get-Date) -lt $until)
  throw "nothing on the screen says '$text' after $seconds s. The windows:`n     $(Get-Windows)"
}

# Do Not Disturb, which is on at a hosted runner, shows no banner: the notification is in the notification center then.
function Find-Notification([string]$text) {
  try { return Find-OnScreen $text 5 } catch { }
  Start-Process 'ms-actioncenter:'
  try { return Find-OnScreen $text 10 } catch { }
  [Person]::PressWindowsAndN()
  return Find-OnScreen $text 10
}

# A PC that nobody used yet asks for its owner's privacy settings, over the whole screen and before there is a taskbar.
function Close-FirstQuestions {
  Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
  $root = [Windows.Automation.AutomationElement]::RootElement
  $isButton = New-Object Windows.Automation.PropertyCondition([Windows.Automation.AutomationElement]::ControlTypeProperty, [Windows.Automation.ControlType]::Button)
  $isTaskbar = New-Object Windows.Automation.PropertyCondition([Windows.Automation.AutomationElement]::ClassNameProperty, 'Shell_TrayWnd')
  $pressed = @()
  $until = (Get-Date).AddSeconds(120)
  do {
    $button = $null
    foreach ($name in 'Accept', 'Next') {
      $isNamed = New-Object Windows.Automation.PropertyCondition([Windows.Automation.AutomationElement]::NameProperty, $name)
      $isIt = New-Object Windows.Automation.AndCondition($isButton, $isNamed)
      if (-not $button) { try { $button = $root.FindFirst([Windows.Automation.TreeScope]::Descendants, $isIt) } catch { } }
    }
    if ($button) {
      $pressed += $button.Current.Name
      try { $button.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke() } catch { Click-Middle $button | Out-Null }
      Start-Sleep -Milliseconds 1500
      continue
    }
    $taskbar = $root.FindFirst([Windows.Automation.TreeScope]::Children, $isTaskbar)
    if ($taskbar -and -not $taskbar.Current.IsOffscreen) { return "a taskbar; pressed before it: $($pressed -join ', ')" }
    Start-Sleep -Milliseconds 500
  } while ((Get-Date) -lt $until)
  throw "no taskbar after 120 s; pressed: $($pressed -join ', '). The windows:`n     $(Get-Windows)"
}

function Click-Middle($element) {
  $box = $element.Current.BoundingRectangle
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
      Find-Notification $asked.one | Out-Null
      # A banner and the center slide in: it is asked again where it is once it stands still.
      Start-Sleep -Milliseconds 600
      return Click-Middle (Find-OnScreen $asked.one 2)
    }
    'picture' {
      Add-Type -AssemblyName System.Windows.Forms, System.Drawing
      $screen = [Windows.Forms.SystemInformation]::VirtualScreen
      $picture = New-Object Drawing.Bitmap $screen.Width, $screen.Height
      [Drawing.Graphics]::FromImage($picture).CopyFromScreen($screen.Location, [Drawing.Point]::Empty, $screen.Size)
      $picture.Save($asked.one)
      return $asked.one
    }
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
