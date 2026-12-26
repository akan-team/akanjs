import { existsSync } from "node:fs";
import { copyFile, readdir } from "node:fs/promises";
import path from "node:path";
import { build } from "../../pkgs/@akanjs/native/packages/cli/src/api";
import { TERMINAL_LOG } from "../../pkgs/@akanjs/native/packages/cli/src/lib/log";
import { loadConfig } from "../../pkgs/@akanjs/native/packages/cli/src/lib/project";
import { findSdkTool, findSigntool } from "../../pkgs/@akanjs/native/packages/cli/src/lib/windowssigning";
import { STARTUP_TASK } from "../../pkgs/@akanjs/native/packages/desktop/src/msix";
import { until } from "../../pkgs/@akanjs/native/scripts/vm/harness";
import { SelftestReport } from "./desktop/selftestReport";
import { WindowsAppRun } from "./desktop/windowsAppRun";

/**
 * Builds the native sample app as an `.msix`, signs it with a certificate made here, installs it as Windows does with a
 * package from outside the Store, and uses it as a person does: links, start at login, notifications, a relaunch, and its
 * removal.
 *
 *   bun infra/test/runWindowsPackage.ts     a hosted Windows runner: it trusts the certificate and changes user settings
 *
 * What it writes down has the package too.
 */
