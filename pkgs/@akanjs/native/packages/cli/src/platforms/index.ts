import type { Launched, LaunchOptions } from "../lib/launch.ts";
import type { BuildContext } from "../lib/prepare.ts";
import { buildAndroid } from "./android-build.ts";
import { launchAndroid } from "./android-devices.ts";
import { buildIos, launchIos } from "./ios.ts";
import { buildLinux, launchLinux } from "./linux.ts";
import { buildMacos, launchMacos } from "./macos.ts";
import type { TargetPlatform } from "./targets.ts";
import { launchWeb } from "./web-run.ts";
import { buildWeb } from "./web.ts";
import { buildWindows, launchWindows } from "./windows.ts";

export { hostTargets, type TargetPlatform } from "./targets.ts";

export interface PlatformTarget {
  /** Builds into ctx.outDir and returns the main artifact path. */
  build(ctx: BuildContext): Promise<string>;
  /** Launches a built artifact with env overrides and a log line callback (akan-native test). */
  launch(ctx: BuildContext, artifact: string, opts: LaunchOptions): Promise<Launched>;
}

export const PLATFORM_TARGETS: Record<TargetPlatform, PlatformTarget> = {
  web: { build: buildWeb, launch: launchWeb },
  macos: { build: buildMacos, launch: launchMacos },
  windows: { build: buildWindows, launch: launchWindows },
  linux: { build: buildLinux, launch: launchLinux },
  ios: { build: buildIos, launch: launchIos },
  android: { build: buildAndroid, launch: launchAndroid },
};
