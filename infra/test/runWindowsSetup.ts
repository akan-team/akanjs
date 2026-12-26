import { existsSync } from "node:fs";
import path from "node:path";
import { build } from "../../pkgs/@akanjs/native/packages/cli/src/api";
import { TERMINAL_LOG } from "../../pkgs/@akanjs/native/packages/cli/src/lib/log";
import { loadConfig } from "../../pkgs/@akanjs/native/packages/cli/src/lib/project";
import { toastActivator } from "../../pkgs/@akanjs/native/packages/desktop/src/msix";
import { until } from "../../pkgs/@akanjs/native/scripts/vm/harness";
import { WindowsAppRun } from "./desktop/windowsAppRun";

/**
 * Installs the native sample app with its setup program, as most people get an app, and uses its notifications as a
 * person does, while it runs and after it quit. The uninstaller takes back what Windows keeps for them.
 *
 *   bun infra/test/runWindowsSetup.ts     a hosted Windows runner with NSIS
 */
class WindowsSetupRun extends WindowsAppRun {
  static readonly #classKey = `HKCU:\\Software\\Classes\\CLSID\\{${toastActivator(WindowsAppRun.app.id)}}`;
  static readonly #appKey = `HKCU:\\Software\\Classes\\AppUserModelId\\${WindowsAppRun.app.id}`;

  #folder = "";

  constructor() {
    super("windows-setup");
  }

  protected override get program(): string {
    return this.#folder && path.join(this.#folder, WindowsAppRun.app.exe);
  }

  protected override async build(): Promise<string> {
    const { config, configPath } = await loadConfig(WindowsAppRun.sample);
    //? Only a debug build opens the DevTools port the steps ask its page over.
    const { artifacts, warnings } = await build({
      appDir: WindowsAppRun.sample,
      config,
      configPath,
      platform: "windows",
      profile: "debug",
      mode: "development",
      log: TERMINAL_LOG,
      windows: { installer: true },
    });
    console.info({ artifacts, warnings });
    const setup = artifacts.find(({ kind }) => kind === "installer")?.path;
    if (!setup) throw new Error("the build made no setup program");
    return setup;
  }

