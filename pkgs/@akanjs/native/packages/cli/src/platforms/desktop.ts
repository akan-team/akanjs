// What the desktop targets (macOS, Windows, Linux) share (docs/architecture.md §3.3, §8): the Rust
// cdylib with TAO and WRY, one Bun executable with the main thread entry and the plugin host
// Worker, and the resources every desktop app reads at startup.
//
//   resources/app/              index.html (+ init script tag) and static files
//   resources/boot.json         platform, plugins, app info
//   resources/env.runtime.json  replaceable runtime env (ENV-4)
//   resources/shell.json        window and shell settings for main.ts and the plugin host
//   resources/server/           desktop.server.dir, when the app carries a server (packages/desktop/src/server.ts)
//   resources/server.json       its entry and env
//   resources/bin/              desktop.bin: executables put first on the app's PATH (packages/desktop/src/host.ts)
//   resources/server.bunfig.toml  empty: the server's Bun reads it instead of a bunfig.toml in its data folder
//
// Where each OS puts the executable, the library and the resources: macos.ts, windows.ts, linux.ts
// (and packages/desktop/src/ffi.ts resolvePaths, which must agree).

import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { type AkanNativeBoot, type AppInfo, type DesktopOs, NOT_IN_A_PACKAGE } from "../../../core/src/boot.ts";
import { addonReport } from "../lib/addons.ts";
import { SINGLE_INSTANCE, SINGLE_INSTANCE_WARNINGS, singleInstanceNeeds } from "../lib/app-plugins.ts";
import { desktopEntry } from "../lib/desktopentry.ts";
import { assertDesktopTools, cargoPath } from "../lib/desktopTools.ts";
import { documentTypes } from "../lib/documents.ts";
import { exec, execOrThrow } from "../lib/exec.ts";
import { sha, treeParts } from "../lib/fingerprint.ts";
import { type Launched, type LaunchOptions, pipeLines, printLine } from "../lib/launch.ts";
import { CliError, dim, log } from "../lib/log.ts";
import { desktopModuleProblems, pluginFile } from "../lib/native-plugins.ts";
import { writeAppPayload } from "../lib/payload.ts";
import type { BuildContext } from "../lib/prepare.ts";
import { PACKAGE_ROOT } from "../lib/root.ts";
import { builtShortcuts, desktopShortcuts } from "../lib/shortcuts.ts";
import { copyDesktopSounds } from "../lib/sounds.ts";
import { SHELL_SYMBOL_ARGS } from "../lib/symbols.ts";
import { akanNativeHome, rustToolchainFileVersion } from "../lib/toolchains.ts";
import { type DesktopArch, hostArch } from "../lib/updates.ts";
import { processesOf } from "./macosLaunch.ts";

export const NATIVE_DIR = join(PACKAGE_ROOT, "native", "desktop");
const DESKTOP_PKG = join(PACKAGE_ROOT, "packages", "desktop", "src");

const LABEL: Record<DesktopOs, string> = { macos: "macOS", windows: "Windows", linux: "Linux" };
/** The cdylib cargo builds, per OS. */
export const NATIVE_LIB: Record<DesktopOs, string> = {
  macos: "libakan_native_desktop.dylib",
  windows: "akan_native_desktop.dll",
  linux: "libakan_native_desktop.so",
};

export function hostDesktopOs(platform = process.platform): DesktopOs | null {
  return platform === "darwin" ? "macos" : platform === "win32" ? "windows" : platform === "linux" ? "linux" : null;
}

/** Desktop apps are built on their own OS: the webview SDKs and native toolchains live there. */
export function requireHost(os: DesktopOs): void {
  if (hostDesktopOs() === os) return;
  const hint =
    os === "linux"
      ? "; from a Mac, run the build in the Linux container: bun scripts/vm/linux.ts bun run akan-native build linux"
      : os === "windows"
        ? "; from a Mac, use a Windows VM (docs/testing-windows-linux.md)"
        : "";
  throw new CliError(`${LABEL[os]} apps can only be built on ${LABEL[os]}${hint}`);
}

