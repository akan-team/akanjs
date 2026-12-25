# What a person does at the screen of a Windows PC, for runWindowsPackage.ts: one act per start, asked for as base64
# JSON { act, one, two, answer }, answered as JSON { result, error } in the file `answer`.
param([Parameter(Mandatory)][string]$Request)

$ErrorActionPreference = 'Stop'
$asked = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($Request)) | ConvertFrom-Json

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

function Find-OnScreen([string]$text, [int]$seconds) {
  Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
  $root = [Windows.Automation.AutomationElement]::RootElement
  $named = New-Object Windows.Automation.PropertyCondition([Windows.Automation.AutomationElement]::NameProperty, $text)
  $until = (Get-Date).AddSeconds($seconds)
  do {
    $found = $root.FindFirst([Windows.Automation.TreeScope]::Descendants, $named)
    if ($found) { return $found }
    Start-Sleep -Milliseconds 200
  } while ((Get-Date) -lt $until)
  $windows = $root.FindAll([Windows.Automation.TreeScope]::Children, [Windows.Automation.Condition]::TrueCondition)
  $names = ($windows | ForEach-Object { "$($_.Current.Name) [$($_.Current.ClassName)]" }) -join '; '
  $everything = [Windows.Automation.Condition]::TrueCondition
  $shell = ($windows | Where-Object { $_.Current.ClassName -match 'CoreWindow|ControlCenter' } | ForEach-Object {
    $_.FindAll([Windows.Automation.TreeScope]::Descendants, $everything) | ForEach-Object { $_.Current.Name }
  } | Where-Object { $_ } | Select-Object -First 60) -join ' | '
  throw "nothing on the screen says '$text' after $seconds s. The windows: $names. In Windows' own: $shell"
}

# Do Not Disturb, which is on at a hosted runner, shows no banner: the notification is in the notification center then.
function Find-Notification([string]$text) {
  try { return Find-OnScreen $text 5 } catch { }
  Start-Process 'ms-actioncenter:'
  try { return Find-OnScreen $text 10 } catch { }
  [Person]::PressWindowsAndN()
  return Find-OnScreen $text 10
}

function Invoke-Act {
  switch ($asked.act) {
    'session' {
      $label = (whoami /groups | Select-String 'Mandatory Label' | Out-String).Trim() -replace '\s+', ' '
      $shell = (Get-Process explorer -ErrorAction SilentlyContinue | Measure-Object).Count
      return "session $((Get-Process -Id $PID).SessionId), $label, $shell explorer, banners for 60 s: $([Person]::KeepBanners(60))"
    }
    'start' { return [Person]::Start($asked.one) }
    'open' { Start-Process $asked.one; return 'opened' }
    'package' { return [Person]::PackageOf([int]$asked.one) }
    'callToastClass' { [Person]::CallToastClass($asked.one, $asked.two); return 'called' }
    'click' {
      [Person]::SeePixels()
      Find-Notification $asked.one | Out-Null
      # A banner and the center slide in: it is asked again where it is once it stands still.
      Start-Sleep -Milliseconds 600
      $box = (Find-OnScreen $asked.one 2).Current.BoundingRectangle
      $x = [int]($box.X + $box.Width / 2)
      $y = [int]($box.Y + $box.Height / 2)
      [Person]::Click($x, $y)
      return "clicked at $x, $y"
    }
    'picture' {
      [Person]::SeePixels()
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

try { $answer = @{ result = "$(Invoke-Act)" } } catch { $answer = @{ error = "$($_.Exception.Message)" } }
# Renamed when it is whole: the asker reads the file as soon as it is there.
[IO.File]::WriteAllText("$($asked.answer).part", ($answer | ConvertTo-Json -Compress))
Move-Item -Force "$($asked.answer).part" $asked.answer
