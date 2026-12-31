import { DevPort } from "@akanjs/devkit/akanApp/devPort";
import type { NativeEnv } from "@akanjs/devkit/akanConfig";
import type { App, Sys } from "@akanjs/devkit/command";
import { runner } from "@akanjs/devkit/command";
import {
  type MobilePlatform,
  NativeApi,
  NativeApp,
  NativeBuildFolder,
  NativeLibraries,
  type NativeLibraryOptions,
  NativeLibraryPlan,
  type NativeLockOptions,
  type NativeLockReport,
  type NativePlatform,
  NativePublicEnv,
  resolveMobileTargets,
  StorePrivacy,
} from "@akanjs/devkit/mobile";
import { FileJournal } from "@akanjs/devkit/util/fileJournal";
import { BuildLock } from "@akanjs/devkit/workspace/buildLock";
import { ApplicationRunner } from "../application/application.runner";
import { InterruptTeardown } from "../application/interruptTeardown";
import { NativeStage, reportNativeBuild } from "./nativeStage";

export interface MobileTargetOptions {
  target?: string;
  env?: NativeEnv;
}
/** `--public-env`: a JSON map of AKAN_PUBLIC_* values, or a store build's bundle.json, the web build inlines exactly. */
export interface MobilePublicEnvOptions {
  publicEnv?: string;
}
//* The env names the identity; only these flags sign, and only `notarize` sends the app anywhere (Apple's notary).
export interface MobileSignOptions {
  sign?: boolean;
  notarize?: boolean;
}
export interface MobileBuildOptions extends MobileTargetOptions, MobileSignOptions, MobilePublicEnvOptions {
  profile?: "debug" | "release";
  /** What a person downloads too: a Windows setup program, a macOS dmg, a Linux AppImage and an installing tar.gz. */
  installer?: boolean;
  /** A package the next one updates: "deb" (Debian, Ubuntu), "pkg" (a Mac's device management), "msix" (Microsoft Store). */
  packageAs?: "deb" | "pkg" | "msix";
  /** Desktop: the CPU the app runs on, of the same OS; a macOS app is arm64 only. */
  arch?: "arm64" | "x64";
}
export interface MobileStartOptions extends MobileTargetOptions {
  operation?: "local" | "release";
  /** A simulator, emulator or device: its id or name, as `akan-native devices` lists them. */
  device?: string;
  /** Narrows an iPhone's signing to one Apple team. */
  teamId?: string;
  /** Stops a dev session along with what the caller started for it, instead of this command's own Ctrl+C exit. */
  interrupt?: InterruptTeardown;
}
export interface IosReleaseOptions extends MobileTargetOptions, MobilePublicEnvOptions {
  teamId?: string;
  adHoc?: boolean;
}

export interface AppLockReport {
  appName: string;
  report: NativeLockReport;
}

export class NativeRunner extends runner("native") {
  async planNativeLibrary(sys: Sys, options: NativeLibraryOptions): Promise<NativeLibraryPlan> {
    return await NativeLibraryPlan.of(sys, options);
  }
  /** The plugin and the locks of its apps change together: an error or a Ctrl+C on the way puts all of them back. */
  async addNativeLibrary(
    plan: Pick<NativeLibraryPlan, "paths" | "apps" | "write">,
    { audit = true, interrupt = new InterruptTeardown() }: { audit?: boolean; interrupt?: InterruptTeardown } = {},
  ): Promise<AppLockReport[]> {
    const journal = new FileJournal(plan.paths);
    interrupt.add(async () => journal.restore(), "Abandoning the plugin and the locks as they are now.", 130);
    try {
      await plan.write();
      const locks: AppLockReport[] = [];
      for (const app of plan.apps)
        locks.push({ appName: app.name, report: await NativeLibraries.lock(app, { audit }) });
      journal.close();
      return locks;
    } catch (error) {
      await interrupt.unlessInterrupted();
      journal.restore();
      throw error;
    }
  }
  async lockNative(app: App, options: NativeLockOptions): Promise<NativeLockReport> {
    return await NativeLibraries.lock(app, options);
  }
  async buildMobile(
    app: App,
    platform: NativePlatform,
    {
      target,
      env = "debug",
      profile = "release",
      installer = false,
      packageAs,
      arch,
      sign = false,
      notarize = false,
      publicEnv,
    }: MobileBuildOptions = {},
  ) {
    const targets = await resolveMobileTargets(app, target);
    NativeApp.assertInstaller(platform, installer);
    NativeApp.assertPackage(platform, packageAs);
    if (arch && platform !== "macos" && platform !== "windows" && platform !== "linux")
      throw new Error(`--arch picks a desktop app's CPU; ${platform} builds for its own.`);
    if (arch === "x64" && platform === "macos") throw new Error("A macOS app is built for Apple silicon (arm64) only.");
    if (platform === "windows")
      for (const mobileTarget of targets)
        await NativeBuildFolder.assertFree(new NativeApp(app, mobileTarget, env).outDir(platform));
    const pinned = publicEnv ? await NativePublicEnv.load(publicEnv) : null;
    await NativeApi.assertToolchain(app, platform, { installer, ...(arch ? { arch } : {}) });
    await BuildLock.run(app, async () => {
      const carried = await NativeStage.stage(app, platform, targets, env, arch, pinned);
      await NativeStage.runTargets(targets, async (mobileTarget) => {
        reportNativeBuild(
          app,
          mobileTarget,
          env,
          await new NativeApp(app, mobileTarget, env).build(platform, {
            profile,
            ...(carried && NativeStage.carriesServer(mobileTarget, platform) ? { server: carried } : {}),
            ...(installer ? { installer } : {}),
            ...(packageAs ? { packageAs } : {}),
            ...(arch ? { arch } : {}),
            sign,
            notarize,
          }),
        );
      });
    });
  }
  async buildDesktop(app: App, options: MobileBuildOptions = {}) {
    await this.buildMobile(app, NativeApp.desktopPlatform(), options);
  }

