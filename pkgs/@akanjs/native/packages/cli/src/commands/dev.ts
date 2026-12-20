// akan-native dev <platform>: build, launch, then rebuild on every change in the app folder.
//   web     static server + live reload (server-sent events)
//   macos, windows, linux
//           the web files of the running app are replaced in place; its plugin host reloads the page
//   ios     rebuild → reinstall → relaunch on the simulator
//   android rebuild (Kotlin is cached) → reinstall → relaunch on the emulator
//
// akan-native dev <platform> --hmr: state-preserving HMR (React Fast Refresh). Bun's dev server bundles
// web.devEntry; the native app is built once with a `devServer` and loads its pages through the
// dev gateway (lib/hmr.ts). Only akan-native.config.* and .env* changes rebuild and relaunch.

import { PLATFORMS } from "../../../core/src/boot.ts";
import { dev as devSession, type DevOptions } from "../api.ts";
import { checkFlags, parseArgs, type ParsedArgs, stringFlag } from "../lib/args.ts";
import { iosSigningFromEnv } from "../lib/iossigning.ts";
import { envFromProcess, onStopSignal, printLine } from "../lib/launch.ts";
import { bold, CliError, dim, log } from "../lib/log.ts";
import type { TargetPlatform } from "../platforms/index.ts";
import {
  BOOLEAN_FLAGS,
  buildOptionsFromArgs,
  cli,
  type CliBuild,
  configFromArgs,
  LAUNCH_FLAGS,
  reportBuild,
} from "./build.ts";

export const DEV_USAGE =
  `akan-native dev <${PLATFORMS.join("|")}> [--app <dir>] [--mode <mode>] [--port <n>] [--headless] [--hmr] [--device <name>] [--avd <name>]` +
  ` [--upstream <url>] [--hmr-path <path>] [--start <path>] [--lan]`;

/** Always a debug build (live reload, the dev server). */
const DEBUG = { mode: "development", profile: "debug" } as const;

export function devOptionsFromArgs(args: ParsedArgs, options: CliBuild): DevOptions {
  const { platform } = options.task;
  const device = stringFlag(args, "device") ?? (platform === "android" ? stringFlag(args, "avd") : undefined);
  const port = stringFlag(args, "port");
  const startPath = stringFlag(args, "start");
  const upstream = stringFlag(args, "upstream");
  const hmrPath = stringFlag(args, "hmr-path");
  const hmr = args.flags.hmr === true || upstream !== undefined;
  return {
    ...options.task,
    mode: options.mode,
    ...options.targets,
    ...(device ? { device } : {}),
    ...(platform === "ios"
      ? { ios: { signing: iosSigningFromEnv(), ...(args.flags.device === true ? { device: true } : {}) } }
      : {}),
    ...(port !== undefined ? { port: Number(port) } : {}),
    ...(startPath ? { startPath } : {}),
    headless: args.flags.headless === true,
    runtimeEnv: envFromProcess(),
    onLine: printLine,
    onBuilt: reportBuild,
    watch: true,
    envTypes: true,
    reloadConfig: () => configFromArgs(args, options.project.appDir),
    hmr,
    ...(hmr
      ? {
          ...(upstream ? { upstream } : {}),
          ...(hmrPath ? { hmrPath } : {}),
          ...(args.flags.lan === true ? { lan: true } : {}),
          onServerLine: (line: string) => log.info(dim(`[bun] ${line}`)),
        }
      : {}),
  };
}

const untilStopped = (failed?: Promise<number>): Promise<unknown> =>
  new Promise<unknown>((done) => {
    const off = onStopSignal(() => {
      off();
      done(undefined);
    });
    failed?.catch((error) => {
      off();
      done(error);
    });
  });

export async function dev(argv: string[]): Promise<number> {
  const args = parseArgs(argv, [...BOOLEAN_FLAGS, "hmr", "lan"]);
  checkFlags(
    args,
    ["app", "mode", "skip-web-build", "hmr", "upstream", "hmr-path", "start", "lan", ...LAUNCH_FLAGS],
    DEV_USAGE,
  );
  const platform = args.positional[0] as TargetPlatform | undefined;
  if (!platform || !PLATFORMS.includes(platform)) throw new CliError(`expected a platform: ${PLATFORMS.join(", ")}`, 2);
  const options = await buildOptionsFromArgs(args, DEBUG, platform);
  const devOptions = devOptionsFromArgs(args, options);
  const { appDir } = options.project;

  if (devOptions.hmr === false) {
    const session = await cli(devSession({ ...devOptions, hmr: false }));
    if (session.url) log.ok(`dev server ${bold(session.url)} (live reload)`);
    log.info(dim(`watching ${appDir} (Ctrl+C to stop)`));
    if (platform === "macos" || platform === "windows" || platform === "linux")
      log.info(dim(`app: ${options.project.config.app.fileName}`));
    await untilStopped();
    await session.stop();
    return 0;
  }

  const session = await cli(devSession({ ...devOptions, hmr: true }));
  const native = platform !== "web";
  log.ok(
    `${native ? "pages from" : "dev server"} ${bold(session.gateway)}${devOptions.upstream ? ` → ${devOptions.upstream}` : " (HMR: React Fast Refresh keeps component state)"}`,
  );
  log.info(dim(`Bun watches the sources; akan-native.config.* and .env* changes rebuild the app (Ctrl+C to stop)`));
  const failure = await untilStopped(session.exited);
  await session.stop();
  if (failure) throw failure;
  return 0;
}
