import path from "node:path";
import type { AkanRouteConfig, NativeEnv } from "akanjs";
import { toError } from "akanjs/common";
import type { AkanNativeConfig } from "akanjs/native/config";
import type { App } from "../command";
import { Executor } from "../executors";
import { type DesktopArch, DesktopBin } from "./desktopBin";
import { DesktopRelease } from "./desktopRelease";
import type { DesktopServerBundle } from "./desktopServerStage";
import {
  type DesktopPlatform,
  type MobilePlatform,
  type NativePlatform,
  type ResolvedMobileTarget,
  targetHtmlFilename,
} from "./mobileTarget";
import { NativeApi, type NativeBuildApiModule } from "./nativeApi";
import { NativeAppLine, type NativeAppLineRead } from "./nativeAppLine";
import { NativeConfig } from "./nativeConfig";
import { NativePluginFolders } from "./nativePluginFolders";
import { NativePublicEnv, type PublicEnv } from "./nativePublicEnv";
import { type NativeServer, NativeServerUrl } from "./nativeServerUrl";
import { NativeWebDir } from "./nativeWebDir";
import { ServerBundleSecrets } from "./serverBundleSecrets";
import { type DesktopUpdatePack, type NativeUpdatePack, UpdatePackFolder } from "./updatePackFolder";
import { WebOnlyFiles } from "./webOnlyFiles";

type TaskOptions = Parameters<NativeBuildApiModule["build"]>[0];
type DeviceSelector = NonNullable<Parameters<NativeBuildApiModule["run"]>[0]["device"]>;
type ReleaseOptions = Parameters<NativeBuildApiModule["release"]>[0];
type AndroidSigning = Extract<ReleaseOptions, { platform: "android" }>["signing"];
type ReleaseRevocation = Pick<Parameters<NativeBuildApiModule["checkPublishUpdate"]>[0], "revoke" | "resetSequence">;

export interface NativeRunOptions {
  device?: DeviceSelector;
  /** Narrows the iPhone signing to one Apple team. */
  teamId?: string;
}

interface NativeDevBoot {
  steps: string[];
  lines: NativeAppLineRead[];
}

export interface NativeBuildOptions {
  profile?: "debug" | "release";
  /** The server a desktop app carries (the target's `desktop.server`), staged by DesktopServerStage. */
  server?: DesktopServerBundle;
  /** What a person downloads beside the app: a Windows NSIS setup program, a macOS dmg, a Linux AppImage and tar.gz. */
  installer?: boolean;
  /** Linux: a package for Debian and Ubuntu, which their package manager updates; its `updates` plugin asks no server. */
  packageAs?: "deb";
  /** The CPU the desktop app runs on, of the same OS; a macOS app is arm64 only. Default this computer's. */
  arch?: DesktopArch;
  /** Sign with the identity AKAN_NATIVE_MACOS_* / AKAN_NATIVE_WINDOWS_* names; the env alone signs nothing. */
  sign?: boolean;
  /** macOS: upload the signed app to Apple's notary service. */
  notarize?: boolean;
}

export interface NativeDevOptions extends NativeRunOptions {
  /** The akan dev server the gateway proxies. */
  upstream: string;
  lang: string;
}

/** One native target of an app on the native runtime (a phone, or this computer as a desktop app): where it builds,
 * what it ships, and the calls into the API. */
export class NativeApp {
  readonly targetRoot: string;
  readonly web: NativeWebDir;
  //? A dev boot holds its steps and the app's first lines back: one line says it is up, all of it when it failed.
  #boot: NativeDevBoot | null = null;

  constructor(
    readonly app: App,
    readonly target: ResolvedMobileTarget,
    readonly env?: NativeEnv,
  ) {
    //* Outside `dist/apps/<app>`, which every `akan build` empties: a signed release waiting for upload lives here.
    this.targetRoot = path.join(app.workspace.workspaceRoot, "dist", "native", app.name, target.name);
    this.web = new NativeWebDir(path.join(this.targetRoot, "web"));
  }

  outDir(platform: NativePlatform) {
    return path.join(this.targetRoot, "build", platform);
  }

  //? Apart from the builds: a desktop build empties its folder first, which would take a release and its installer.
  devOutDir(platform: NativePlatform) {
    return path.join(this.targetRoot, "dev", platform);
  }

