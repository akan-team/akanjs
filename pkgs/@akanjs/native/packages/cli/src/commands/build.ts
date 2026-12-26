// akan-native build <platform> / akan-native run <platform>  (CLI-2, CLI-3)

import { relative } from "node:path";
import { PLATFORMS } from "../../../core/src/boot.ts";
import { build as buildApp, type BuildTargets, run as runApp } from "../api.ts";
import type { AkanNativeConfig } from "../config.ts";
import { AkanNativeError, buildIn, type BuildResult, task, type TaskOptions } from "../lib/api-task.ts";
import { checkFlags, parseArgs, type ParsedArgs, stringFlag } from "../lib/args.ts";
import { requestedDistribution } from "../lib/distribution.ts";
import { ENV_TYPES_FILE, writeEnvTypes } from "../lib/env.ts";
import { iosSigningFromEnv } from "../lib/iossigning.ts";
import { envFromProcess, follow, printLine } from "../lib/launch.ts";
import { bold, CliError, dim, log, TERMINAL_LOG } from "../lib/log.ts";
import type { BuildContext, BuildProfile } from "../lib/prepare.ts";
import { findAppDir, loadConfig, type Project, projectFromConfig } from "../lib/project.ts";
import type { DesktopArch } from "../lib/updates.ts";
import { androidSigningFromEnv } from "../platforms/android.ts";
import type { TargetPlatform } from "../platforms/index.ts";
import { physicalIosDevice } from "../platforms/ios-devices.ts";

export const BOOLEAN_FLAGS = [
  "skip-web-build",
  "open",
  "release",
  "debug",
  "headless",
  "aab",
  "installer",
  "sign",
  "notarize",
  "sandbox",
];

/** Flags of every build: the app, the env mode (.env.<mode>), the profile, the web build. */
export const BUILD_FLAGS = [
  "app",
  "mode",
  "release",
  "debug",
  "skip-web-build",
  "aab",
  "installer",
  "package",
  "device",
  "build",
  "arch",
  "sign",
  "notarize",
  "sandbox",
];
/** Flags of launching a build (web server, simulators, emulators). */
export const LAUNCH_FLAGS = ["port", "host", "open", "headless", "device", "avd"];

export const BUILD_USAGE = `akan-native build <${PLATFORMS.join("|")}> [--app <dir>] [--mode <mode>] [--debug] [--skip-web-build] [--aab] [--installer] [--package <deb|pkg|msix>] [--device] [--build <n>] [--arch <arm64|x64>] [--sign] [--notarize] [--sandbox]`;
export const RUN_USAGE = `akan-native run <${PLATFORMS.join("|")}> [--app <dir>] [--mode <mode>] [--release] [--skip-web-build] [--port <n>] [--open] [--headless] [--device <name>] [--avd <name>] [--start <path>] [--sandbox]`;

/** What `--package` makes on each platform. */
const PACKAGES: Partial<Record<TargetPlatform, string>> = { linux: "deb", macos: "pkg", windows: "msix" };

export interface BuildDefaults {
  /** .env.<mode>, unless --mode */
  mode: string;
  /** Unless --release or --debug (commands that allow them). */
  profile: BuildProfile;
}

export interface CliBuild {
  project: Project;
  task: TaskOptions;
  profile: BuildProfile;
  mode: string;
  targets: BuildTargets;
}

export async function cli<T>(call: Promise<T>): Promise<T> {
  try {
    return await call;
  } catch (error) {
    if (!(error instanceof AkanNativeError)) throw error;
    throw error.details.cause instanceof Error ? error.details.cause : new CliError(error.message);
  }
}

function withBuildNumber(args: ParsedArgs, config: AkanNativeConfig): AkanNativeConfig {
  const buildNumber = stringFlag(args, "build") ?? process.env.AKAN_NATIVE_BUILD;
  if (buildNumber !== undefined && !/^[1-9][0-9]*$/.test(buildNumber))
    throw new CliError(
      `--build / AKAN_NATIVE_BUILD must be a positive integer (got ${JSON.stringify(buildNumber)})`,
      2,
    );
  return buildNumber === undefined ? config : { ...config, app: { ...config.app, build: Number(buildNumber) } };
}

export async function configFromArgs(args: ParsedArgs, appDir: string): Promise<AkanNativeConfig> {
  return withBuildNumber(args, (await loadConfig(appDir)).config);
}