/** The resources folder inside a built desktop app (what the build returned). */
export function resourcesOf(os: DesktopOs, artifact: string): string {
  return os === "macos" ? join(artifact, "Contents", "Resources") : join(artifact, "resources");
}

const cargoEnv = (): Record<string, string> => ({ PATH: cargoPath() });

/** RUSTFLAGS per OS. Changing them rebuilds everything, so they stay fixed per OS. */
const RUSTFLAGS: Record<DesktopOs, string> = {
  // @rpath install name: no build-machine path ends up in the binary. We dlopen by absolute path anyway.
  macos: "-C link-arg=-Wl,-install_name,@rpath/libakan_native_desktop.dylib",
  // The C runtime linked in: the DLL then needs no Visual C++ Redistributable on the user's PC
  // (Tauri does the same for its executables, tauri-build static_vcruntime).
  windows: "-C target-feature=+crt-static",
  linux: "",
};

const ARCH: Record<string, string> = { arm64: "aarch64", x64: "x86_64" };
const TRIPLE_OS: Record<DesktopOs, string> = {
  macos: "apple-darwin",
  windows: "pc-windows-msvc",
  linux: "unknown-linux-gnu",
};

/**
 * The target the library must be built for: the app's CPU, which can differ from rustc's host (an x64 app built on
 * an ARM64 Mac, or x64 Bun on an ARM64 PC under emulation). Null when it is rustc's host, so the usual
 * target/<profile> folder is used.
 */
async function libraryTarget(os: DesktopOs, arch: DesktopArch): Promise<string | null> {
  const wanted = `${ARCH[arch] ?? arch}-${TRIPLE_OS[os]}`;
  const verbose = await exec(["rustc", "-vV"], { cwd: NATIVE_DIR, env: cargoEnv(), echo: false });
  const host = /^host: (\S+)/m.exec(verbose.stdout)?.[1];
  return host && host !== wanted ? wanted : null;
}

/**
 * Cargo's output folder: CARGO_TARGET_DIR, else a cache under the akan-native home keyed by the
 * source folder. Never inside native/desktop (gigabytes that a vendored or copied package would
 * carry along, and a read-only install could not hold).
 */
export function cargoTargetDir(): string {
  if (process.env.CARGO_TARGET_DIR) return process.env.CARGO_TARGET_DIR;
  const key = createHash("sha256").update(NATIVE_DIR).digest("hex").slice(0, 12);
  return join(akanNativeHome(), "cache", "desktop-target", key);
}

/** The paths and contents of the shell's sources. */
export function shellSourceDigest(dir = NATIVE_DIR): string {
  return sha(treeParts(dir, "", ["target"])).slice(0, 16);
}

/** rustup fetches the pinned Rust at the first command that asks for it, and says nothing for as long as that takes. */
async function fetchPinnedRust(): Promise<void> {
  const pinned = rustToolchainFileVersion();
  const env = cargoEnv();
  if (!pinned || process.env.RUSTUP_TOOLCHAIN || !Bun.which("rustup", env)) return;
  //? `rustup toolchain list` is no plain question: without its default toolchain it installs that first.
  const toolchains = join(process.env.RUSTUP_HOME ?? join(homedir(), ".rustup"), "toolchains");
  if (existsSync(toolchains) && readdirSync(toolchains).some((name) => name.startsWith(`${pinned}-`))) return;
  log.step(`rustup: installing Rust ${pinned}, which the desktop shell is pinned to`);
  await execOrThrow(["rustup", "toolchain", "install", pinned, "--profile", "minimal"], { env, inherit: true });
}