  /** Where the app starts on `platform`: its platform section's `indexPath`, else the target's. */
  indexPath(platform: NativePlatform) {
    const { config } = this.target;
    const section = platform === "ios" ? config.ios : platform === "android" ? config.android : config.desktop;
    return section?.indexPath ?? config.indexPath;
  }

  /** The web root, from the production build the native commands run first. */
  async assembleWeb(platform: NativePlatform) {
    const dist = this.app.dist.cwdPath;
    const env = this.env ?? ((await NativePublicEnv.inlined(this.app)).AKAN_PUBLIC_ENV as NativeEnv | undefined);
    const publicDir = path.join(dist, "public");
    const webOnly = new WebOnlyFiles((await this.app.getConfig()).assets.webOnly);
    const files = await this.web.assemble(
      { ...this.target.config, indexPath: this.indexPath(platform) },
      {
        html: path.join(dist, "csr", targetHtmlFilename(this.target.config)),
        publicDir,
        webOnly,
        fontsDir: path.join(dist, ".akan", "artifact", "fonts"),
        stylesDir: path.join(dist, ".akan", "artifact", "styles"),
      },
      NativeServerUrl.allowedOrigins({ ...this.target.config, name: this.target.name }, env ?? "debug"),
    );
    for (const glob of await webOnly.unmatchedIn(publicDir))
      this.app.logger.warn(`assets.webOnly "${glob}" names nothing under public/, so it keeps nothing out of the app`);
    return files;
  }

  /** Where a desktop build stages the executables it carries (akan.config.ts `bin`). */
  get binDir() {
    return path.join(this.targetRoot, "bin");
  }

  /** `stageBin: false` for a config nothing is built from (the update key's): staging downloads the `bin` sources. */
  async config({
    server,
    platform,
    stageBin = true,
    arch,
  }: {
    server?: DesktopServerBundle;
    platform: NativePlatform;
    stageBin?: boolean;
    arch?: DesktopArch;
  }) {
    const [appConfig, plugins, nativePlugins, publicEnv] = await Promise.all([
      this.app.getConfig(),
      this.app.collectPlugins(),
      NativePluginFolders.of(this.app),
      NativePublicEnv.inlined(this.app),
    ]);
    const desktop = platform === "macos" || platform === "windows" || platform === "linux";
    const carried = desktop && stageBin ? await new DesktopBin(this.app, appConfig).stage(this.binDir, arch) : [];
    const { url: serverUrl } = await this.#serverOf(appConfig.routes, publicEnv, server);
    return NativeConfig.build({
      appPath: this.app.cwdPath,
      target: this.target.config,
      webDir: this.web.dir,
      contributions: plugins.flatMap((plugin) => (plugin.native ? [plugin.native] : [])),
      locales: appConfig.i18n.locales,
      i18n: appConfig.i18n,
      env: this.env,
      platform,
      nativePlugins,
      //? The runtime env's address wins over the inlined one, so the CSP names the server the page calls.
      publicEnv: serverUrl ? { ...publicEnv, AKAN_PUBLIC_SERVER_URL: serverUrl } : publicEnv,
      ...(server ? { desktopServer: server } : {}),
      ...(carried.length ? { desktopBin: this.binDir } : {}),
    });
  }

  /** The API and the config it is about to build, refused here when the runtime would refuse it later. */
  async prepare(platform: NativePlatform, server?: DesktopServerBundle, arch?: DesktopArch) {
    const [api, { config, warnings }] = await Promise.all([
      NativeApi.load(this.app.cwdPath),
      this.config({ platform, ...(server ? { server } : {}), ...(arch ? { arch } : {}) }),
    ]);
    for (const warning of warnings) this.app.logger.warn(warning);
    this.#assertValid(api, config);
    return { api, config };
  }

