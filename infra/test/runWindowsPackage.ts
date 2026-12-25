import { existsSync } from "node:fs";
import { copyFile, mkdir, readdir } from "node:fs/promises";
import path from "node:path";
import { build } from "../../pkgs/@akanjs/native/packages/cli/src/api";
import { TERMINAL_LOG } from "../../pkgs/@akanjs/native/packages/cli/src/lib/log";
import { loadConfig } from "../../pkgs/@akanjs/native/packages/cli/src/lib/project";
import { findSdkTool, findSigntool } from "../../pkgs/@akanjs/native/packages/cli/src/lib/windowssigning";
import { STARTUP_TASK, toastActivator } from "../../pkgs/@akanjs/native/packages/desktop/src/msix";
import { normalizeSchedule } from "../../pkgs/@akanjs/native/plugins/local-notifications/src/schedule";
import { until } from "../../pkgs/@akanjs/native/scripts/vm/harness";
import { SelftestReport } from "./desktop/selftestReport";
import { PackagedPage, WindowsDesk } from "./desktop/windowsDesk";

/**
 * Builds the native sample app as an `.msix`, signs it with a certificate made here, installs it as Windows does with a
 * package from outside the Store, and uses it as a person does: links, start at login, a notification's click, a
 * relaunch, and its removal. Every step runs, whatever failed before it; the end lists what did.
 *
 *   bun infra/test/runWindowsPackage.ts     a hosted Windows runner: it trusts the certificate and changes user settings
 *
 * What it writes down, the package too, is in `windows-package` of the runner's temporary folder.
 */