export async function buildOptionsFromArgs(
  args: ParsedArgs,
  defaults: BuildDefaults,
  platformOverride?: TargetPlatform,
): Promise<CliBuild> {
  const platform = platformOverride ?? (args.positional[0] as TargetPlatform | undefined);
  if (!platform || !PLATFORMS.includes(platform)) throw new CliError(`expected a platform: ${PLATFORMS.join(", ")}`, 2);
  if (args.flags.release === true && args.flags.debug === true)
    throw new CliError("--release and --debug exclude each other", 2);
  const profile: BuildProfile =
    args.flags.release === true ? "release" : args.flags.debug === true ? "debug" : defaults.profile;

  const appDir = findAppDir(stringFlag(args, "app") ?? process.cwd());
  const loaded = await loadConfig(appDir);
  const project = projectFromConfig(loaded.config, appDir, { configPath: loaded.configPath });
  const config = withBuildNumber(args, loaded.config);
  const { app } = project.config;
  log.step(`${bold(app.name)} ${dim(`(${app.id} ${app.version})`)} → ${platform}`);
  if (project.plugins.length) log.info(dim(`plugins: ${project.plugins.map((p) => p.manifest.id).join(", ")}`));

  if (args.flags.aab === true && platform !== "android") throw new CliError("--aab is for android", 2);
  if (args.flags.installer === true && platform !== "windows" && platform !== "macos" && platform !== "linux")
    throw new CliError(
      "--installer is for windows (a setup program), macos (a dmg) and linux (an AppImage and a tar.gz that installs)",
      2,
    );
  const packageAs = stringFlag(args, "package");
  if (packageAs !== undefined && packageAs !== PACKAGES[platform])
    throw new CliError(
      "--package is deb for linux (Debian and Ubuntu), pkg for macos (what device management installs) and msix for windows (the Microsoft Store and device management)",
      2,
    );
  if (args.flags.sandbox === true && platform !== "macos")
    throw new CliError("--sandbox is for macos: it signs the app for the App Sandbox, to try it in there", 2);
  const distribution = requestedDistribution(platform, profile, {
    sign: args.flags.sign === true,
    notarize: args.flags.notarize === true,
    pkg: packageAs === "pkg",
  });
  if (distribution.notice) log.warn(distribution.notice);
  else if (distribution.unused.length && profile === "release" && (platform === "macos" || platform === "windows"))
    log.warn(
      `${distribution.unused.join(", ")} set, but the env never signs alone: pass --sign to sign this build with it`,
    );
  const androidSigning = platform === "android" ? androidSigningFromEnv() : undefined;
  refreshEnvTypes(project);
  const arch = stringFlag(args, "arch");
  return {
    project,
    task: {
      appDir,
      config,
      configPath: loaded.configPath,
      platform,
      skipWebBuild: args.flags["skip-web-build"] === true,
      log: TERMINAL_LOG,
    },
    profile,
    mode: stringFlag(args, "mode") ?? defaults.mode,
    targets: {
      ...(platform === "android" && (args.flags.aab === true || androidSigning)
        ? {
            android: {
              ...(args.flags.aab === true ? { bundle: true } : {}),
              ...(androidSigning ? { signing: androidSigning } : {}),
            },
          }
        : {}),
      ...(platform === "windows"
        ? {
            windows: {
              ...(args.flags.installer === true ? { installer: true } : {}),
              ...(packageAs === "msix" ? { msix: true } : {}),
              ...distribution.windows,
            },
          }
        : {}),
      ...(platform === "macos"
        ? {
            macos: {
              ...distribution.macos,
              ...(args.flags.installer === true ? { dmg: true } : {}),
              ...(packageAs === "pkg" ? { pkg: true } : {}),
              ...(args.flags.sandbox === true ? { sandbox: true } : {}),
            },
          }
        : {}),
      ...(platform === "linux"
        ? {
            linux: {
              ...(args.flags.installer === true ? { appImage: true } : {}),
              ...(packageAs === "deb" ? { deb: true } : {}),
            },
          }
        : {}),
      ...(arch ? { arch: arch as DesktopArch } : {}),
    },
  };
}

/** O1-2: an iPhone build for `--device`, aimed at the paired iPhone a `--device <name>` names. */
async function iphoneBuild(args: ParsedArgs, platform: TargetPlatform): Promise<BuildTargets> {
  const device = args.flags.device;
  const iphone = platform === "ios" && typeof device === "string" ? await physicalIosDevice(device) : null;
  if (platform !== "ios" || !(device === true || iphone)) return {};
  return {
    ios: {
      device: true,
      signing: iosSigningFromEnv(),
      ...(iphone ? { target: { udid: iphone.udid, name: iphone.name } } : {}),
    },
  };
}

