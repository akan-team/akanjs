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

  /** The limit the app cuts texts at (notify_toast.rs MOST) is Microsoft's word: this says where Windows itself stops. */
  async #limit(): Promise<void> {
    const taken = await this.desk
      .powershell(`$manager = [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]
$scheduled = [Windows.UI.Notifications.ScheduledToastNotification, Windows.UI.Notifications, ContentType = WindowsRuntime]
$xml = [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom, ContentType = WindowsRuntime]
$notifier = $manager::CreateToastNotifier('${WindowsAppRun.app.id}')
$said = foreach ($letter in 0x61, 0xAE00) {
  foreach ($size in 1500, 4900, 5000, 5200, 10500, 20000) {
    $doc = $xml::new()
    $doc.LoadXml("<toast><visual><binding template='ToastGeneric'><text>" + ([string][char]$letter * ($size - 88)) + "</text></binding></visual></toast>")
    $toast = $scheduled::new($doc, [DateTimeOffset]::Now.AddHours(1))
    try { $notifier.AddToSchedule($toast); $notifier.RemoveFromSchedule($toast); "$size of U+$($letter.ToString('X4')) yes" }
    catch { "$size of U+$($letter.ToString('X4')) no ($($_.Exception.Message.Trim()))" }
  }
}
$said -join '; '`);
    console.info(`   characters Windows takes: ${taken}`);
    WindowsAppRun.expect("whether it takes 4,900", taken.startsWith("1500 of U+0061 yes; 4900 of U+0061 yes"), true);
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