class WindowsPackageRun {
  static readonly #sample = path.resolve(import.meta.dir, "../../pkgs/@akanjs/native/examples/sample");
  static readonly #names = { identity: "AkanNative.Sample", publisher: "CN=akan-native test" };
  static readonly #app = { id: "com.akanjs.sample", exe: "sample.exe", scheme: "akansample" };
  static readonly #port = 9377;
  static readonly #selftestEnv = {
    AKAN_NATIVE_PUBLIC_SELFTEST: "1",
    AKAN_NATIVE_TEST_PANELS: "auto",
    AKAN_NATIVE_TEST_NO_THROTTLING: "1",
  };

  readonly #out = path.join(Bun.env.RUNNER_TEMP ?? ".", "windows-package");
  readonly #desk = new WindowsDesk(this.#out);
  readonly #page = new PackagedPage(WindowsPackageRun.#port);
  readonly #problems: string[] = [];
  #package = { family: "", full: "", folder: "" };

  async run(): Promise<number> {
    if (process.platform !== "win32" || !Bun.env.GITHUB_ACTIONS)
      throw new Error(
        "this trusts a certificate it makes and changes the user's settings: a hosted Windows runner only",
      );
    await mkdir(this.#out, { recursive: true });
    await this.#step("the desktop", async () => {
      console.info(
        await this.#desk.powershell(
          "(Get-CimInstance Win32_OperatingSystem).Caption + ' ' + [Environment]::OSVersion.Version",
        ),
      );
      console.info(await this.#desk.meetPerson());
      await this.#desk.person("picture", path.join(this.#out, "screen-at-the-start.png"));
      await this.#desk.closeFirstQuestions();
    });
    const file = await this.#step("build and sign", () => this.#build(), 20);
    if (file) await this.#step("install", () => this.#install(file));
    if (this.#package.full) await this.#use();
    if (this.#problems.length) await this.#desk.keepLogs();
    await this.#desk.leave();
    for (const problem of this.#problems) console.error(`[windows-package] ${problem}`);
    console.info(`[windows-package] ${this.#problems.length ? "FAILED" : "passed"}`);
    return this.#problems.length ? 1 : 0;
  }

  async #use(): Promise<void> {
    await this.#step("the app's own self-test", () => this.#selftest(), 8);
    await this.#step("start with the package's identity", () => this.#start());
    await this.#step("a link opens the running app", () => this.#linkToRunning());
    await this.#step("a link starts the closed app", () => this.#linkStarts());
    await this.#step("start at login", () => this.#autostart());
    await this.#step("a notification's click", () => this.#toastClick());
    await this.#step("a notification's class, called as Windows calls it", () => this.#toastClass());
    await this.#step("a notification's click starts the closed app", () => this.#toastStarts());
    await this.#step("a relaunch", () => this.#relaunch());
    await this.#step("what the app writes", () => this.#written("before the removal"));
    await this.#step("remove", () => this.#remove());
  }

  async #step<Result>(name: string, act: () => Promise<Result>, minutes = 6): Promise<Result | undefined> {
    const started = Date.now();
    console.info(`\n== ${name}`);
    const late = Promise.withResolvers<never>();
    const limit = setTimeout(() => {
      const waited = `the desktop with ${this.#desk.doing}, the page with ${this.#page.doing}`;
      late.reject(new Error(`no end after ${minutes} minutes. It last asked ${waited}`));
    }, minutes * 60_000);
    try {
      const result = await Promise.race([act(), late.promise]);
      console.info(`   ok (${((Date.now() - started) / 1000).toFixed(1)} s)`);
      return result;
    } catch (error) {
      const said = error instanceof Error ? error.message : String(error);
      console.error(`   FAILED: ${said}`);
      this.#problems.push(`${name}: ${said}`);
      const picture = path.join(this.#out, `${name.replace(/\W+/g, "-")}.png`);
      await this.#tell("the picture", () => this.#desk.person("picture", picture));
      await this.#tell("the windows", () => this.#desk.person("windows"));
      await this.#tell("the processes of this run", () => this.#desk.started());
      return undefined;
    } finally {
      clearTimeout(limit);
    }
  }

  async #tell(what: string, act: () => Promise<string>): Promise<void> {
    const said = await act().catch((error: unknown) => `none, ${error instanceof Error ? error.message : error}`);
    console.info(`   ${what}: ${said}`);
  }

  static #expect(what: string, got: unknown, wanted: unknown): void {
    if (!Bun.deepEquals(got, wanted))
      throw new Error(`${what} is ${JSON.stringify(got)}, not ${JSON.stringify(wanted)}`);
  }

  async #build(): Promise<string> {
    const { publisher } = WindowsPackageRun.#names;
    const tools = { signtool: findSigntool(), makepri: findSdkTool("makepri"), makeappx: findSdkTool("makeappx") };
    console.info(tools);
    if (!tools.signtool) throw new Error("no signtool");
    //? The key stays in the runner's own store; only this runner trusts the certificate, as a company's PCs trust theirs.
    const thumbprint = await this.#desk
      .powershell(`$made = New-SelfSignedCertificate -Type Custom -Subject '${publisher}' -KeyUsage DigitalSignature -FriendlyName 'akan-native test' -CertStoreLocation Cert:\\CurrentUser\\My -NotAfter (Get-Date).AddDays(2) -TextExtension @('2.5.29.37={text}1.3.6.1.5.5.7.3.3', '2.5.29.19={text}')
$public = Join-Path $env:RUNNER_TEMP 'windows-package.cer'
Export-Certificate -Cert $made -FilePath $public | Out-Null
Import-Certificate -FilePath $public -CertStoreLocation Cert:\\LocalMachine\\TrustedPeople | Out-Null
$made.Thumbprint`);
    const { config, configPath } = await loadConfig(WindowsPackageRun.#sample);
    //? A debug build, as `akan-native test` makes it: only a debug build takes the self-test's switch and the DevTools
    //? port from the environment.
    const { artifacts, warnings } = await build({
      appDir: WindowsPackageRun.#sample,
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
    await copyFile(msix, path.join(this.#out, path.basename(msix)));
    return msix;
  }

  async #install(file: string): Promise<void> {
    const { identity, publisher } = WindowsPackageRun.#names;
    await this.#desk.powershell(`Add-AppxPackage -Path '${file}' -ErrorAction Stop`, 300_000);
    const about = JSON.parse(
      await this.#desk.powershell(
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
      path.join(this.#out, "installed-AppxManifest.xml"),
    );
    WindowsPackageRun.#expect("the publisher", about.Publisher, publisher);
    WindowsPackageRun.#expect("the state", about.State, "Ok");
  }

  async #processes(): Promise<number[]> {
    const found = await this.#desk.powershell(
      `(Get-Process | Where-Object { $_.Path -eq '${path.join(this.#package.folder, WindowsPackageRun.#app.exe)}' }).Id -join ','`,
    );
    return found.split(",").filter(Boolean).map(Number);
  }

  async #answers(): Promise<void> {
    await until("the app's page over DevTools", () => this.#page.isLoaded(), 60_000);
  }

  async #quit(): Promise<void> {
    if ((await this.#processes()).length === 0) return;
    await this.#page.bridge("app", "exit").catch(() => undefined);
    await until("the app to quit", async () => (await this.#processes()).length === 0, 15_000).catch(async () => {
      await this.#desk.powershell(`Get-Process -Id ${(await this.#processes()).join(",")} | Stop-Process -Force`);
    });
  }

  async #selftest(): Promise<void> {
    await this.#desk.setEnv({
      ...WindowsPackageRun.#selftestEnv,
      AKAN_NATIVE_WEBVIEW2_DEBUG_PORT: String(WindowsPackageRun.#port),
    });
    try {
      await this.#desk.closeFirstQuestions();
      console.info(`   process ${await this.#desk.person("start", `${this.#package.family}!App`)}`);
      await this.#answers();
      let output = "";
      const whole = async () => {
        output += `${await this.#page.console()}\n`;
        return new SelftestReport(output).isWhole;
      };
      const late = await until("the self-test's report", whole, 300_000).then(() => null, String);
      const report = new SelftestReport(output);
      if (late) console.info(SelftestReport.withoutParts(output).slice(-60).join("\n"));
      report.print();
      const problems = [...(late ? [late] : []), ...report.problems("msix")];
      if (problems.length) throw new Error(problems.join("\n     "));
    } finally {
      await this.#desk.setEnv({ AKAN_NATIVE_PUBLIC_SELFTEST: null });
      await this.#quit();
    }
  }

  async #start(): Promise<void> {
    await this.#quit();
    const started = Number(await this.#desk.person("start", `${this.#package.family}!App`));
    await this.#answers();
    WindowsPackageRun.#expect("the app's processes", await this.#processes(), [started]);
    WindowsPackageRun.#expect("its package", await this.#desk.person("package", String(started)), this.#package.full);
  }

  async #running(): Promise<void> {
    if ((await this.#processes()).length === 0) await this.#desk.person("start", `${this.#package.family}!App`);
    await this.#answers();
    await this.#page.listen();
  }

  async #hears(event: string, about: string): Promise<void> {
    const heard = async () =>
      (await this.#page.seen()).some((seen) => seen.event === event && JSON.stringify(seen.data).includes(about));
    await until(`the page to hear ${event} of ${about}`, heard, 20_000);
  }

  async #linkToRunning(): Promise<void> {
    await this.#running();
    const before = await this.#processes();
    await this.#desk.person("open", `${WindowsPackageRun.#app.scheme}://while/running`);
    await this.#hears("urlOpen", "while/running");
    await until("the second start to end", async () => (await this.#processes()).length === 1);
    WindowsPackageRun.#expect("the running app", await this.#processes(), before);
  }

  async #linkStarts(): Promise<void> {
    await this.#quit();
    const link = `${WindowsPackageRun.#app.scheme}://while/closed`;
    await this.#desk.person("open", link);
    await this.#answers();
    WindowsPackageRun.#expect("the launch link", await this.#page.ask("app", "getLaunchUrl"), { url: link });
  }

  async #autostart(): Promise<void> {
    await this.#running();
    //? Where Windows keeps the switch of Settings > Apps > Startup for a package's task: 0 off, 1 off by the person,
    //? 2 on, 3 and 4 off and on by policy.
    const key = `HKCU:\\Software\\Classes\\Local Settings\\Software\\Microsoft\\Windows\\CurrentVersion\\AppModel\\SystemAppData\\${this.#package.family}\\${STARTUP_TASK}`;
    const recorded = () =>
      this.#desk.powershell(`(Get-ItemProperty -LiteralPath '${key}' -ErrorAction SilentlyContinue).State`);
    const status = async () => (await this.#page.ask<{ status: string }>("autostart", "isEnabled")).status;
    const problems: string[] = [];
    const check = async (what: string, act: () => Promise<unknown>, wanted: unknown) => {
      const got = await act().catch((error: unknown) => (error instanceof Error ? error.message : String(error)));
      console.info(`   ${what}: ${JSON.stringify(got)}`);
      if (!Bun.deepEquals(got, wanted))
        problems.push(`${what} is ${JSON.stringify(got)}, not ${JSON.stringify(wanted)}`);
    };
    await check("the status after the install", status, "notRegistered");
    await check("enable()", () => this.#page.ask("autostart", "enable"), { enabled: true, status: "enabled" });
    await check("Windows' record of it", recorded, "2");
    await check("disable()", () => this.#page.ask("autostart", "disable"), { enabled: false, status: "notRegistered" });
    await check("Windows' record of it", recorded, "0");
    await this.#desk.powershell(`Set-ItemProperty -LiteralPath '${key}' -Name State -Value 1 -Type DWord`);
    await check("the status once a person switched it off", status, "requiresApproval");
    const refused = async () => (await this.#page.bridge("autostart", "enable")).error?.code;
    await check("enable() after that", refused, "PERMISSION_DENIED");
    await check(
      "the user's Run key",
      () =>
        this.#desk.powershell(
          `(Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run').'${WindowsPackageRun.#app.id}'`,
        ),
      "",
    );
    if (problems.length) throw new Error(problems.join("\n     "));
  }

  async #notify(id: number, title: string): Promise<void> {
    await this.#running();
    const permission = await this.#page.ask("local-notifications", "requestPermission");
    console.info(`   permission: ${JSON.stringify(permission)}`);
    const notifications = [{ id, title, body: "from the package" }];
    await this.#page.ask("local-notifications", "schedule", normalizeSchedule({ notifications }, Date.now()));
    const delivered = () =>
      this.#page.ask<{ notifications: { id: number }[] }>("local-notifications", "getDelivered", {});
    await until("the notification in the notification center", async () =>
      (await delivered()).notifications.some((shown) => shown.id === id),
    );
  }

  async #toastClick(): Promise<void> {
    const title = "Clicked while it runs";
    await this.#notify(11, title);
    const before = await this.#processes();
    console.info(`   ${await this.#desk.person("click", title)}`);
    await this.#hears("action", title);
    WindowsPackageRun.#expect("the running app", await this.#processes(), before);
  }

  /** The class without a banner: what is left to find when Windows shows none on a runner. */
  async #toastClass(): Promise<void> {
    const clsid = toastActivator(WindowsPackageRun.#app.id);
    const launch = (title: string) =>
      JSON.stringify({
        id: "12",
        title,
        body: "",
        data: null,
        at: null,
        every: null,
        next: null,
        date: null,
        ours: true,
      });
    await this.#running();
    const before = await this.#processes();
    await this.#desk.person("callToastClass", clsid, launch("Called while it runs"));
    await this.#hears("action", "Called while it runs");
    WindowsPackageRun.#expect("the running app", await this.#processes(), before);
    await this.#quit();
    await this.#desk.person("callToastClass", clsid, launch("Called while it is closed"));
    await this.#answers();
    await this.#page.listen();
    await this.#hears("action", "Called while it is closed");
  }

  async #toastStarts(): Promise<void> {
    const title = "Clicked after it quit";
    await this.#notify(13, title);
    await this.#quit();
    console.info(`   ${await this.#desk.person("click", title)}`);
    await this.#answers();
    await this.#page.listen();
    await this.#hears("action", title);
  }

  async #relaunch(): Promise<void> {
    await this.#running();
    const [before] = await this.#processes();
    await this.#page.bridge("app", "relaunch");
    const after = await until("the app's next process", async () => {
      const [found, ...more] = await this.#processes();
      return found !== undefined && found !== before && more.length === 0 ? found : undefined;
    });
    await this.#answers();
    WindowsPackageRun.#expect("its package", await this.#desk.person("package", String(after)), this.#package.full);
  }

  /** The app's folders, in its own place and in the user's. */
  async #written(when: string): Promise<string[]> {
    const { LOCALAPPDATA = "", APPDATA = "", USERPROFILE = "" } = Bun.env;
    const { id } = WindowsPackageRun.#app;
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
    await this.#running();
    await this.#desk.powershell(`Remove-AppxPackage -Package '${this.#package.full}' -ErrorAction Stop`, 300_000);
    await until("the app to be stopped", async () => (await this.#processes()).length === 0);
    const { identity } = WindowsPackageRun.#names;
    WindowsPackageRun.#expect(
      "the installed package",
      await this.#desk.powershell(`(Get-AppxPackage -Name '${identity}').PackageFullName`),
      "",
    );
    WindowsPackageRun.#expect("its folder", existsSync(this.#package.folder), false);
    const left = await this.#written("after the removal");
    const own = await this.#desk.powershell(
      `@('HKCU:\\Software\\Classes\\${WindowsPackageRun.#app.scheme}', 'HKCU:\\Software\\Classes\\AppUserModelId\\${WindowsPackageRun.#app.id}') | Where-Object { Test-Path -LiteralPath $_ }`,
    );
    WindowsPackageRun.#expect(
      "what stays of it in the user's folders and registry",
      { left, own },
      { left: [], own: "" },
    );
  }
}

//? Not `process.exitCode`: a step past its limit still waits for what never came.
process.exit(await new WindowsPackageRun().run());