class WindowsPackageRun extends WindowsAppRun {
  static readonly #names = { identity: "AkanNative.Sample", publisher: "CN=akan-native test" };
  static readonly #selftestEnv = {
    AKAN_NATIVE_PUBLIC_SELFTEST: "1",
    AKAN_NATIVE_TEST_PANELS: "auto",
    AKAN_NATIVE_TEST_NO_THROTTLING: "1",
  };

  #package = { family: "", full: "", folder: "" };

  constructor() {
    super("windows-package");
  }

  protected override get program(): string {
    return this.#package.folder && path.join(this.#package.folder, WindowsAppRun.app.exe);
  }

  protected override async launch(): Promise<void> {
    await this.#activate();
  }

  /** Starts the app as the Start menu does and answers its process. */
  async #activate(): Promise<number> {
    return Number(await this.desk.person("start", `${this.#package.family}!App`));
  }

  protected override async use(): Promise<void> {
    await this.step("the app's own self-test", () => this.#selftest(), 8);
    await this.step("start with the package's identity", () => this.#start());
    await this.step("a link opens the running app", () => this.#linkToRunning());
    await this.step("a link starts the closed app", () => this.#linkStarts());
    await this.step("start at login", () => this.#autostart());
    await this.notifications();
    await this.step("a relaunch", () => this.#relaunch());
    await this.step("what the app writes", () => this.#written("before the removal"));
    await this.step("remove", () => this.#remove());
  }

  protected override async build(): Promise<string> {
    const { publisher } = WindowsPackageRun.#names;
    const tools = { signtool: findSigntool(), makepri: findSdkTool("makepri"), makeappx: findSdkTool("makeappx") };
    console.info(tools);
    if (!tools.signtool) throw new Error("no signtool");
    //? The key stays in the runner's own store; only this runner trusts the certificate, as a company's PCs trust theirs.
    const thumbprint = await this.desk
      .powershell(`$made = New-SelfSignedCertificate -Type Custom -Subject '${publisher}' -KeyUsage DigitalSignature -FriendlyName 'akan-native test' -CertStoreLocation Cert:\\CurrentUser\\My -NotAfter (Get-Date).AddDays(2) -TextExtension @('2.5.29.37={text}1.3.6.1.5.5.7.3.3', '2.5.29.19={text}')
$public = Join-Path $env:RUNNER_TEMP 'windows-package.cer'
Export-Certificate -Cert $made -FilePath $public | Out-Null
Import-Certificate -FilePath $public -CertStoreLocation Cert:\\LocalMachine\\TrustedPeople | Out-Null
$made.Thumbprint`);
    const { config, configPath } = await loadConfig(WindowsAppRun.sample);
    //? A debug build, as `akan-native test` makes it: only a debug build takes the self-test's switch and the DevTools
    //? port from the environment.
    const { artifacts, warnings } = await build({
      appDir: WindowsAppRun.sample,
      config: { ...config, desktop: { ...config.desktop, msix: WindowsPackageRun.#names } },
      configPath,
      platform: "windows",
      profile: "debug",
      mode: "development",
      log: TERMINAL_LOG,
      windows: {
        msix: true,
        signing: { command: [tools.signtool, "sign", "/fd", "sha256", "/sha1", thumbprint, "{file}"] },
      },
    });
    console.info({ artifacts, warnings });
    const msix = artifacts.find(({ path: made }) => made.endsWith(".msix"))?.path;
    if (!msix) throw new Error("the build made no .msix");
    await copyFile(msix, path.join(this.out, path.basename(msix)));
    return msix;
  }

  protected override async install(file: string): Promise<void> {
    const { identity, publisher } = WindowsPackageRun.#names;
    await this.desk.powershell(`Add-AppxPackage -Path '${file}' -ErrorAction Stop`, 300_000);
    const about = JSON.parse(
      await this.desk.powershell(
        `Get-AppxPackage -Name '${identity}' | Select-Object PackageFamilyName, PackageFullName, InstallLocation, Publisher, Version, @{n='Kind';e={"$($_.SignatureKind)"}}, @{n='State';e={"$($_.Status)"}} | ConvertTo-Json`,
      ),
    ) as Record<string, string>;
    console.info(about);
    this.#package = {
      family: about.PackageFamilyName ?? "",
      full: about.PackageFullName ?? "",
      folder: about.InstallLocation ?? "",
    };
    await copyFile(
      path.join(this.#package.folder, "AppxManifest.xml"),
      path.join(this.out, "installed-AppxManifest.xml"),
    );
    WindowsAppRun.expect("the publisher", about.Publisher, publisher);
    WindowsAppRun.expect("the state", about.State, "Ok");
  }

  async #selftest(): Promise<void> {
    await this.desk.setEnv({
      ...WindowsPackageRun.#selftestEnv,
      AKAN_NATIVE_WEBVIEW2_DEBUG_PORT: String(WindowsAppRun.port),
    });
    try {
      console.info(`   process ${await this.#activate()}`);
      await this.answers();
      let output = "";
      const whole = async () => {
        output += `${await this.page.console()}\n`;
        return new SelftestReport(output).isWhole;
      };
      const late = await until("the self-test's report", whole, 300_000).then(() => null, String);
      const report = new SelftestReport(output);
      if (late) console.info(SelftestReport.withoutParts(output).slice(-60).join("\n"));
      report.print();
      const problems = [...(late ? [late] : []), ...report.problems("msix")];
      if (problems.length) throw new Error(problems.join("\n     "));
    } finally {
      await this.desk.setEnv({ AKAN_NATIVE_PUBLIC_SELFTEST: null });
      await this.quit();
    }
  }

  async #start(): Promise<void> {
    await this.quit();
    const started = await this.#activate();
    await this.answers();
    WindowsAppRun.expect("the app's processes", await this.processes(), [started]);
    WindowsAppRun.expect("its package", await this.desk.person("package", String(started)), this.#package.full);
  }

  async #linkToRunning(): Promise<void> {
    await this.running();
    const before = await this.processes();
    await this.desk.person("open", `${WindowsAppRun.app.scheme}://while/running`);
    await this.hears("urlOpen", "while/running");
    await until("the second start to end", async () => (await this.processes()).length === 1);
    WindowsAppRun.expect("the running app", await this.processes(), before);
  }

  async #linkStarts(): Promise<void> {
    await this.quit();
    const link = `${WindowsAppRun.app.scheme}://while/closed`;
    await this.desk.person("open", link);
    await this.answers();
    WindowsAppRun.expect("the launch link", await this.page.ask("app", "getLaunchUrl"), { url: link });
  }

  async #autostart(): Promise<void> {
    await this.running();
    //? Where Windows keeps the switch of Settings > Apps > Startup for a package's task: 0 off, 1 off by the person,
    //? 2 on, 3 and 4 off and on by policy.
    const key = `HKCU:\\Software\\Classes\\Local Settings\\Software\\Microsoft\\Windows\\CurrentVersion\\AppModel\\SystemAppData\\${this.#package.family}\\${STARTUP_TASK}`;
    const recorded = () =>
      this.desk.powershell(`(Get-ItemProperty -LiteralPath '${key}' -ErrorAction SilentlyContinue).State`);
    const status = async () => (await this.page.ask<{ status: string }>("autostart", "isEnabled")).status;
    const problems: string[] = [];
    const check = async (what: string, act: () => Promise<unknown>, wanted: unknown) => {
      const got = await act().catch((error: unknown) => (error instanceof Error ? error.message : String(error)));
      console.info(`   ${what}: ${JSON.stringify(got)}`);
      if (!Bun.deepEquals(got, wanted))
        problems.push(`${what} is ${JSON.stringify(got)}, not ${JSON.stringify(wanted)}`);
    };
    await check("the status after the install", status, "notRegistered");
    await check("enable()", () => this.page.ask("autostart", "enable"), { enabled: true, status: "enabled" });
    await check("Windows' record of it", recorded, "2");
    await check("disable()", () => this.page.ask("autostart", "disable"), { enabled: false, status: "notRegistered" });
    await check("Windows' record of it", recorded, "0");
    await this.desk.powershell(`Set-ItemProperty -LiteralPath '${key}' -Name State -Value 1 -Type DWord`);
    await check("the status once a person switched it off", status, "requiresApproval");
    const refused = async () => (await this.page.bridge("autostart", "enable")).error?.code;
    await check("enable() after that", refused, "PERMISSION_DENIED");
    await check(
      "the user's Run key",
      () =>
        this.desk.powershell(
          `(Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run' -ErrorAction SilentlyContinue).'${WindowsAppRun.app.id}'`,
        ),
      "",
    );
    if (problems.length) throw new Error(problems.join("\n     "));
  }

  async #relaunch(): Promise<void> {
    await this.running();
    const [before] = await this.processes();
    await this.page.bridge("app", "relaunch");
    const after = await until("the app's next process", async () => {
      const [found, ...more] = await this.processes();
      return found !== undefined && found !== before && more.length === 0 ? found : undefined;
    });
    await this.answers();
    WindowsAppRun.expect("its package", await this.desk.person("package", String(after)), this.#package.full);
  }

  /** The app's folders, in its own place and in the user's. */
  async #written(when: string): Promise<string[]> {
    const { LOCALAPPDATA = "", APPDATA = "", USERPROFILE = "" } = Bun.env;
    const { id } = WindowsAppRun.app;
    const places = [
      path.join(LOCALAPPDATA, "Packages", this.#package.family),
      path.join(LOCALAPPDATA, id),
      path.join(APPDATA, id),
      path.join(USERPROFILE, "Documents", id),
    ];
    const there = places.filter((place) => existsSync(place));
    for (const place of there) {
      const files = await readdir(place, { recursive: true });
      const shallow = files.filter((file) => file.split(path.sep).length <= 4).toSorted();
      console.info(`   ${when}: ${place} (${files.length} entries)\n     ${shallow.slice(0, 60).join("\n     ")}`);
    }
    return there;
  }

  async #remove(): Promise<void> {
    await this.running();
    await this.desk.powershell(`Remove-AppxPackage -Package '${this.#package.full}' -ErrorAction Stop`, 300_000);
    await until("the app to be stopped", async () => (await this.processes()).length === 0);
    const { identity } = WindowsPackageRun.#names;
    WindowsAppRun.expect(
      "the installed package",
      await this.desk.powershell(`(Get-AppxPackage -Name '${identity}').PackageFullName`),
      "",
    );
    WindowsAppRun.expect("its folder", existsSync(this.#package.folder), false);
    const left = await this.#written("after the removal");
    const own = await this.desk.powershell(
      `@('HKCU:\\Software\\Classes\\${WindowsAppRun.app.scheme}', 'HKCU:\\Software\\Classes\\AppUserModelId\\${WindowsAppRun.app.id}') | Where-Object { Test-Path -LiteralPath $_ }`,
    );
    WindowsAppRun.expect("what stays of it in the user's folders and registry", { left, own }, { left: [], own: "" });
  }
}

//? Not `process.exitCode`: a step past its limit still waits for what never came.
process.exit(await new WindowsPackageRun().run());