  //* A dev build loads its pages from `akan start`, so it follows every save; a release build carries its own bundle.
  async startMobile(
    app: App,
    platform: NativePlatform,
    { target, env = "local", operation = "local", device, teamId, interrupt }: MobileStartOptions = {},
  ) {
    const mobileTarget = await NativeRunner.startTarget(app, platform, target);
    const nativeApp = new NativeApp(app, mobileTarget, env);
    const selection = { ...(device ? { device } : {}), ...(teamId ? { teamId } : {}) };
    const teardown = interrupt ?? new InterruptTeardown();
    const abandoned = "Abandoning the app's shutdown; its window may stay open.";
    if (operation === "release") {
      if (platform === "windows") await NativeBuildFolder.assertFree(nativeApp.outDir(platform));
      await NativeApi.assertToolchain(app, platform, { launch: true });
      const running = await BuildLock.run(app, async () => {
        const carried = await NativeStage.stage(app, platform, [mobileTarget], env);
        return await nativeApp.run(platform, {
          ...selection,
          profile: "release",
          ...(carried ? { server: carried } : {}),
        });
      });
      teardown.add(async () => await running.stop(), abandoned, 130);
      await running.exited;
      return;
    }
    const upstream = `http://localhost:${await DevPort.currentOf(app)}`;
    if (!(await ApplicationRunner.answers(upstream, app.name, app.workspace.workspaceRoot)))
      throw new Error(`No dev server answers on ${upstream}; run \`akan start ${app.name}\` first.`);
    await NativeApi.assertToolchain(app, platform, { launch: true });
    const { i18n } = await app.getConfig();
    const session = await nativeApp.dev(platform, { upstream, lang: i18n.defaultLocale, ...selection });
    teardown.add(async () => await session.stop(), abandoned, 130);
    const code = await session.exited;
    //? A phone's app is opened again from its home screen, and finds its pages here as long as this runs.
    if (platform === "ios" || platform === "android") return;
    await teardown.unlessInterrupted();
    await teardown.runAll();
    if (code) throw new Error(`The app ended with exit code ${code}; what it said last is above.`);
    app.log("The app was closed.");
  }
  async startDesktop(app: App, options: Omit<MobileStartOptions, "device" | "teamId"> = {}) {
    await this.startMobile(app, NativeApp.desktopPlatform(), options);
  }
  /** The one native target a `start-*` session runs; `platform` defaults to this computer's desktop. */
  static async startTarget(app: App, platform: NativePlatform = NativeApp.desktopPlatform(), target?: string) {
    const targets = await resolveMobileTargets(app, target);
    const [mobileTarget] = targets;
    if (!mobileTarget || targets.length > 1)
      throw new Error(
        `start-${platform === "ios" || platform === "android" ? platform : "desktop"} runs one native target at a time; pass --target <name>.`,
      );
    return mobileTarget;
  }
  async releaseIos(app: App, { target, env = "main", teamId, adHoc = false, publicEnv }: IosReleaseOptions = {}) {
    const targets = await resolveMobileTargets(app, target);
    await NativeApi.assertToolchain(app, "ios", { device: true });
    await BuildLock.run(app, async () => {
      await NativeStage.buildCsr(app, env, undefined, publicEnv ? await NativePublicEnv.load(publicEnv) : null);
      for (const mobileTarget of targets)
        reportNativeBuild(
          app,
          mobileTarget,
          env,
          await new NativeApp(app, mobileTarget, env).releaseIos({ teamId, adHoc }),
        );
    });
  }

  async releaseAndroid(
    app: App,
    format: "apk" | "aab",
    { target, env = "main", publicEnv }: MobileTargetOptions & MobilePublicEnvOptions = {},
  ) {
    const targets = await resolveMobileTargets(app, target);
    NativeApp.androidSigning();
    await NativeApi.assertToolchain(app, "android");
    await BuildLock.run(app, async () => {
      await NativeStage.buildCsr(app, env, undefined, publicEnv ? await NativePublicEnv.load(publicEnv) : null);
      for (const mobileTarget of targets)
        reportNativeBuild(
          app,
          mobileTarget,
          env,
          await new NativeApp(app, mobileTarget, env).releaseAndroid({ formats: [format] }),
        );
    });
  }

  async storePrivacyNote(app: App, platform: MobilePlatform) {
    return await StorePrivacy.note(app, platform);
  }
}