  protected override async install(file: string): Promise<void> {
    await this.desk.setEnv({ AKAN_NATIVE_WEBVIEW2_DEBUG_PORT: String(WindowsAppRun.port) });
    await this.desk.asPerson(`$setup = Start-Process -FilePath '${file}' -ArgumentList '/S' -Wait -PassThru
if ($setup.ExitCode -ne 0) { throw "the setup program exited with $($setup.ExitCode)" }`);
    const uninstall = "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall";
    this.#folder = await this.desk.powershell(
      `(Get-ItemProperty -LiteralPath '${uninstall}\\${WindowsAppRun.app.id}').InstallLocation`,
    );
    WindowsAppRun.expect("the program", existsSync(this.program), true);
  }

  protected override async launch(): Promise<void> {
    await this.desk.person("open", this.program);
    await until("the app's process", async () => (await this.processes()).length === 1);
  }

  protected override async use(): Promise<void> {
    await this.step("what a click finds in the registry", () => this.#registered());
    await this.notifications();
    await this.step("a reminder too long for Windows, and one after it", () => this.#tooLong());
    await this.step("how much Windows takes", () => this.#limit());
    await this.step("uninstall", () => this.#uninstall());
  }

  async #value(key: string, name: string): Promise<string> {
    return await this.desk.powershell(
      `$key = Get-Item -LiteralPath '${key}' -ErrorAction SilentlyContinue; if ($key) { $key.GetValue('${name}') }`,
    );
  }

  async #registered(): Promise<void> {
    await this.running();
    const { id } = WindowsAppRun.app;
    WindowsAppRun.expect(
      "the class",
      await this.#value(WindowsSetupRun.#appKey, "CustomActivator"),
      `{${toastActivator(id)}}`,
    );
    WindowsAppRun.expect(
      "the program of the class",
      await this.#value(`${WindowsSetupRun.#classKey}\\LocalServer32`, ""),
      `"${this.program}" -ToastActivated`,
    );
  }

  /** How many reminders Windows holds for the app. It knows none of an app that is gone. */
  async #held(): Promise<number> {
    return Number(
      await this.desk
        .powershell(`$manager = [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]
try { @($manager::CreateToastNotifier('${WindowsAppRun.app.id}').GetScheduledToastNotifications()).Count } catch { Write-Host $_; 0 }`),
    );
  }

  async #tooLong(): Promise<void> {
    const at = Date.now() + 3_600_000;
    await this.schedule([
      { id: 18, title: "Too long\uffff", body: "긴 글 ".repeat(4_000), at, every: "day" },
      { id: 19, title: "After it", at: at + 60_000 },
    ]);
    const held = await this.#held();
    await this.page.ask("local-notifications", "cancel", { ids: [18, 19] });
    WindowsAppRun.expect("what Windows holds of both", held, 33);
    WindowsAppRun.expect("what it holds once they are cancelled", await this.#held(), 0);
  }

  async #limit(): Promise<void> {
    const at = Date.now() + 3_600_000;
    const buttons = [{ id: "mute", title: "Mute" }, { id: "reply", title: "답장", input: true }];
    await this.schedule([{ id: 22, title: `It's "T" <b> & c`, body: "긴 글\n둘째 줄", data: { chatId: "1" }, buttons, at }] as never);
    const said = await this.desk.powershell(
      `$manager = [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]
$scheduled = [Windows.UI.Notifications.ScheduledToastNotification, Windows.UI.Notifications, ContentType = WindowsRuntime]
$plain = [Windows.UI.Notifications.ToastNotification, Windows.UI.Notifications, ContentType = WindowsRuntime]
$xml = [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom, ContentType = WindowsRuntime]
$app = '${WindowsAppRun.app.id}'
$notifier = $manager::CreateToastNotifier($app)
$enc = [Text.Encoding]::UTF8
function Ascii($text) { -join ($text.ToCharArray() | ForEach-Object { if ([int]$_ -gt 126 -or [int]$_ -lt 32) { '{U+' + ([int]$_).ToString('X4') + '}' } else { $_ } }) }
function Code($record) { $e = $record.Exception; while ($e.InnerException) { $e = $e.InnerException }; '{0:X8}' -f $e.HResult }
function Ask($text) {
  $doc = $xml::new()
  $doc.LoadXml($text)
  $again = $doc.GetXml()
  $toast = $scheduled::new($doc, [DateTimeOffset]::Now.AddHours(1))
  $code = 'yes'
  try { $notifier.AddToSchedule($toast); $notifier.RemoveFromSchedule($toast) } catch { $code = Code $_ }
  @{ code = $code; units = $again.Length; bytes = $enc.GetByteCount($again); sent = $enc.GetByteCount($text) }
}
function Most($make, $stop) {
  $low = 0; $high = 6000
  while ($high - $low -gt 1) {
    $mid = [int][Math]::Floor(($low + $high) / 2)
    if ((Ask (& $make $mid)).code -match $stop) { $high = $mid } else { $low = $mid }
  }
  $low
}
function Line($make, $n) { $r = Ask (& $make $n); "$n $($r.code) units $($r.units) bytes $($r.bytes) sent $($r.sent)" }
$held = $notifier.GetScheduledToastNotifications()
foreach ($toast in $held) { $text = $toast.Content.GetXml(); "ours: units $($text.Length) bytes $($enc.GetByteCount($text)) $(Ascii $text)" }
$doc = $xml::new()
$doc.LoadXml("<toast launch='{\`"a\`":\`"it&apos;s &lt;b&gt; &amp; c&#10;d&#9;e\`"}'><visual><binding template='ToastGeneric'><text>it&apos;s \`"q\`" &lt;b&gt; &amp; c</text><text></text></binding></visual><actions><input id='r' type='text' placeHolderContent='x'/></actions></toast>")
"again: $(Ascii $doc.GetXml())"
$text = { param($n) "<toast><visual><binding template='ToastGeneric'><text>" + ($letter * $n) + "</text></binding></visual></toast>" }
$launch = { param($n) "<toast launch='" + ($letter * $n) + "'><visual><binding template='ToastGeneric'><text>T</text></binding></visual></toast>" }
$both = { param($n) "<toast launch='" + ($letter * $n) + "'><visual><binding template='ToastGeneric'><text>" + ($letter * $n) + "</text></binding></visual></toast>" }
$letters = [ordered]@{ a = 'a'; eacute = [string][char]0xE9; hangul = [string][char]0xAE00; emoji = [char]::ConvertFromUtf32(0x1F600); quote = [string][char]34; amp = '&amp;'; apos = '&apos;'; lt = '&lt;'; gt = '&gt;'; lf = '&#10;'; tab = '&#9;'; nbsp = [string][char]0xA0; line = [string][char]0x2028; mixed = 'a' + [char]0xAE00 }
foreach ($name in $letters.Keys) {
  $letter = $letters[$name]
  foreach ($shape in 'text', 'launch', 'both') {
    $make = Get-Variable $shape -ValueOnly
    try {
      $most = Most $make '^(?!yes)'
      $large = Most $make '803E0115'
      "$name in $shape; $(Line $make $most); $(Line $make ($most + 1)); too large after $(Line $make $large)"
    } catch { "$name in $shape; $(Code $_) $(Ascii $_.Exception.Message)" }
  }
}
$letter = $letters['hangul']
$most = Most $text '^(?!yes)'
foreach ($n in $most, ($most + 1), 3000, 4900, 5200) {
  $doc = $xml::new()
  $doc.LoadXml((& $text $n))
  $toast = $plain::new($doc)
  $toast.SuppressPopup = $true
  $toast.Tag = "m$n"
  $code = 'yes'
  try { $notifier.Show($toast) } catch { $code = Code $_ }
  Start-Sleep -Milliseconds 700
  "shown at once, hangul $n $code, in the center: $(@($manager::History.GetHistory($app) | Where-Object { $_.Tag -eq "m$n" }).Count)"
}
$manager::History.Clear($app)`,
      600_000,
    );
    await this.page.ask("local-notifications", "cancel", { ids: [22] });
    for (const line of said.split("\n")) console.info(`   ${line.trim()}`);
  }

  async #uninstall(): Promise<void> {
    const at = Date.now() + 3_600_000;
    await this.schedule([
      { id: 20, title: "Never shown", at },
      { id: 21, title: "Never shown, daily", at, every: "day" },
    ]);
    const held = await this.#held();
    console.info(`   ${held} deliveries held by Windows`);
    WindowsAppRun.expect("whether Windows holds the series too", held > 2, true);
    const uninstaller = `${this.#folder}.uninstall.exe`;
    await this.desk.asPerson(`Start-Process -FilePath '${uninstaller}' -ArgumentList '/S' -Wait`);
    await until("the uninstaller to be done", () => !existsSync(uninstaller), 120_000);
    WindowsAppRun.expect("the app's folder", existsSync(this.#folder), false);
    WindowsAppRun.expect("what Windows holds after it", await this.#held(), 0);
    const keys = [WindowsSetupRun.#classKey, WindowsSetupRun.#appKey].map((key) => `'${key}'`).join(", ");
    WindowsAppRun.expect(
      "the keys that stay",
      await this.desk.powershell(`${keys} | Where-Object { Test-Path -LiteralPath $_ }`),
      "",
    );
  }
}

//? Not `process.exitCode`: a step past its limit still waits for what never came.
process.exit(await new WindowsSetupRun().run());