export function refreshEnvTypes(project: Project): void {
  if (writeEnvTypes(project.appDir, project.config.env)) log.info(dim(`env types: wrote ${ENV_TYPES_FILE}`));
}

export function reportBuild(result: BuildResult): void {
  const paths = result.artifacts.map((a) => relative(process.cwd(), a.path) || a.path);
  log.ok(`built ${paths.join(" + ")} ${dim(`in ${result.durationMs} ms`)}`);
}

export async function buildFromArgs(
  args: ParsedArgs,
  defaults: BuildDefaults,
  platformOverride?: TargetPlatform,
): Promise<{ ctx: BuildContext; artifact: string; platform: TargetPlatform }> {
  const build = await buildOptionsFromArgs(args, defaults, platformOverride);
  const targets = { ...build.targets, ...(await iphoneBuild(args, build.task.platform)) };
  const { ctx, artifact, result } = await cli(
    task(build.task, (warnings) => buildIn(build.task, build.profile, build.mode, warnings, targets)),
  );
  reportBuild(result);
  return { ctx, artifact, platform: build.task.platform };
}

/** `akan-native build`: a release build unless --debug. */
export async function build(argv: string[]): Promise<number> {
  const args = parseArgs(argv, BOOLEAN_FLAGS);
  checkFlags(args, BUILD_FLAGS, BUILD_USAGE);
  const options = await buildOptionsFromArgs(args, { mode: "production", profile: "release" });
  const targets = { ...options.targets, ...(await iphoneBuild(args, options.task.platform)) };
  const { profile, mode } = options;
  reportBuild(await cli(buildApp({ ...options.task, profile, mode, ...targets })));
  return 0;
}

export interface CliRun {
  runtimeEnv?: Record<string, string>;
  headless?: boolean;
  onLine?: (line: string) => void;
  onBuilt?: () => void;
}

export async function runFromArgs(args: ParsedArgs, options: CliBuild, launch: CliRun = {}) {
  const { platform } = options.task;
  const device = args.flags.device;
  const avd = stringFlag(args, "avd");
  let url: string | undefined;
  const running = await cli(
    runApp({
      ...options.task,
      profile: options.profile,
      mode: options.mode,
      ...options.targets,
      ...(typeof device === "string" ? { device } : platform === "android" && avd ? { device: avd } : {}),
      ...(platform === "ios" ? { ios: { signing: iosSigningFromEnv(), ...(device === true ? { device } : {}) } } : {}),
      headless: launch.headless ?? (platform !== "web" && args.flags.headless === true),
      runtimeEnv: launch.runtimeEnv ?? envFromProcess(),
      onLine: launch.onLine ?? printLine,
      onBuilt: (built) => {
        reportBuild(built);
        launch.onBuilt?.();
      },
      ...(stringFlag(args, "start") ? { startPath: stringFlag(args, "start") } : {}),
      ...(platform === "web"
        ? {
            port: Number(stringFlag(args, "port") ?? 4173),
            ...(stringFlag(args, "host") ? { hostname: stringFlag(args, "host") } : {}),
            onReady: (ready: string) => {
              url = ready;
            },
          }
        : {}),
    }),
  );
  return { running, url };
}

/** `akan-native run`: a debug build unless --release. */
export async function run(argv: string[]): Promise<number> {
  const args = parseArgs(argv, BOOLEAN_FLAGS);
  checkFlags(args, [...BUILD_FLAGS, ...LAUNCH_FLAGS, "start"], RUN_USAGE);
  const options = await buildOptionsFromArgs(args, { mode: "development", profile: "debug" });
  const { running, url } = await runFromArgs(args, options);
  const artifact = running.build.artifacts[0]?.path ?? running.build.outDir;
  if (url) {
    log.ok(`serving ${artifact}`);
    log.info(bold(`→ ${url}`));
    if (args.flags.open) Bun.spawn(["open", url]);
  } else if (options.task.platform === "ios") log.ok(`launched ${running.appId}, logs below. Ctrl+C to stop.`);
  else if (options.task.platform === "android")
    log.ok(`running ${running.appId}, logs below. Ctrl+C to stop following.`);
  else log.ok(`launching ${artifact}`);
  return follow(running);
}