  #assertValid(api: NativeBuildApiModule, config: AkanNativeConfig) {
    const problems = api.validateConfig(config, { appDir: this.app.cwdPath });
    if (problems.length)
      throw new Error(
        `Native target '${this.target.name}' makes an invalid native config:\n- ${problems.join("\n- ")}`,
      );
  }

  //? The app's own output: its console (mirrored by a dev build), the simulator log stream or logcat.
  #appLine = (line: string) => {
    const read = NativeAppLine.read(line, { verbose: Executor.verbose });
    if (this.#boot) this.#boot.lines.push(read);
    else this.app.logger[read.level](read.message);
  };

  //* `AKAN_PUBLIC_*` is already inlined into the CSR bundle, so the runtime reads no .env file of its own.
  #task(
    platform: NativePlatform,
    config: AkanNativeConfig,
    { outDir = this.outDir(platform), env = {} }: { outDir?: string; env?: Record<string, string> } = {},
  ): TaskOptions {
    return {
      appDir: this.app.cwdPath,
      config,
      platform,
      outDir,
      envFiles: false,
      env,
      skipWebBuild: true,
      log: (event) => {
        if (event.level === "error") this.app.logger.error(event.message);
        else if (event.level === "warn") this.app.logger.warn(event.message);
        else if (this.#boot) this.#boot.steps.push(event.message);
        else if (event.level === "tool") this.app.logger.verbose(event.message);
        else this.app.logger.info(event.message);
      },
    };
  }

  async server(server?: DesktopServerBundle): Promise<NativeServer> {
    const [appConfig, inlined] = await Promise.all([this.app.getConfig(), NativePublicEnv.inlined(this.app)]);
    return await this.#serverOf(appConfig.routes, inlined, server);
  }

  async #serverOf(routes: AkanRouteConfig[], inlined: PublicEnv, server?: DesktopServerBundle) {
    const env = this.env ?? (inlined.AKAN_PUBLIC_ENV as NativeEnv | undefined) ?? "debug";
    return NativeServerUrl.resolve({
      env,
      target: { ...this.target.config, name: this.target.name },
      routes,
      inlined,
      appName: this.app.name,
      devPort: env === "local" ? await this.app.getDevPort() : 0,
      carried: !!server,
    });
  }

  async #runtimeEnv(server?: DesktopServerBundle): Promise<Record<string, string>> {
    return NativeServerUrl.runtimeEnv(await this.server(server));
  }

  async build(
    platform: NativePlatform,
    {
      profile = "release",
      server,
      installer = false,
      packageAs,
      arch,
      sign = false,
      notarize = false,
    }: NativeBuildOptions = {},
  ) {
    NativeApp.#assertServerPlatform(platform, server);
    NativeApp.assertInstaller(platform, installer);
    NativeApp.assertPackage(platform, packageAs);
    await this.assembleWeb(platform);
    const publicEnv = await this.#publicEnv();
    const { api, config } = await this.prepare(platform, server, arch);
    if (profile === "release")
      for (const duty of NativeConfig.storeDuties(this.target.config, platform)) this.app.logger.info(duty);
    const distribution = await this.#distribution(api, platform, profile, { sign, notarize }, server);
    const calls = await this.server(server);
    return await this.#recorded(
      this.outDir(platform),
      publicEnv,
      calls,
      api.build({
        ...this.#task(platform, config, { env: NativeServerUrl.runtimeEnv(calls) }),
        profile,
        ...(arch ? { arch } : {}),
        ...(platform === "windows"
          ? { windows: { ...(installer ? { installer } : {}), ...distribution.windows } }
          : {}),
        ...(platform === "macos" ? { macos: { ...distribution.macos, ...(installer ? { dmg: true } : {}) } } : {}),
        ...(platform === "linux" && (installer || packageAs)
          ? { linux: { ...(installer ? { appImage: true } : {}), ...(packageAs ? { deb: true } : {}) } }
          : {}),
      }),
    );
  }

  async run(
    platform: NativePlatform,
    { device, teamId, profile = "debug", server }: NativeRunOptions & NativeBuildOptions = {},
  ) {
    NativeApp.#assertServerPlatform(platform, server);
    await this.assembleWeb(platform);
    const { api, config } = await this.prepare(platform, server);
    return await api.run({
      ...this.#task(platform, config, { env: await this.#runtimeEnv(server) }),
      profile,
      onLine: this.#appLine,
      ...(device ? { device } : {}),
      ...(platform === "ios" ? { ios: { signing: NativeApp.#iosSigning(api, teamId) } } : {}),
    });
  }

  //* The gateway serves the page, its HMR socket and its API calls on the app origin. The dev server's own port is
  //* reversed too: a browser the app hands off to (auth-session) opens it directly (baseEnv getServerOrigin).
  async dev(platform: NativePlatform, { upstream, lang, device, teamId }: NativeDevOptions) {
    const startedAt = performance.now();
    const boot: NativeDevBoot = { steps: [], lines: [] };
    this.#boot = boot;
    try {
      //? The runtime bundles an index.html it finds here as the dev build's page, and a release build leaves one.
      await this.web.clear();
      const [{ api, config }, { api: routes }] = await Promise.all([this.prepare(platform), this.app.getConfig()]);
      const session = await api.dev({
        ...this.#task(platform, config, { outDir: this.devOutDir(platform) }),
        upstream,
        hmrPath: "/_akan/hmr",
        //? A dev page calls its own origin (akanjs baseEnv), so the gateway relays the socket it opens for the API too.
        wsPaths: [`${routes.prefix}${routes.websocketPrefix}`],
        reversePorts: [Number(new URL(upstream).port)],
        onLine: this.#appLine,
        startPath: this.startPath(lang, platform),
        ...(device ? { device } : {}),
        ...(platform === "ios" ? { ios: { signing: NativeApp.#iosSigning(api, teamId) } } : {}),
      });
      this.#boot = null;
      this.app.logger.info(this.readyLine(platform, { upstream, device: session.device, startedAt }));
      for (const step of [...boot.steps, `pages through ${session.gateway}`]) this.app.logger.debug(step);
      for (const line of boot.lines) this.app.logger[line.level](line.message);
      return session;
    } catch (error) {
      this.#boot = null;
      for (const step of boot.steps) this.app.logger.info(step);
      for (const line of boot.lines) this.app.logger[line.level === "debug" ? "info" : line.level](line.message);
      throw error;
    }
  }

  /** What a dev boot that came up says, and all it says: `cmdc ios ready · iPhone 16 · http://localhost:8283 · 12.4s`. */
  readyLine(
    platform: NativePlatform,
    { upstream, device, startedAt }: { upstream: string; device?: { name: string }; startedAt: number },
  ) {
    const label = platform === "ios" || platform === "android" ? platform : "desktop";
    const target = this.target.name === "default" ? "" : `/${this.target.name}`;
    const seconds = ((performance.now() - startedAt) / 1000).toFixed(1);
    return [`${this.app.name}${target} ${label} ready`, ...(device ? [device.name] : []), upstream, `${seconds}s`].join(
      " · ",
    );
  }

  async releaseIos({ teamId, adHoc = false }: { teamId?: string; adHoc?: boolean } = {}) {
    await this.assembleWeb("ios");
    const publicEnv = await this.#publicEnv();
    const { api, config } = await this.prepare("ios");
    const calls = await this.server();
    return await this.#recorded(
      this.outDir("ios"),
      publicEnv,
      calls,
      api.release({
        ...this.#task("ios", config, { env: NativeServerUrl.runtimeEnv(calls) }),
        platform: "ios",
        signing: { ...NativeApp.#iosSigning(api, teamId), ...(adHoc ? { distribution: "ad-hoc" as const } : {}) },
      }),
    );
  }

  /** Where publishUpdate writes: upload this folder as the target's updates.url. */
  get updatesDir() {
    return path.join(this.targetRoot, "updates");
  }

  //? The channel falls back as publishUpdate's does, so a push with the flags of the publish finds what it wrote.
  async publishedRelease(platform: DesktopPlatform, { arch, channel }: { arch: DesktopArch; channel?: string | null }) {
    this.#assertUpdates();
    const [api, { config }] = await Promise.all([
      NativeApi.load(this.app.cwdPath),
      this.config({ platform, stageBin: false }),
    ]);
    const { updates } = config;
    const publicKeys = updates?.publicKeys ?? (updates?.publicKey ? [updates.publicKey] : []);
    if (!updates || !publicKeys.length) throw new Error(`Native target '${this.target.name}' has no updates key.`);
    const release = await DesktopRelease.read(this.updatesDir, {
      platform,
      arch,
      channel: channel ?? updates.channel ?? "production",
      appId: config.app.id,
      ...(updates.target ? { target: updates.target } : {}),
      publicKeys,
      revokedKeys: updates.revokedKeys ?? [],
      api,
    });
    return { release, url: updates.url, exeName: config.app.fileName ?? "" };
  }

  /** A signed release installed apps take through the updates plugin, from a release build of this bundle. */
  async publishUpdate(
    platform: NativePlatform,
    {
      channel,
      server,
      arch,
      sign = false,
      notarize = false,
      revoke,
      resetSequence,
    }: {
      channel?: string;
      server?: DesktopServerBundle;
      arch?: DesktopArch;
      sign?: boolean;
      notarize?: boolean;
    } & ReleaseRevocation = {},
  ) {
    NativeApp.#assertServerPlatform(platform, server);
    this.#assertUpdates();
    await this.assembleWeb(platform);
    const { api, config } = await this.prepare(platform, server, arch);
    //? The updater keeps the installed app's signature, so a release is signed as the downloaded app was.
    const distribution = await this.#distribution(api, platform, "release", { sign, notarize }, server);
    const calls = await this.server(server);
    const published = await api.publishUpdate({
      ...this.#task(platform, config, { env: this.#updateEnv(calls) }),
      platform,
      out: this.updatesDir,
      ...(channel ? { channel } : {}),
      ...(arch ? { arch } : {}),
      ...(distribution.macos ? { macos: distribution.macos } : {}),
      ...(distribution.windows ? { windows: distribution.windows } : {}),
      ...(revoke?.length ? { revoke } : {}),
      ...(resetSequence ? { resetSequence } : {}),
    });
    return { ...published, build: { ...published.build, server: calls } };
  }

  //? Beside the releases publishUpdate signs for the same OS and CPU: both name an archive by its hash, so one a pack
  //? wrote is the one a later publish or --previous finds.
  appPackDir(platform: DesktopPlatform, arch: DesktopArch = process.arch as DesktopArch) {
    return path.join(this.updatesDir, `${platform}-${arch}`);
  }

  /**
   * A desktop release this target's updates folder published, signed again as its channel's newest: the same archive
   * under a new sequence, so installs on a later build go back to it. Nothing is built.
   */
  async republishUpdate(
    platform: DesktopPlatform,
    {
      bundle,
      channel,
      arch,
      revoke,
      resetSequence,
    }: { bundle: string; channel?: string; arch?: DesktopArch } & ReleaseRevocation,
  ) {
    const { api, ...task } = await this.#keyHolderTask(platform);
    return await api.republishUpdate({
      ...task,
      platform,
      bundle,
      ...(channel ? { channel } : {}),
      ...(arch ? { arch } : {}),
      ...(revoke?.length ? { revoke } : {}),
      ...(resetSequence ? { resetSequence } : {}),
    });
  }

  async signAppPack(
    pack: DesktopUpdatePack,
    { channel, revoke, resetSequence }: { channel?: string } & ReleaseRevocation = {},
  ) {
    const { api, ...task } = await this.#keyHolderTask(pack.platform);
    return await api.signAppUpdate({
      ...task,
      pack: pack.out,
      ...(channel ? { channel } : {}),
      ...(revoke?.length ? { revoke } : {}),
      ...(resetSequence ? { resetSequence } : {}),
    });
  }

  async #keyHolderTask(platform: DesktopPlatform) {
    this.#assertUpdates();
    const [api, { config }] = await Promise.all([
      NativeApi.load(this.app.cwdPath),
      this.config({ platform, stageBin: false }),
    ]);
    this.#assertValid(api, config);
    return { api, appDir: this.app.cwdPath, config, out: this.updatesDir, log: this.#task(platform, config).log };
  }

  /**
   * An unsigned update of this target's desktop app: a release build as publishUpdate makes it, its archive and the
   * manifest template whoever holds the update key fills and signs, and the record `pack.json` keeps of it.
   */
  async packAppUpdate(
    platform: DesktopPlatform,
    {
      out,
      server,
      arch,
      sign = false,
      notarize = false,
      previous,
    }: {
      out?: string;
      server?: DesktopServerBundle;
      arch?: DesktopArch;
      sign?: boolean;
      notarize?: boolean;
      /** The archive of the release the channel has now, a path or a URL: the pack carries the delta from it. */
      previous?: string;
    } = {},
  ) {
    this.#assertUpdates();
    await this.assembleWeb(platform);
    const { api, config } = await this.prepare(platform, server, arch);
    const distribution = await this.#distribution(api, platform, "release", { sign, notarize }, server);
    const packed = await api.packAppUpdate({
      ...this.#task(platform, config, { env: await this.#runtimeEnv(server) }),
      platform,
      out: path.resolve(out ?? this.appPackDir(platform, arch)),
      ...(arch ? { arch } : {}),
      ...(distribution.macos ? { macos: distribution.macos } : {}),
      ...(distribution.windows ? { windows: distribution.windows } : {}),
      ...(previous ? { previous } : {}),
    });
    const { manifest } = packed;
    const { archive } = manifest;
    const [file] = manifest.files;
    if (!archive || !file || !manifest.arch || manifest.build === undefined)
      throw new Error(`The native build API packed no app archive for '${this.target.name}'.`);
    const [patch] = manifest.patches ?? [];
    const tool = (await Bun.file(path.join(import.meta.dir, "..", "package.json"))
      .json()
      .catch(() => null)) as { version?: string } | null;
    const pack: DesktopUpdatePack = {
      schema: 2,
      kind: "app",
      ...(tool?.version ? { cli: tool.version } : {}),
      builtAt: new Date().toISOString(),
      app: this.app.name,
      target: this.target.name,
      platform,
      arch: manifest.arch,
      env: this.env ?? "main",
      channel: config.updates?.channel ?? "production",
      appId: manifest.app,
      appVersion: manifest.version,
      build: manifest.build,
      server: manifest.server === true,
      signer: packed.signer,
      archive: {
        url: archive.url,
        tarSha256: archive.sha256,
        tarSize: file.size,
        gzSha256: archive.gzSha256,
        gzSize: archive.size,
      },
      ...(patch ? { patch } : {}),
      out: packed.out,
    };
    await UpdatePackFolder.write(pack);
    return { ...packed, pack };
  }

  //* Only what the command asked for is signed or uploaded. A release's server is searched for the workspace's secret
  //* values first, signed or not: an unsigned app is handed out too, and an update is published to every install. The
  //* one line naming the identity and the service comes right before the build.
  async #distribution(
    api: NativeBuildApiModule,
    platform: NativePlatform,
    profile: "debug" | "release",
    request: { sign: boolean; notarize: boolean },
    server: DesktopServerBundle | undefined,
  ) {
    const distribution = api.requestedDistribution(platform, profile, request);
    if (server && profile === "release") await this.#assertServerClean(server);
    if (!distribution.notice) {
      if (distribution.unused.length && (platform === "macos" || platform === "windows"))
        this.app.logger.info(`${distribution.unused.join(", ")} set: this build is not signed without --sign.`);
      return distribution;
    }
    this.app.logger.warn(distribution.notice);
    return distribution;
  }

  async #assertServerClean(server: DesktopServerBundle) {
    const unread = await new ServerBundleSecrets(this.app.workspace.workspaceRoot, this.app.cwdPath).assertClean(
      server.dir,
    );
    if (unread.length)
      throw new Error(
        `The server this app carries was not searched for the secret values of ${unread.join(", ")}, which could not be evaluated with no app env set, so the release stops here.`,
      );
  }

  /**
   * What publishing refuses once the release is built: no updates settings, an invalid config, no signing key or
   * another app's, a desktop release whose server presence is not its channel's previous release's, and a release whose
   * revocations no app would take.
   */
  async assertPublishable(
    platform: NativePlatform,
    {
      channel,
      server = false,
      arch,
      revoke,
      resetSequence,
    }: { channel?: string; server?: boolean; arch?: DesktopArch } & ReleaseRevocation = {},
  ) {
    this.#assertUpdates();
    const [api, { config }] = await Promise.all([
      NativeApi.load(this.app.cwdPath),
      this.config({ platform, stageBin: false }),
    ]);
    this.#assertValid(api, config);
    try {
      api.checkPublishUpdate({
        appDir: this.app.cwdPath,
        config,
        platform,
        out: this.updatesDir,
        server,
        ...(channel ? { channel } : {}),
        ...(arch ? { arch } : {}),
        ...(revoke?.length ? { revoke } : {}),
        ...(resetSequence ? { resetSequence } : {}),
      });
    } catch (error) {
      throw new Error(`Native target '${this.target.name}': ${toError(error).message}`, {
        cause: error,
      });
    }
  }

  #assertUpdates() {
    if (!this.target.config.updates)
      throw new Error(
        `Native target '${this.target.name}' has no updates: add native.updates: { url, publicKey } to akan.config.ts; \`akan update-keygen ${this.app.name}\` prints the key.`,
      );
  }

  /** The key update releases of this target's app id on `platform` are signed with: made once, then read. */
  async updateKeygen(platform: NativePlatform) {
    const [api, { config }] = await Promise.all([
      NativeApi.load(this.app.cwdPath),
      this.config({ platform, stageBin: false }),
    ]);
    return api.updateKeygen({ config });
  }

  async releaseAndroid({ formats = ["aab"] }: { formats?: ("aab" | "apk")[] } = {}) {
    const signing = NativeApp.androidSigning();
    await this.assembleWeb("android");
    const publicEnv = await this.#publicEnv();
    const { api, config } = await this.prepare("android");
    const calls = await this.server();
    return await this.#recorded(
      this.outDir("android"),
      publicEnv,
      calls,
      api.release({
        ...this.#task("android", config, { env: NativeServerUrl.runtimeEnv(calls) }),
        platform: "android",
        signing,
        formats,
      }),
    );
  }

  /** An unsigned OTA update of this target's web bundle for `platform`, and the record `pack.json` keeps of it. */
  async packUpdate(platform: MobilePlatform, { out }: { out?: string } = {}) {
    await this.assembleWeb(platform);
    const publicEnv = await this.#publicEnv();
    const { api, config } = await this.prepare(platform);
    if (!config.updates)
      throw new Error(
        `Native target '${this.target.name}' takes no updates: add native.updates: { url, publicKey } to akan.config.ts first.`,
      );
    const dir = path.resolve(out ?? path.join(this.updatesDir, platform));
    await UpdatePackFolder.clear(dir);
    //? An OTA update replaces env.runtime.json too, so a pack hands the page the address a store build would.
    const calls = await this.server();
    const packed = await this.#recorded(
      dir,
      publicEnv,
      calls,
      api.packUpdate({
        ...this.#task(platform, config, { env: this.#updateEnv(calls) }),
        platform,
        out: dir,
      }),
    );
    const channel = config.updates.channel ?? "production";
    const bundle = await UpdatePackFolder.readBundle(path.join(packed.out, UpdatePackFolder.bundleFile));
    const pack: NativeUpdatePack = {
      schema: 1,
      app: this.app.name,
      target: this.target.name,
      platform,
      env: this.env ?? "main",
      channel,
      appId: packed.manifest.app,
      appVersion: packed.manifest.version,
      nativeApi: packed.manifest.nativeApi ?? "",
      webHash: bundle.web.hash,
      ...(bundle.web.publicEnvHash ? { publicEnvHash: bundle.web.publicEnvHash } : {}),
      files: packed.manifest.files.length,
      size: packed.manifest.files.reduce((sum, file) => sum + file.size, 0),
      out: packed.out,
    };
    return { ...packed, channel, pack };
  }

  //? An installed binary keeps its own version, so the page it downloads carries the one its calls are to name.
  #updateEnv(calls: NativeServer) {
    const { version, buildNum } = this.target.config;
    return { ...NativeServerUrl.runtimeEnv(calls), PUBLIC_AKAN_APP_BUILD: `${version}+${buildNum}` };
  }

  //* Checked before anything is built or signed: a target with updates would ship a binary Akan Cloud cannot update.
  async #publicEnv() {
    const publicEnv = await NativePublicEnv.built(this.app);
    if (!publicEnv) return null;
    const problems = NativePublicEnv.problems(publicEnv);
    if (!problems.length) return publicEnv;
    const message = `The web build inlines public env an update cannot carry:\n- ${problems.join("\n- ")}`;
    if (this.target.config.updates) throw new Error(message);
    this.app.logger.warn(`${message}\nbundle.json records none, so no update can be checked against this build.`);
    return null;
  }

  //? After the build: the native CLI writes bundle.json, and a phone build with updates rewrites it once more.
  async #recorded<T extends object>(dir: string, publicEnv: PublicEnv | null, server: NativeServer, build: Promise<T>) {
    const result = { ...(await build), server };
    const file = path.join(dir, UpdatePackFolder.bundleFile);
    if ((!publicEnv && !server.url) || !(await Bun.file(file).exists())) return result;
    const bundle = await UpdatePackFolder.readBundle(file);
    const web = {
      ...bundle.web,
      ...(publicEnv ? { publicEnv, publicEnvHash: NativePublicEnv.hash(publicEnv) } : {}),
      ...(server.url ? { serverUrl: server.url } : {}),
    };
    await Bun.write(file, `${JSON.stringify({ ...bundle, web }, null, 2)}\n`);
    return result;
  }

  static async compareBundles(appDir: string, shipped: string, bundle: string) {
    return (await NativeApi.load(appDir)).compareBundles(shipped, bundle);
  }

  //? A Mac may hold several certificates of one team, which nothing but a name tells apart.
  static #iosSigning(api: NativeBuildApiModule, teamId: string | undefined) {
    return { ...api.iosSigningFromEnv(), ...(teamId ? { teamId } : {}) };
  }

  //* The names the Gradle build read, so a CI that already holds these secrets keeps working.
  static androidSigning(env: Record<string, string | undefined> = process.env): AndroidSigning {
    const keystore = env.MYAPP_RELEASE_STORE_FILE;
    const storePassword = env.MYAPP_RELEASE_STORE_PASSWORD;
    const alias = env.MYAPP_RELEASE_KEY_ALIAS;
    const keyPassword = env.MYAPP_RELEASE_KEY_PASSWORD;
    if (!keystore || !storePassword || !alias) {
      const missing = Object.entries({
        MYAPP_RELEASE_STORE_FILE: keystore,
        MYAPP_RELEASE_STORE_PASSWORD: storePassword,
        MYAPP_RELEASE_KEY_ALIAS: alias,
      }).flatMap(([key, value]) => (value ? [] : [key]));
      throw new Error(
        `An Android release is signed with the upload key; set ${missing.join(", ")} in the environment.`,
      );
    }
    return { keystore, storePassword, alias, ...(keyPassword ? { keyPassword } : {}) };
  }

  /** The first page of a dev build, the target's home as a release bundle opens it; the dev server answers the CSR
   * shell only for `?csr=true`, under a locale, and `akanMobileLang=device` has the page swap `lang` for the device's. */
  startPath(lang: string, platform: NativePlatform) {
    const basePath = this.target.config.basePath?.replace(/^\/+|\/+$/g, "");
    const indexPath = this.indexPath(platform);
    const [indexHref = "", hash = ""] = (indexPath ?? "").split("#");
    const [indexPathname = "", query = ""] = indexHref.split("?");
    const params = new URLSearchParams(query);
    params.set("csr", "true");
    params.set("akanMobileTarget", this.target.name);
    params.set("akanMobileLang", "device");
    if (basePath) params.set("akanMobileBasePath", basePath);
    if (indexPath) params.set("akanMobileIndexPath", indexPath);
    if (this.target.config.incoming) params.set("akanMobileIncomingPage", this.target.config.incoming.page);
    const home = [lang, basePath, indexPathname]
      .flatMap((part) => (part ?? "").split("/"))
      .filter((segment) => segment.length > 0);
    return `/${home.join("/")}?${params}${hash ? `#${hash}` : ""}`;
  }

  //* `installer` is what a person downloads: a setup program on Windows, a disk image on macOS, and on Linux an
  //* AppImage and a tar.gz whose install.sh installs the folder that updates itself.
  static assertInstaller(platform: NativePlatform, installer: boolean) {
    if (installer && (platform === "ios" || platform === "android"))
      throw new Error(`An installer is built for a desktop app (Windows, macOS, Linux), not for ${platform}.`);
  }

  static assertPackage(platform: NativePlatform, packageAs: NativeBuildOptions["packageAs"]) {
    if (packageAs && platform !== "linux")
      throw new Error(
        `--package ${packageAs} is built on Linux, for Debian and Ubuntu; this build is for ${platform}.`,
      );
  }

  //? A phone runs no Bun, so only a desktop app can carry the server.
  static #assertServerPlatform(platform: NativePlatform, server: DesktopServerBundle | undefined) {
    if (server && (platform === "ios" || platform === "android"))
      throw new Error(`Only a desktop app carries its server; ${platform} cannot run one.`);
  }

  //* A desktop app builds only on its own OS, so the platform is this computer's.
  static desktopPlatform(host: NodeJS.Platform = process.platform): DesktopPlatform {
    if (host === "darwin") return "macos";
    if (host === "win32") return "windows";
    if (host === "linux") return "linux";
    throw new Error(`A desktop app builds on macOS, Windows or Linux, not on ${host}.`);
  }

  static async devices(appDir: string, platform: MobilePlatform) {
    return await (await NativeApi.load(appDir)).devices({ platform });
  }

  static async doctor(appDir: string, platforms: NativePlatform[]) {
    return await (await NativeApi.load(appDir)).doctor({ platforms });
  }
}
