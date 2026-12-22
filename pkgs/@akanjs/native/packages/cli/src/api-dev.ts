import { cpSync, mkdirSync, rmSync, watch, writeFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import type { DesktopOs } from "../../core/src/boot.ts";
import type { AkanNativeConfig } from "./config.ts";
import {
  AkanNativeError,
  buildIn,
  type BuildResult,
  type BuildTargets,
  buildTargets,
  task,
  type TaskOptions,
  toAkanNativeError,
} from "./lib/api-task.ts";
import { openHeadless } from "./lib/chrome.ts";
import { ENV_TYPES_FILE, writeEnvTypes } from "./lib/env.ts";
import { type HmrContext, lanAddress, resolveDevEntry, startHmrServer } from "./lib/hmr.ts";
import type { Device, DeviceSelector, Launched } from "./lib/launch.ts";
import { dim, log } from "./lib/log.ts";
import { type BuildContext, type IosSigning, prepare } from "./lib/prepare.ts";
import { type Project, projectFromConfig } from "./lib/project.ts";
import { iosTargets, selectDevice } from "./lib/select-device.ts";
import { LiveReload } from "./lib/serve.ts";
import { launchAndroid } from "./platforms/android-devices.ts";
import { resourcesOf } from "./platforms/desktop.ts";
import { PLATFORM_TARGETS } from "./platforms/index.ts";
import { physicalIosDevice } from "./platforms/ios-devices.ts";
import { launchWeb, webInitScript } from "./platforms/web-run.ts";
import { buildWeb } from "./platforms/web.ts";

export interface DevOptions extends TaskOptions, Omit<BuildTargets, "ios"> {
  upstream?: string;
  hmrPath?: string;
  startPath?: string;
  lan?: boolean;
  wsPaths?: string[];
  reversePorts?: number[];
  device?: DeviceSelector;
  headless?: boolean;
  runtimeEnv?: Record<string, string>;
  onLine?: (line: string) => void;
  ios?: { signing?: IosSigning; device?: boolean };
  hmr?: boolean;
  port?: number;
  watch?: boolean;
  reloadConfig?: () => Promise<AkanNativeConfig>;
  envTypes?: boolean;
  onBuilt?: (build: BuildResult) => void;
  onServerLine?: (line: string) => void;
}

export interface DevSession {
  gateway: string;
  build: BuildResult;
  readonly device?: Device;
  rebuild(config?: AkanNativeConfig): Promise<BuildResult>;
  reload(): Promise<void>;
  exited: Promise<number>;
  stop(): Promise<void>;
}

export interface LiveDevSession {
  url?: string;
  build: BuildResult;
  readonly device?: Device;
  update(config?: AkanNativeConfig): Promise<void>;
  exited: Promise<number>;
  stop(): Promise<void>;
}

const IGNORED = /(^|\/)(node_modules|\.akan|\.git|\.DS_Store)(\/|$)|\.log$|^akan-native-env\.d\.ts$/;
const CONFIG_FILE = /^(akan-native\.config\.(ts|js|mjs)|\.env(\..+)?)$/;

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

const refreshEnvTypes = (options: DevOptions, project: Project) => {
  if (options.envTypes && writeEnvTypes(project.appDir, project.config.env))
    log.info(dim(`env types: wrote ${ENV_TYPES_FILE}`));
};

function projectOf(options: DevOptions, config: AkanNativeConfig): Project {
  try {
    return projectFromConfig(config, resolve(options.appDir), {
      resolveFrom: options.resolveFrom,
      configPath: options.configPath,
    });
  } catch (error) {
    throw toAkanNativeError(error, "CONFIG_INVALID");
  }
}

function watchApp(
  appDir: string,
  recursive: boolean,
  accept: (rel: string, path: string) => boolean,
  onChange: (files: string[]) => Promise<void>,
): { close(): void } {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let queue: Promise<void> = Promise.resolve();
  const changed = new Set<string>();
  const watcher = watch(appDir, { recursive }, (_event, file) => {
    if (!file) return;
    const path = resolve(appDir, file);
    const rel = relative(appDir, path).split(sep).join("/");
    if (!accept(rel, path)) return;
    changed.add(rel);
    clearTimeout(timer);
    timer = setTimeout(() => {
      queue = queue.then(() => {
        const files = [...changed];
        changed.clear();
        return onChange(files);
      });
    }, 200);
  });
  return {
    close() {
      watcher.close();
      clearTimeout(timer);
    },
  };
}

function launchedNothing(browser?: { stop(): void; exited: Promise<number> }): Launched {
  let resolveExit!: (code: number) => void;
  const exited = new Promise<number>((resolve) => (resolveExit = resolve));
  return {
    exited,
    stop() {
      browser?.stop();
      resolveExit(0);
    },
  };
}

async function lanHost(options: DevOptions): Promise<string | undefined> {
  // O4-3: a paired iPhone reaches the gateway only over the LAN, so choosing one asks for it.
  const iphone =
    options.platform === "ios" && options.lan !== false
      ? await selectDevice("ios", options.device).then((chosen) => (chosen ? physicalIosDevice(chosen) : null))
      : null;
  const wantsLan = options.platform === "ios" && (options.lan ?? iphone !== null);
  const lan = wantsLan ? lanAddress() : undefined;
  if (wantsLan && !lan)
    throw new AkanNativeError(
      "DEVICE_FAILED",
      `${iphone ? `${iphone.name} loads a dev build's pages from this Mac over the LAN, and` : "lan:"} this Mac has no private IPv4 address on a network`,
    );
  return lan;
}

export async function gatewaySession(options: DevOptions, warnings: string[]): Promise<DevSession> {
  const appDir = resolve(options.appDir);
  const project = projectOf(options, options.config);
  const native = options.platform !== "web";
  const lan = await lanHost(options);
  const entry = options.upstream ? undefined : resolveDevEntry(project);
  log.step(
    entry ? `hmr: Bun dev server for ${relative(appDir, entry) || entry}` : `dev gateway for ${options.upstream}`,
  );
  const context: HmrContext = { project };
  const gateway = await startHmrServer({
    platform: options.platform,
    entry,
    upstream: options.upstream,
    hmrPath: options.hmrPath,
    wsPaths: options.wsPaths,
    port: options.port ?? (native ? 0 : 4173),
    hostname: lan ? "0.0.0.0" : native ? "127.0.0.1" : "localhost",
    publicHost: lan,
    context,
    onLine: options.onServerLine ?? ((line) => log.tool("dev-server", line)),
    onWarning: (text) => log.warn(text),
  }).catch((error) => {
    throw toAkanNativeError(error, "INTERNAL");
  });
  const onLine = options.onLine ?? (() => {});
  let config = options.config;
  let running: Launched | undefined;
  let built: { ctx: BuildContext; artifact: string } | undefined;
  let device: string | undefined;
  const start = async (): Promise<void> => {
    if (!built) return;
    running?.stop();
    await running?.exited.catch(() => 0);
    if (!native) {
      const { ctx } = built;
      context.initScript = () => webInitScript(ctx, options.runtimeEnv ?? {});
      running = launchedNothing(options.headless ? await openHeadless(gateway.url, onLine) : undefined);
      return;
    }
    const launchOptions = {
      env: options.runtimeEnv ?? {},
      headless: options.headless ?? false,
      onLine,
      ...(device ? { device } : {}),
    };
    try {
      running =
        options.platform === "android"
          ? await launchAndroid(built.ctx, built.artifact, {
              ...launchOptions,
              reverse: [gateway.port, ...(options.reversePorts ?? [])],
            })
          : await PLATFORM_TARGETS[options.platform].launch(built.ctx, built.artifact, launchOptions as never);
    } catch (error) {
      throw toAkanNativeError(error, "DEVICE_FAILED");
    }
  };
  const launch = async (skipWebBuild?: boolean): Promise<BuildResult> => {
    device = await selectDevice(options.platform, options.device);
    const { ctx, artifact, result } = await buildIn(
      { ...options, config, ...(skipWebBuild ? { skipWebBuild } : {}) },
      "debug",
      options.mode ?? "development",
      warnings,
      {
        ...buildTargets(options),
        devServer: gateway.url,
        startPath: options.startPath,
        ...(await iosTargets(options.platform, device, options.ios)),
      },
    );
    refreshEnvTypes(options, ctx.project);
    options.onBuilt?.(result);
    context.project = ctx.project;
    built = { ctx, artifact };
    await start();
    return result;
  };
  let build: BuildResult;
  try {
    build = await launch();
  } catch (error) {
    gateway.stop();
    throw error;
  }
  const sink = options.log;
  const watcher = options.watch
    ? watchApp(
        appDir,
        false,
        (rel) => CONFIG_FILE.test(rel),
        (files) =>
          task({ log: sink, signal: options.signal }, async () => {
            log.step(`changed: ${files.join(", ")}, rebuilding`);
            try {
              if (options.reloadConfig) config = await options.reloadConfig();
              await launch(true);
              log.ok(native ? "relaunched" : "updated (reload the page for the new env)");
            } catch (error) {
              log.error(messageOf(error));
            }
          }).catch(() => {}),
      )
    : undefined;
  return {
    gateway: gateway.url,
    build,
    get device() {
      return running?.device;
    },
    rebuild: (next?: AkanNativeConfig) =>
      task({ log: sink, signal: options.signal }, async () => {
        if (next) config = next;
        return launch();
      }),
    reload: () => task({ log: sink, signal: options.signal }, start),
    exited: Promise.race([gateway.exited, new Promise<number>((r) => void running?.exited.then(r, () => r(1)))]),
    stop: async () => {
      watcher?.close();
      running?.stop();
      await Promise.race([running?.exited.catch(() => 0), Bun.sleep(3000)]);
      gateway.stop();
    },
  };
}

function swapDesktopWeb(os: DesktopOs, artifact: string, next: BuildContext): void {
  const target = join(resourcesOf(os, artifact), "app");
  rmSync(target, { recursive: true, force: true });
  mkdirSync(target, { recursive: true });
  cpSync(next.webDir, target, { recursive: true });
  writeFileSync(join(target, "index.html"), next.html);
}

export async function liveSession(options: DevOptions, warnings: string[]): Promise<LiveDevSession> {
  if (options.upstream) throw new AkanNativeError("INTERNAL", "upstream is a dev gateway's: it needs hmr");
  const { platform } = options;
  const mode = options.mode ?? "development";
  const desktop = platform === "macos" || platform === "windows" || platform === "linux" ? platform : null;
  const env = platform === "web" ? (options.runtimeEnv ?? {}) : { ...options.runtimeEnv, AKAN_NATIVE_DEV_WATCH: "1" };
  const reload = new LiveReload();
  let url: string | undefined;
  let config = options.config;
  let device: string | undefined;
  let state: { ctx: BuildContext; artifact: string };
  let running: Launched | undefined;
  let ended!: (code: number) => void;
  const exited = new Promise<number>((resolve) => (ended = resolve));

  const launch = async (rebuild: boolean): Promise<{ result: BuildResult; webDir: string }> => {
    device = await selectDevice(platform, options.device);
    const { ctx, artifact, result } = await buildIn(
      { ...options, config, ...(rebuild ? { skipWebBuild: false } : {}) },
      "debug",
      mode,
      warnings,
      {
        ...buildTargets(options),
        ...(await iosTargets(platform, device, options.ios)),
        ...(options.startPath ? { startPath: options.startPath } : {}),
      },
    );
    refreshEnvTypes(options, ctx.project);
    options.onBuilt?.(result);
    state = { ctx, artifact };
    const opts = { env, headless: options.headless ?? false, onLine: options.onLine ?? (() => {}) };
    let launched: Launched;
    try {
      launched =
        platform === "web"
          ? await launchWeb(ctx, artifact, {
              ...opts,
              headless: false,
              port: options.port ?? 4173,
              liveReload: reload,
              onReady: (ready) => {
                url = ready;
              },
            })
          : await PLATFORM_TARGETS[platform].launch(ctx, artifact, { ...opts, ...(device ? { device } : {}) } as never);
    } catch (error) {
      throw toAkanNativeError(error, "DEVICE_FAILED");
    }
    running = launched;
    const endedAlone = (code: number) => {
      if (running === launched) ended(code);
    };
    launched.exited.then(endedAlone, () => endedAlone(1));
    return { result, webDir: ctx.webDir };
  };

  const update = async (next?: AkanNativeConfig): Promise<void> => {
    if (next) config = next;
    if (platform !== "web" && !desktop) {
      const previous = running;
      running = undefined;
      previous?.stop();
      await previous?.exited.catch(() => 0);
      await launch(true);
      return;
    }
    const project = next ? projectOf(options, next) : state.ctx.project;
    const ctx = await prepare(project, platform, {
      mode,
      profile: "debug",
      skipWebBuild: false,
      outDir: state.ctx.outDir,
      envFiles: options.envFiles,
      env: options.env,
    });
    refreshEnvTypes(options, ctx.project);
    if (desktop) swapDesktopWeb(desktop, state.artifact, ctx);
    else {
      await buildWeb(ctx);
      reload.reload();
    }
    state.ctx = ctx;
  };

  const { result: build, webDir } = await launch(false);
  const sink = options.log;
  const watcher = options.watch
    ? watchApp(
        resolve(options.appDir),
        true,
        // The SPA build writes web.dir: watching it would loop.
        (rel, path) => !(IGNORED.test(rel) || path === webDir || path.startsWith(webDir + sep)),
        (files) =>
          task({ log: sink, signal: options.signal }, async () => {
            log.step(`changed: ${files.slice(0, 3).join(", ")}${files.length > 3 ? ` +${files.length - 3}` : ""}`);
            const started = performance.now();
            try {
              const next =
                !desktop && platform !== "web" && options.reloadConfig ? await options.reloadConfig() : undefined;
              await update(next);
              log.ok(`updated in ${Math.round(performance.now() - started)} ms`);
            } catch (error) {
              log.error(messageOf(error));
            }
          }).catch(() => {}),
      )
    : undefined;
  return {
    ...(url ? { url } : {}),
    build,
    get device() {
      return running?.device;
    },
    update: (next?: AkanNativeConfig) => task({ log: sink, signal: options.signal }, () => update(next)),
    exited,
    stop: async () => {
      watcher?.close();
      const last = running;
      running = undefined;
      last?.stop();
      ended(0);
    },
  };
}