/** Builds (incrementally) the Rust cdylib and returns its path. */
export async function buildNativeLibrary(os: DesktopOs, release: boolean, arch = hostArch()): Promise<string> {
  assertDesktopTools(os, { cross: arch !== hostArch() });
  await fetchPinnedRust();
  const first = existsSync(join(cargoTargetDir(), release ? "release" : "debug"))
    ? ""
    : ", a few minutes the first time";
  log.step(`native: cargo build (TAO + WRY)${arch === hostArch() ? "" : ` for ${arch}`}${first}`);
  const target = await libraryTarget(os, arch);
  // --locked: the crates are the ones Cargo.lock pins (checked in); a build never resolves new versions.
  const args = ["cargo", "rustc", "--lib", "--locked", "--manifest-path", join(NATIVE_DIR, "Cargo.toml"), "--quiet"];
  if (release) args.push("--release");
  if (target) {
    log.info(dim(`for ${target}; if its standard library is missing: rustup target add ${target}`));
    args.push("--target", target);
  }
  //? npm gives every packaged file one fixed mtime, so after an upgrade cargo finds the previous release's build fresh,
  //? and a build script's own rerun checks come from that old build. `cargo rustc` args are part of the fingerprint.
  args.push("--", "--cfg", `akan_native_shell="${shellSourceDigest()}"`, ...(release ? SHELL_SYMBOL_ARGS[os] : []));
  await execOrThrow(args, {
    // rustup picks the toolchain from native/desktop/rust-toolchain.toml by working directory (CLI-10).
    cwd: NATIVE_DIR,
    env: { ...cargoEnv(), RUSTFLAGS: RUSTFLAGS[os], CARGO_TARGET_DIR: cargoTargetDir() },
    inherit: true,
  });
  const lib = join(cargoTargetDir(), ...(target ? [target] : []), release ? "release" : "debug", NATIVE_LIB[os]);
  if (!existsSync(lib)) throw new CliError(`cargo finished but ${lib} is missing`);
  return lib;
}

/** Writes the generated entry points that `bun build --compile` bundles into one executable. */
function writeEntries(ctx: BuildContext, genDir: string): { main: string; host: string } {
  mkdirSync(genDir, { recursive: true });
  const modules = ctx.project.plugins.flatMap((plugin) => {
    const desktop = desktopEntry(plugin.manifest, ctx.platform as DesktopOs);
    if (!desktop || desktop === "web") return [];
    return [pluginFile(plugin, typeof desktop === "string" ? desktop : desktop.module, "desktop module")];
  });
  const host = join(genDir, "host-entry.ts");
  writeFileSync(
    host,
    `// Generated by akan-native build. Do not edit.
import { startHost } from ${JSON.stringify(join(DESKTOP_PKG, "host.ts"))};
${modules.map((m, i) => `import plugin${i} from ${JSON.stringify(m)};`).join("\n")}

startHost([${modules.map((_, i) => `plugin${i}`).join(", ")}]);
`,
  );
  const main = join(genDir, "main-entry.ts");
  writeFileSync(
    main,
    `// Generated by akan-native build. Do not edit.
import { startMain } from ${JSON.stringify(join(DESKTOP_PKG, "main.ts"))};

// The Worker entry must be passed to \`bun build --compile\` as a second entry point,
// and referenced relative to this file so the compiled executable finds it.
startMain(new URL("./host-entry.ts", import.meta.url).href);
`,
  );
  return { main, host };
}

/**
 * The app never reads a .env or bunfig.toml from the folder it is started in: Bun's standalone
 * executables do by default, which would let a file next to the app set its environment and
 * runtime options.
 */
export const COMPILE_FLAGS = ["--no-compile-autoload-dotenv", "--no-compile-autoload-bunfig"];

/** The CPU a desktop build makes code for. */
export function targetArch(ctx: Pick<BuildContext, "arch">): DesktopArch {
  return ctx.arch ?? hostArch();
}

const BUN_OS: Record<DesktopOs, string> = { macos: "darwin", windows: "windows", linux: "linux" };

/**
 * bun build --compile of the main thread entry and the plugin host Worker into `outfile`, for the build's CPU: another
 * CPU's Bun is a cross-compilation target Bun downloads once.
 */
export async function compileExecutable(ctx: BuildContext, outfile: string, extra: string[] = []): Promise<void> {
  const arch = targetArch(ctx);
  const problems = (await Promise.all(ctx.project.plugins.map(desktopModuleProblems))).flat();
  if (problems.length)
    throw new CliError(`desktop plugin modules do not match their manifests:\n  - ${problems.join("\n  - ")}`);
  log.step("bundle: bun build --compile");
  const entries = writeEntries(ctx, join(ctx.outDir, "gen"));
  await execOrThrow(
    [
      process.execPath,
      "build",
      "--compile",
      ...COMPILE_FLAGS,
      entries.main,
      entries.host,
      "--outfile",
      outfile,
      ...(ctx.dev ? [] : ["--minify"]),
      ...(arch === hostArch() ? [] : [`--target=bun-${BUN_OS[ctx.platform as DesktopOs]}-${arch}`]),
      ...extra,
    ],
    {
      cwd: ctx.outDir,
    },
  );
}

