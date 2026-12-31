import { DevPort } from "@akanjs/devkit/akanApp/devPort";
import { type App, CliError, script, type Sys } from "@akanjs/devkit/command";
import {
  DesktopServerStage,
  type MobilePlatform,
  NativeApi,
  NativeApp,
  nativeLibraryNeed,
  type NativeLibraryOptions,
  type NativeLockOptions,
} from "@akanjs/devkit/mobile";
import { Logger } from "akanjs/common";
import { ApplicationRunner } from "../application/application.runner";
import { ApplicationScript } from "../application/application.script";
import { DevSupervisor } from "../application/devSupervisor";
import {
  type IosReleaseOptions,
  type MobileBuildOptions,
  type MobilePublicEnvOptions,
  type MobileStartOptions,
  type MobileTargetOptions,
  NativeRunner,
} from "./native.runner";
import { addedLibraryLines, nativeLockLines, plannedLibraryLines } from "./nativeLockLines";
import { NativeStage } from "./nativeStage";
import { assertReleaseEnv, type MobileReleaseGate, type MobileWriteOptions } from "./releaseGate";

export class NativeScript extends script("native", [NativeRunner, ApplicationScript]) {
  /** A cold `akan start`: the base build, then the SSR registry's, before the first request is answered. */
  static devServerReadyTimeoutMs = DevSupervisor.bootTimeoutMs;
  async lockNative(app: App, options: NativeLockOptions = {}) {
    const report = await this.nativeRunner.lockNative(app, options);
    const { summary, details } = nativeLockLines(report, app.name);
    const command = `\`akan lock-native ${app.name}\``;
    if (report.state === "outdated")
      throw new CliError(
        "checkFailed",
        [summary, ...details, report.ios?.open.length ? `Run ${command} on a Mac with Xcode.` : `Run ${command}.`].join(
          "\n",
        ),
      );
    Logger.rawLog([summary, ...details].join("\n"));
  }
  async addNativeLibrary(
    sys: Sys,
    library: string,
    { audit = true, ...options }: Partial<Omit<NativeLibraryOptions, "library">> & { audit?: boolean } = {},
  ) {
    const plugin = options.plugin ?? nativeLibraryNeed({ library, ...options }).plugin;
    const plan = await this.nativeRunner.planNativeLibrary(sys, { ...options, library, plugin });
    if (sys.type === "lib") Logger.rawLog(plannedLibraryLines(plan).join("\n"));
    const locks = await this.nativeRunner.addNativeLibrary(plan, { audit });
    Logger.rawLog(addedLibraryLines(plan, locks).join("\n"));
  }
  async buildIos(app: App, { write = true, ...options }: MobileBuildOptions & MobileWriteOptions = {}) {
    await app.scanSync({ write });
    await this.nativeRunner.buildMobile(app, "ios", options);
  }
  async buildAndroid(app: App, { write = true, ...options }: MobileBuildOptions & MobileWriteOptions = {}) {
    await app.scanSync({ write });
    await this.nativeRunner.buildMobile(app, "android", options);
  }
  async buildDesktop(app: App, { write = true, ...options }: MobileBuildOptions & MobileWriteOptions = {}) {
    await app.scanSync({ write });
    await this.nativeRunner.buildDesktop(app, options);
  }
  async startIos(app: App, { write = true, ...options }: MobileStartOptions & MobileWriteOptions = {}) {
    await app.scanSync({ write });
    await this.nativeRunner.startMobile(app, "ios", options);
  }
  async startAndroid(app: App, { write = true, ...options }: MobileStartOptions & MobileWriteOptions = {}) {
    await app.scanSync({ write });
    await this.nativeRunner.startMobile(app, "android", options);
  }
  async startDesktop(
    app: App,
    { write = true, ...options }: Omit<MobileStartOptions, "device" | "teamId" | "interrupt"> & MobileWriteOptions = {},
  ) {
    await app.scanSync({ write });
    if (options.operation === "release") return await this.nativeRunner.startDesktop(app, options);
    //? Before a dev server boots for nothing: an app with several targets names one.
    const mobileTarget = await NativeRunner.startTarget(app, undefined, options.target);
    //? A desktop app that carries its server calls no other backend, so its dev build needs this app's dev server.
    if (!NativeStage.carriesServer(mobileTarget)) return await this.nativeRunner.startDesktop(app, options);
    DesktopServerStage.assertCarriable(await app.getConfig());
    await NativeApi.assertToolchain(app, NativeApp.desktopPlatform(), { launch: true });
    const upstream = `http://localhost:${await DevPort.currentOf(app)}`;
    try {
      if (await ApplicationRunner.answers(upstream, app.name, app.workspace.workspaceRoot))
        app.log(`The desktop app follows the dev server on ${upstream}.`);
      else await this.#startDevServerFor(app, upstream);
      await this.nativeRunner.startDesktop(app, { ...options, interrupt: this.applicationScript.interrupt });
    } finally {
      await this.applicationScript.interrupt.runAll();
    }
  }
  //* `akan start` in this process, as `--plain` runs it: the full-screen view would take the terminal from the app's logs.
  async #startDevServerFor(app: App, upstream: string) {
    app.log(`No dev server answers on ${upstream}; starting \`akan start ${app.name}\` for the desktop app.`);
    let settle: (state: "ready" | "failed") => void = () => {};
    const settled = new Promise<"ready" | "failed">((resolve) => (settle = resolve));
    const appHost = await this.applicationScript.startOne(app, {
      write: false,
      onDevEvent: (event) => {
        if ("state" in event && (event.state === "ready" || event.state === "failed")) settle(event.state);
      },
    });
    this.applicationScript.interrupt.add(
      async () => {
        await appHost.stop();
      },
      "Abandoning the dev server shutdown; its processes may still be running.",
      130,
    );
    let state: "ready" | "failed" | undefined;
    const timedOut = await DevSupervisor.timesOut(
      settled.then((settledState) => (state = settledState)),
      NativeScript.devServerReadyTimeoutMs,
    );
    if (state === "ready") return;
    await this.applicationScript.interrupt.runAll();
    throw new Error(
      timedOut
        ? `akan start ${app.name} did not answer within ${NativeScript.devServerReadyTimeoutMs / 1000}s; see its log above.`
        : `akan start ${app.name} gave up restarting its server; see its log above.`,
    );
  }
  async releaseIos(
    app: App,
    {
      write = true,
      allowLocalRelease = false,
      ...options
    }: IosReleaseOptions & MobileWriteOptions & MobileReleaseGate = {},
  ) {
    await app.scanSync({ write });
    assertReleaseEnv("releaseIos", options.env ?? "main", allowLocalRelease);
    await this.nativeRunner.releaseIos(app, options);
    if (!options.adHoc) await this.#tellStorePrivacy(app, "ios");
  }
  async releaseAndroid(
    app: App,
    format: "apk" | "aab",
    {
      write = true,
      allowLocalRelease = false,
      ...options
    }: MobileTargetOptions & MobilePublicEnvOptions & MobileWriteOptions & MobileReleaseGate = {},
  ) {
    await app.scanSync({ write });
    assertReleaseEnv("releaseAndroid", options.env ?? "main", allowLocalRelease);
    await this.nativeRunner.releaseAndroid(app, format, options);
    await this.#tellStorePrivacy(app, "android");
  }
  async #tellStorePrivacy(app: App, platform: MobilePlatform) {
    const note = await this.nativeRunner.storePrivacyNote(app, platform);
    if (note) app.logger.info(note);
  }
}
