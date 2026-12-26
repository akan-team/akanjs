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

  /** Whether Windows holds 1 or 33 of them tells if it refuses a text of 20 KB. */
  async #tooLong(): Promise<void> {
    const at = Date.now() + 3_600_000;
    await this.schedule([
      { id: 18, title: "Too long", body: "long ".repeat(4_000), at, every: "day" },
      { id: 19, title: "After it", at: at + 60_000 },
    ]);
    const held = await this.#held();
    console.info(`   ${held} deliveries held by Windows`);
    await this.page.ask("local-notifications", "cancel", { ids: [18, 19] });
    WindowsAppRun.expect("whether Windows holds the one after it", held % 32 === 1, true);
    WindowsAppRun.expect("what it holds once they are cancelled", await this.#held(), 0);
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