/** The resources folder every desktop app reads (see the top of this file). */
export function writeDesktopResources(
  ctx: BuildContext,
  resources: string,
  os: DesktopOs,
  shellExtra: Record<string, unknown> = {},
): void {
  const { config } = ctx.project;
  const server = config.desktop.server;
  const shortcuts = builtShortcuts(ctx.project);
  const unmet = ctx.project.plugins.some((p) => p.manifest.id === SINGLE_INSTANCE)
    ? []
    : singleInstanceNeeds({
        // Windows and Linux open a deep link or a file by starting the app again; macOS hands it to the running app (D6).
        deepLinkSchemes: os !== "macos" && config.deepLinks.schemes.length > 0,
        documents: os !== "macos" && !!config.incoming?.documents?.length,
        shortcuts: os !== "macos" && ctx.project.plugins.some((p) => p.manifest.id === "shortcuts"),
        desktopServer: !!server,
      });
  if (unmet.includes("deepLinks")) log.warn(SINGLE_INSTANCE_WARNINGS.deepLinks(LABEL[os]));
  if (unmet.includes("documents")) log.warn(SINGLE_INSTANCE_WARNINGS.documents(LABEL[os]));
  if (unmet.includes("shortcuts")) log.warn(SINGLE_INSTANCE_WARNINGS.shortcuts(LABEL[os]));
  writeAppPayload(ctx, os, { root: resources, data: resources });
  if (server) {
    if (unmet.includes("desktopServer")) log.warn(SINGLE_INSTANCE_WARNINGS.desktopServer());
    const addons = addonReport(server.dir, os, targetArch(ctx));
    for (const warning of addons.warnings) log.warn(warning);
    if (addons.problems.length)
      throw new CliError(
        `the server's native addons would not load on a user's computer:\n  - ${addons.problems.join("\n  - ")}`,
      );
    cpSync(server.dir, join(resources, "server"), { recursive: true, verbatimSymlinks: true });
    const { entry, env, restart, watchdog } = server;
    writeFileSync(join(resources, "server.json"), JSON.stringify({ entry, env, restart, watchdog }));
    writeFileSync(join(resources, "server.bunfig.toml"), "");
  }
  copyDesktopSounds(config, ctx.project.appDir, resources, os);
  if (config.desktop.bin)
    cpSync(config.desktop.bin, join(resources, "bin"), { recursive: true, verbatimSymlinks: true });
  writeFileSync(
    join(resources, "shell.json"),
    JSON.stringify({
      title: config.app.name,
      backgroundColor: config.shell.backgroundColor,
      backgroundColorDark: config.shell.backgroundColorDark,
      devtools: ctx.dev || config.shell.devtools,
      quitOnLastWindowClosed: config.desktop.quitOnLastWindowClosed,
      recovery: config.desktop.recovery,
      screenCapture: config.desktop.screenCapture,
      location:
        config.permissions.location !== undefined || ctx.project.plugins.some((p) => p.manifest.id === "geolocation"),
      fullscreen: config.desktop.window.fullscreen,
      skipTaskbar: config.desktop.window.skipTaskbar,
      frameless: config.desktop.window.frameless,
      // Windows and Linux register them at startup (packages/desktop/src/deeplinks.ts); macOS has Info.plist.
      deepLinks: config.deepLinks.schemes,
      localServices: config.localNetwork?.services,
      ...(config.incoming?.documents ? { fileTypes: documentTypes(config.incoming.documents) } : {}),
      ...(shortcuts.length ? { shortcuts: desktopShortcuts(shortcuts, config.app.locales) } : {}),
      // L0: schemes the app adds to what links and the opener may hand to the OS.
      externalSchemes: config.security?.shell?.externalSchemes ?? [],
      serverOrigins: config.desktop.serverOrigins,
      // akan-native dev --hmr: pages come from the dev gateway (lib/hmr.ts). Never in release builds.
      ...(ctx.dev && ctx.devServer ? { devServer: ctx.devServer } : {}),
      ...(ctx.dev && ctx.devServer && ctx.startPath ? { startPath: ctx.startPath } : {}),
      ...shellExtra,
    }),
  );
}

