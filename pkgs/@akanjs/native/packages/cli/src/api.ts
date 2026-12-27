// Programmatic API (docs/api.md, akanjs readiness O2-1): what the CLI does, called in process by
// another tool (the akanjs devkit first). The config is an object, results and failures are values,
// and output goes to the caller's log sink; nothing prints, exits or depends on the working folder.

import { resolve } from "node:path";
import { type DevOptions, type DevSession, gatewaySession, type LiveDevSession, liveSession } from "./api-dev.ts";
import {
  checkPublishUpdate,
  compareBundles,
  packAppUpdate,
  packUpdate,
  publishUpdate,
  republishUpdate,
  signAppUpdate,
  updateKeygen,
} from "./api-updates.ts";
import { type DoctorCheck, doctorChecks, runFixes } from "./commands/doctor.ts";
import type { AkanNativeConfig } from "./config.ts";
import {
  AkanNativeError,
  type AkanNativeErrorCode,
  type Artifact,
  buildIn,
  type BuildResult,
  type BuildTargets,
  buildTargets,
  task,
  type TaskOptions,
  toAkanNativeError,
} from "./lib/api-task.ts";
import { assertDesktopTools, assertScreen } from "./lib/desktopTools.ts";
import { requestedDistribution } from "./lib/distribution.ts";
import { iosSigningFromEnv } from "./lib/iossigning.ts";
import type { Device, DeviceSelector, Launched } from "./lib/launch.ts";
import { CliError, type LogEvent, type LogSink } from "./lib/log.ts";
import {
  type MacosBuild,
  macosDistributionFromEnv,
  type MacosNotarization,
  type MacosSigning,
} from "./lib/macossigning.ts";
import {
  type AndroidRelease,
  type AndroidSigning,
  type BuildProfile,
  iosAppId,
  type IosBuild,
  type IosSigning,
  type IosSigningResult,
  type LinuxBuild,
  type WindowsBuild,
} from "./lib/prepare.ts";
import { ConfigError, projectFromConfig } from "./lib/project.ts";
import { iosTargets, selectDevice } from "./lib/select-device.ts";
import { type DesktopArch, hostArch } from "./lib/updates.ts";
import { type WindowsSigning, windowsSigningFromEnv } from "./lib/windowssigning.ts";
import { androidDevices, assertAndroidDevice } from "./platforms/android-devices.ts";
import { androidAppId, androidJdk, androidSigningFromEnv, androidTools } from "./platforms/android.ts";
import { requireHost } from "./platforms/desktop.ts";
import { hostTargets, PLATFORM_TARGETS, type TargetPlatform } from "./platforms/index.ts";
import { iosDevices } from "./platforms/ios-devices.ts";
import { iosSdk } from "./platforms/ios.ts";
import type { WebLaunchOptions } from "./platforms/web-run.ts";

export {
  MAX_REVOKE_KEYS,
  MAX_UPDATE_MANIFEST,
  UPDATE_REPORT_BATCH,
  UPDATE_REPORT_DESKTOP_REASONS,
  UPDATE_REPORT_EVENTS,
  UPDATE_REPORT_LIMIT,
  UPDATE_REPORT_REASONS,
  type UpdateDecision,
  type UpdateDecisionInput,
  type UpdateReportBody,
  type UpdateReportDesktopReason,
  type UpdateReportEntry,
  type UpdateReportEvent,
  type UpdateReportOutcome,
  type UpdateReportReason,
  updateDecision,
  updateReportOutcome,
} from "../../core/src/kernel.ts";
/** How a desktop app's launcher keeps the server it carries running: desktop.server's restart and watchdog. */
export type { ServerPolicy } from "../../desktop/src/serverPolicy.ts";
export type { DevOptions, DevSession, LiveDevSession } from "./api-dev.ts";
export { binaryHash, lockLibraries, lockProblem, outsideLibraries, type PluginLibraries } from "./api-lock.ts";
export type {
  AppUpdatePack,
  PublishCheckOptions,
  PublishResult,
  RepublishResult,
  SignedPackResult,
} from "./api-updates.ts";
export { API_VERSION } from "./lib/api-version.ts";
/** A build's bundle.json, and the manifest and envelope of a release, as a signer or server reads them. */
export type { BundleInfo, NativeApi } from "./lib/compat.ts";
export type { LockReport } from "./lib/lock-libraries.ts";
export { mavenProblems } from "./lib/maven-manifest.ts";
export type { IosNeeds } from "./lib/extension-needs.ts";
export { type SwiftNeeds, swiftProblems } from "./lib/swift-needs.ts";
export type { ManifestRelease, UpdateEnvelope, UpdateFile, UpdateManifest } from "./lib/updates.ts";
/**
 * The update protocol as the apps run it, for a signer or a server that checks what it publishes or registers: the
 * envelope's verification, the keyId of a public key, and what a verified manifest means to a binary. And what signs
 * a pack: its template made a release's manifest (fillManifest), that manifest's exact bytes (manifestBytes), and
 * their envelope from a key file (sealManifest) or from a signature made elsewhere (updateEnvelope).
 */
