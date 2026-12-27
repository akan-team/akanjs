import type { NativeEnv } from "@akanjs/devkit/akanConfig";
import type { App } from "@akanjs/devkit/command";
import {
  DesktopServerStage,
  NativeApp,
  type NativePlatform,
  NativePublicEnv,
  NativeServerUrl,
  type PublicEnv,
  type ResolvedMobileTarget,
} from "@akanjs/devkit/mobile";
import { Logger, toError } from "akanjs/common";
import { type CarriedServer, carriedServerOf } from "./carriedServer";

// Lazy, so the `akan start` hot path never loads the build stack.
const loadBuildRunner = async () => (await import("@akanjs/devkit/app/applicationBuildRunner")).ApplicationBuildRunner;
const loadBackgroundSource = async () =>
  (await import("@akanjs/devkit/frontendBuild/backgroundSource")).BackgroundSource;

export class NativeStage {
  static carriesServer({ config }: ResolvedMobileTarget, platform: NativePlatform = NativeApp.desktopPlatform()) {
    return platform !== "ios" && platform !== "android" && !!config.desktop?.server;
  }
  static carriedServer(targets: ResolvedMobileTarget[], platform: NativePlatform): CarriedServer {
    return carriedServerOf(targets.filter((target) => NativeStage.carriesServer(target, platform)));
  }
  //* The server's packages, the web build, then the server once for every target that carries it: one dist for all.
  static async stage(
    app: App,
    platform: NativePlatform,
    targets: ResolvedMobileTarget[],
    env: NativeEnv,
    arch?: "arm64" | "x64",
    publicEnv: PublicEnv | null = null,
  ) {
    const stage = targets.some((mobileTarget) => NativeStage.carriesServer(mobileTarget, platform))
      ? new DesktopServerStage(app)
      : null;
    const server = NativeStage.carriedServer(targets, platform);
    //? Read here for what it refuses: the web build comes to `background.ts` last.
    await (await loadBackgroundSource()).of(app);
    await stage?.install(arch, server.omit, server.migrate);
    await NativeStage.buildCsr(app, env, stage ? server.profile : undefined, publicEnv);
    const { modules, env: serverEnv, restart, watchdog, migrate } = server;
    return await stage?.prepare(env, { modules, env: serverEnv, restart, watchdog, migrate });
  }
  static async buildCsr(app: App, env: NativeEnv, envProfile?: string, publicEnv: PublicEnv | null = null) {
    if (publicEnv?.AKAN_PUBLIC_ENV !== undefined && publicEnv.AKAN_PUBLIC_ENV !== env)
      throw new Error(`--env ${env} differs from the public env's AKAN_PUBLIC_ENV ${publicEnv.AKAN_PUBLIC_ENV}.`);
    if (publicEnv) NativePublicEnv.pin(publicEnv);
    const prevEnv = {
      AKAN_PUBLIC_ENV: process.env.AKAN_PUBLIC_ENV,
      AKAN_PUBLIC_OPERATION_MODE: process.env.AKAN_PUBLIC_OPERATION_MODE,
      APP_OPERATION_MODE: process.env.APP_OPERATION_MODE,
    };
    Object.assign(process.env, {
      AKAN_PUBLIC_ENV: env,
      AKAN_PUBLIC_OPERATION_MODE: env === "local" ? "local" : "cloud",
      APP_OPERATION_MODE: "release",
    });
    try {
      await new (await loadBuildRunner())(app, { environment: env, profile: envProfile, budget: "off" }).build({
        spinner: true,
      });
    } finally {
      for (const [key, value] of Object.entries(prevEnv)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
    if (!publicEnv) return;
    //? The build adds and drops keys of its own (AKAN_PUBLIC_ENV, the ports, the operation mode), so check what it inlined.
    const differs = NativePublicEnv.diff(publicEnv, (await NativePublicEnv.built(app)) ?? {});
    if (differs.length)
      throw new Error(`The web build inlined other values than --public-env gave for ${differs.join(", ")}.`);
  }
  static async runTargets(targets: ResolvedMobileTarget[], task: (target: ResolvedMobileTarget) => Promise<void>) {
    const results: { target: string; error?: unknown }[] = [];
    for (const target of targets) {
      try {
        await task(target);
        results.push({ target: target.name });
      } catch (error) {
        results.push({ target: target.name, error });
      }
    }
    const failures = results.filter((result) => result.error);
    if (failures.length === 0) return;
    for (const failure of failures) {
      const message = toError(failure.error).message;
      Logger.rawLog(`Native target ${failure.target} failed: ${message}`, undefined, "error");
    }
    throw new Error(`${failures.length}/${results.length} native targets failed`);
  }
}

export const reportNativeBuild = (
  app: App,
  mobileTarget: ResolvedMobileTarget,
  env: NativeEnv,
  { artifacts, signing, server }: Awaited<ReturnType<NativeApp["build"]>>,
) => {
  if (signing) app.log(`Signed with ${signing.identity} (${signing.profile}, team ${signing.teamId})`);
  for (const artifact of artifacts) app.log(`${app.name}/${mobileTarget.name} ${artifact.kind}: ${artifact.path}`);
  const calls = `${app.name}/${mobileTarget.name} calls ${NativeServerUrl.describe(server, env)}`;
  //? A warning, not a refusal: Akan Cloud serves an app at exactly this host.
  if (server.source === "fallback")
    app.logger.warn(
      `${calls}. Name the server in the target's serverUrl.${env}, a routes domain for its basePath, or AKAN_PUBLIC_SERVER_URL if nothing serves that host.`,
    );
  else app.log(calls);
};