/**
 * Tells an app inside a package that the next package updates it: no other install of the same build carries the field.
 * Its page finds the calls that would replace the app unsupported.
 */
export const markPackaged = (bootFile: string, packagedAs: NonNullable<AppInfo["packagedAs"]>): void =>
  markReplacedByOthers(bootFile, { packagedAs });

/** The same for an app in the App Sandbox, which may not write beside itself. */
export const markSandboxed = (bootFile: string): void => markReplacedByOthers(bootFile, { sandboxed: true });

/**
 * What the page of a Mac app without a provisioning profile finds unsupported: the Keychain keeps a guarded secret only
 * for an app whose id a profile vouches for.
 */
const NEEDS_A_PROFILE: Readonly<Record<string, readonly string[]>> = { "secure-storage": ["setLocked", "getLocked"] };

export function markWithoutProfile(bootFile: string): void {
  const boot = JSON.parse(readFileSync(bootFile, "utf8")) as Pick<AkanNativeBoot, "plugins">;
  for (const [id, methods] of Object.entries(NEEDS_A_PROFILE)) {
    const decl = boot.plugins[id];
    if (typeof decl === "object")
      boot.plugins[id] = { ...decl, methods: decl.methods.filter((method) => !methods.includes(method)) };
  }
  writeFileSync(bootFile, JSON.stringify(boot));
}

function markReplacedByOthers(bootFile: string, mark: Pick<AppInfo, "packagedAs" | "sandboxed">): void {
  const { app, plugins, ...boot } = JSON.parse(readFileSync(bootFile, "utf8")) as Pick<AkanNativeBoot, "plugins"> & {
    app: AppInfo;
  };
  const { updates } = plugins;
  if (typeof updates === "object")
    plugins.updates = { ...updates, methods: updates.methods.filter((method) => !NOT_IN_A_PACKAGE.includes(method)) };
  writeFileSync(bootFile, JSON.stringify({ ...boot, app: { ...app, ...mark }, plugins }));
}

/**
 * Starts a desktop executable directly, so native logs and the page console reach the CLI (WV-3).
 * stop() asks the app to quit through its lifecycle (the onQuit hooks run): SIGTERM on macOS and
 * Linux; on Windows, which has no such signal, a "quit" line on the app's stdin (lib.rs
 * stdin_quit), then TerminateProcess if it is still running after 6 s.
 */
export function launchExecutable(exe: string, opts: LaunchOptions): Launched {
  const windows = process.platform === "win32";
  const app = windows ? null : processesOf(exe);
  const proc = Bun.spawn([exe], {
    env: {
      ...process.env,
      ...opts.env,
      ...(opts.headless ? { AKAN_NATIVE_ACTIVATION: "prohibited" } : {}),
      ...(windows ? { AKAN_NATIVE_QUIT_ON_STDIN: "1" } : {}),
    },
    stdin: windows ? "pipe" : "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const onLine = opts.onLine ?? printLine;
  const logs = Promise.all([pipeLines(proc.stdout, onLine), pipeLines(proc.stderr, onLine)]);
  return {
    exited: proc.exited.then(async (code) => {
      await logs;
      return code;
    }),
    stop: () => {
      //? One that started itself again is no child of this process.
      if (app) return proc.exitCode === null && proc.signalCode === null ? proc.kill("SIGTERM") : app.quit();
      try {
        const stdin = proc.stdin as import("bun").FileSink;
        stdin.write("quit\n");
        stdin.flush();
      } catch {}
      setTimeout(() => proc.kill(), 6000).unref();
    },
  };
}

/** Folder size for the build summary. */
export async function folderSize(path: string): Promise<string | null> {
  if (process.platform === "win32") return null;
  const size = await exec(["du", "-sh", path], { echo: false });
  return size.code === 0 ? size.stdout.split("\t")[0]! : null;
}