export {
  fillManifest,
  keyIdOf,
  manifestBytes,
  openEnvelope,
  sealManifest,
  updateEnvelope,
  verifyManifest,
} from "./lib/updates.ts";
export type { AppSigner } from "./platforms/desktop-update.ts";
export type {
  AkanNativeConfig,
  AkanNativeErrorCode,
  AndroidRelease,
  AndroidSigning,
  Artifact,
  BuildResult,
  BuildTargets,
  DesktopArch,
  Device,
  DeviceSelector,
  DoctorCheck,
  IosBuild,
  IosSigning,
  IosSigningResult,
  LinuxBuild,
  LogEvent,
  MacosBuild,
  MacosNotarization,
  MacosSigning,
  TargetPlatform,
  TaskOptions,
  WindowsBuild,
  WindowsSigning,
};
/**
 * The macOS signing and notarization the AKAN_NATIVE_MACOS_* variables name, for a caller that keeps them in its
 * environment (the API itself reads no variable): pass the result as `macos`.
 */
/** The Authenticode settings the AKAN_NATIVE_WINDOWS_* variables name: pass the result as `windows.signing`. */
export {
  AkanNativeError,
  androidSigningFromEnv,
  checkPublishUpdate,
  compareBundles,
  iosSigningFromEnv,
  macosDistributionFromEnv,
  packAppUpdate,
  packUpdate,
  publishUpdate,
  republishUpdate,
  requestedDistribution,
  signAppUpdate,
  updateKeygen,
  windowsSigningFromEnv,
};

export interface RunningApp {
  build: BuildResult;
  appId?: string;
  /** Where the app runs (iOS and Android). */
  device?: Device;
  /** Resolves with the exit code once the app (or its log stream) ends. */
  exited: Promise<number>;
  stop(): Promise<void>;
}

/** Problems of a config, without building (an empty list: valid). */
export function validateConfig(config: AkanNativeConfig, options: { appDir: string; resolveFrom?: string }): string[] {
  try {
    projectFromConfig(config, resolve(options.appDir), { resolveFrom: options.resolveFrom });
    return [];
  } catch (error) {
    if (error instanceof ConfigError) return error.problems;
    if (error instanceof CliError) return [error.message];
    throw error;
  }
}

/** Builds the app. Default profile release (like `akan-native build`). `ios.device`: an iPhone build (signed; release adds an .ipa). */
export function build(options: TaskOptions & BuildTargets & { profile?: BuildProfile }): Promise<BuildResult> {
  return task(
    options,
    async (warnings) =>
      (
        await buildIn(
          options,
          options.profile ?? "release",
          options.mode ?? "production",
          warnings,
          buildTargets(options),
        )
      ).result,
  );
}

/**
 * Store files: a release build signed for distribution. Android: the .aab (and, with formats, the
 * .apk) signed with `signing`. iOS: an iPhone .app and its .ipa, signed with the App Store profile
 * found for the app (or the ad hoc one when signing.distribution asks for it; docs/api.md §3).
 */
export function release(
  options: TaskOptions &
    (
      | { platform: "android"; signing: AndroidSigning; formats?: ("aab" | "apk")[] }
      | { platform: "ios"; signing?: IosSigning }
    ),
): Promise<BuildResult> {
  return task(options, async (warnings) => {
    if (options.platform === "ios") {
      // An iPhone build signed for distribution (App Store or ad hoc profile), plus its .ipa.
      return (
        await buildIn(options, "release", options.mode ?? "production", warnings, {
          ios: { device: true, signing: options.signing },
        })
      ).result;
    }
    const formats = options.formats ?? ["aab"];
    const android = { signing: options.signing, bundle: formats.includes("aab") };
    return (await buildIn(options, "release", options.mode ?? "production", warnings, { android })).result;
  });
}

/** Builds (default profile debug) and launches the app on a simulator, emulator, desktop or browser. */
export function run(
  options: TaskOptions &
    Omit<BuildTargets, "ios"> &
    Pick<WebLaunchOptions, "port" | "hostname" | "onReady"> & {
      profile?: BuildProfile;
      /**
       * iOS: a simulator's name or UDID, or a paired iPhone's name (an iPhone build). Android: a device's
       * serial or an AVD name. Or `{ id }`, `{ name }`, `{ kind }` from devices().
       */
      device?: DeviceSelector;
      headless?: boolean;
      /** Runtime env for dev builds (AKAN_NATIVE_PUBLIC_* overrides). */
      runtimeEnv?: Record<string, string>;
      /** The app's log lines. */
      onLine?: (line: string) => void;
      startPath?: string;
      onBuilt?: (build: BuildResult) => void;
      /** An iPhone build: narrows how the signing is found (e.g. only teamId). */
      ios?: Pick<IosBuild, "device" | "signing">;
    },
): Promise<RunningApp> {
  return task(options, async (warnings) => {
    const device = await selectDevice(options.platform, options.device);
    const ios = await iosTargets(options.platform, device, options.ios);
    const { ctx, artifact, result } = await buildIn(
      options,
      options.profile ?? "debug",
      options.mode ?? "development",
      warnings,
      { ...buildTargets(options), ...ios, ...(options.startPath ? { startPath: options.startPath } : {}) },
    );
    options.onBuilt?.(result);
    let launched: Launched;
    try {
      launched = await PLATFORM_TARGETS[options.platform].launch(ctx, artifact, {
        env: options.runtimeEnv ?? {},
        headless: options.headless ?? false,
        onLine: options.onLine ?? (() => {}),
        ...(device ? { device } : {}),
        ...(options.platform === "web"
          ? {
              ...(options.port !== undefined ? { port: options.port } : {}),
              ...(options.hostname !== undefined ? { hostname: options.hostname } : {}),
              ...(options.onReady ? { onReady: options.onReady } : {}),
            }
          : {}),
      });
    } catch (error) {
      throw toAkanNativeError(error, "DEVICE_FAILED");
    }
    const appId =
      options.platform === "ios" ? iosAppId(ctx) : options.platform === "android" ? androidAppId(ctx) : undefined;
    return {
      build: result,
      ...(appId ? { appId } : {}),
      ...(launched.device ? { device: launched.device } : {}),
      exited: launched.exited,
      stop: async () => launched.stop(),
    };
  });
}

/**
 * Development on a simulator, emulator or device (akanjs readiness O4, docs/api.md): a debug build
 * whose pages come from the dev gateway, which proxies an external dev server (`upstream`) or runs
 * Bun's own for web.devEntry. The pages keep the app's origin; only the HMR socket (`hmrPath`) goes to
 * the gateway. `startPath` is the first page; `lan` lets a real iPhone reach the Mac, and is on by
 * default when `device` is a paired iPhone.
 */
export function dev(options: DevOptions & { hmr?: true }): Promise<DevSession>;
export function dev(options: DevOptions & { hmr: false }): Promise<LiveDevSession>;
export function dev(options: DevOptions): Promise<DevSession | LiveDevSession>;
export function dev(options: DevOptions): Promise<DevSession | LiveDevSession> {
  return task<DevSession | LiveDevSession>(options, (warnings) =>
    options.hmr === false ? liveSession(options, warnings) : gatewaySession(options, warnings),
  );
}

/** Simulators, emulators and devices of a platform (docs/api.md devices), running and connected ones first. */
export function devices(options: {
  platform: "ios" | "android";
  log?: LogSink;
  signal?: AbortSignal;
}): Promise<Device[]> {
  return task(options, async () => {
    try {
      return options.platform === "ios" ? await iosDevices() : await androidDevices();
    } catch (error) {
      throw toAkanNativeError(error, "DEVICE_FAILED");
    }
  });
}

/**
 * Rejects with what a build for the platform would say of this computer (its system, its SDK, its JDK), for a caller
 * that has a long web build of its own to do first. It installs nothing; kotlinc comes with the build.
 *
 * @internal
 */
export function checkToolchain(options: {
  platform: TargetPlatform;
  /** iOS: for an iPhone build, not a simulator's. */
  device?: boolean;
  /** Desktop: for this CPU instead of this computer's. */
  arch?: DesktopArch;
  /** Linux: an AppImage too. */
  installer?: boolean;
  /** The app is started here too, which takes a screen, or what reaches an Android device. */
  launch?: boolean;
  log?: LogSink;
  signal?: AbortSignal;
}): Promise<void> {
  return task(options, async () => {
    try {
      if (options.platform === "ios") await iosSdk(options.device ? "iphoneos" : "iphonesimulator");
      else if (options.platform === "android") {
        androidTools();
        androidJdk();
        if (options.launch) await assertAndroidDevice();
      } else if (options.platform !== "web") {
        const { platform, arch = hostArch(), installer, launch } = options;
        requireHost(platform);
        if (launch) assertScreen(platform);
        assertDesktopTools(platform, { cross: arch !== hostArch(), installer });
      }
    } catch (error) {
      throw toAkanNativeError(error, "NATIVE_BUILD_FAILED");
    }
  });
}

export interface DoctorReport {
  /** No check failed (warnings allowed). */
  ok: boolean;
  checks: DoctorCheck[];
}

/**
 * The toolchains the platforms need, pinned version against what is found (R4-4, akan doctor).
 * Default: what this machine can build. `fix` installs only what akan-native pins (kotlinc, bundletool,
 * the pinned Rust, SDK packages once their licenses are accepted), then checks again; it never
 * accepts a license and never downloads a JDK.
 */
export function doctor(
  options: { platforms?: TargetPlatform[]; fix?: boolean; log?: LogSink; signal?: AbortSignal } = {},
): Promise<DoctorReport> {
  return task(options, async () => {
    const targets = options.platforms ?? hostTargets();
    let checks = doctorChecks(targets);
    if (options.fix && checks.some((c) => c.fix)) {
      await runFixes(checks);
      checks = doctorChecks(targets);
    }
    const list = checks.map((c) => c.check);
    return { ok: list.every((c) => c.ok), checks: list };
  });
}
