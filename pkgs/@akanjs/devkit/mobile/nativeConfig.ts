import { readFileSync } from "node:fs";
import path from "node:path";
import type {
  AkanNativeDmgConfig,
  AkanNativeTarget,
  AkanPluginNativeConfig,
  NativeBackground,
  NativeEnv,
  NativePermission,
} from "akanjs";
import type { BackgroundKind } from "akanjs/client";
import { type AkanI18nConfig, LocalePath, trimSlashes } from "akanjs/common";
import {
  type AkanNativeConfig,
  APP_BACKGROUND,
  appBackgroundSettings,
  appCsp,
  appPermissionSettings,
  appPlugins,
  type CapabilityPermission,
  CARRIED_SERVER,
  connectUrls,
  folderFileName,
  HEALTH_DUTIES,
  openSchemes,
} from "akanjs/native/config";
import type { DesktopServerBundle } from "./desktopServerStage";
import { type NativePlatform, resolveAppId } from "./mobileTarget";
import type { NativePluginFolder } from "./nativePluginFolders";
import { NativeServerUrl } from "./nativeServerUrl";

type ShortcutConfig = NonNullable<AkanNativeConfig["shortcuts"]>[number];

const DEBUG_SUFFIXES = { debugAppIdSuffix: ".debug", debugAppNameSuffix: " Dev" };

export interface NativeConfigInput {
  /** The app folder; every relative path in the target resolves against it. */
  appPath: string;
  target: AkanNativeTarget;
  /** The assembled web root the app loads. */
  webDir: string;
  /** What the app's and its libs' plugins declare. */
  contributions: AkanPluginNativeConfig[];
  locales: readonly string[];
  i18n?: Pick<AkanI18nConfig, "defaultLocale" | "localePrefix">;
  /** The backend the binary talks to; an updates channel left unnamed follows it. */
  env?: NativeEnv;
  platform: NativePlatform;
  /** A desktop build that carries its server (the target's `desktop.server`). */
  desktopServer?: DesktopServerBundle;
  /** The plugins in the app's and its libs' `native/` folders. */
  nativePlugins?: NativePluginFolder[];
  /** What the app's `background.ts` answers to. */
  backgroundHandlers?: BackgroundKind[];
  /** A desktop build's staged `bin` executables (DesktopBin). */
  desktopBin?: string;
  /** The `AKAN_PUBLIC_*` the web build inlined, derived keys included. */
  publicEnv?: Record<string, string>;
}

type DesktopBuildInput = Pick<NativeConfigInput, "env" | "publicEnv" | "desktopServer" | "desktopBin">;

export interface NativeConfigResult {
  config: AkanNativeConfig;
  warnings: string[];
}

type AppPolicy = Parameters<typeof connectUrls>[0];
type NativeIos = NonNullable<NonNullable<AkanNativeConfig["native"]>["ios"]>;

export class NativeConfig {
  //? Also bounds the links the shell hands to the OS; on mobile, openExternalUrl sends http(s) to the browser plugin.
  static readonly defaultOpenUrls: readonly string[] = ["https://*:*", "mailto:*", "tel:*"];
  /** What the page asks the user for before the app may go on with it behind others. */
  static readonly #permissionOf: readonly (readonly [NativeBackground, NativePermission])[] = [
    ["bluetooth", "bluetooth"],
    ["location", "location"],
    ["places", "location"],
    ["recording", "microphone"],
  ];
  //? A carried server's port is known at launch only.
  static readonly #carriedServer = "http://127.0.0.1:*";
  static readonly #alwaysText = "NSLocationAlwaysAndWhenInUseUsageDescription";
  static readonly #handlerNeeds: Record<BackgroundKind, readonly [plugin: string, setting: string]> = {
    push: ["push", '`native.permissions: ["push"]`'],
    transfer: ["transfers", '`native.background: ["transfers"]`'],
    positions: ["track", '`native.background: ["location"]`'],
    place: ["places", '`native.background: ["places"]`'],
    device: ["bluetooth-background", '`native.background: ["bluetooth"]`'],
    schedule: ["schedule", '`native.background: ["schedule"]`'],
  };
  static build({
    appPath,
    target,
    webDir,
    contributions,
    locales,
    i18n,
    env,
    platform,
    desktopServer,
    nativePlugins = [],
    backgroundHandlers,
    desktopBin,
    publicEnv = {},
  }: NativeConfigInput): NativeConfigResult {
    const granted = appPermissionSettings({
      permissions: target.permissions ?? [],
      contributions,
      appName: target.appName,
    });
    const warnings = [...granted.warnings];
    const background = appBackgroundSettings(NativeConfig.#background(target));
    const abs = (relative: string) => path.resolve(appPath, relative);
    const updates = NativeConfig.#updates(target, env);
    const folders = new Set(nativePlugins.map((plugin) => path.resolve(plugin.dir)));
    const folderIds = new Set(nativePlugins.map((plugin) => plugin.id));
    //? A `native/<id>` folder ships by itself; listed again, by path or by id, it would reach the runtime twice.
    const listed = (target.plugins ?? []).filter((spec) =>
      NativeConfig.#isId(spec) ? !folderIds.has(spec) : !folders.has(path.resolve(appPath, spec)),
    );
    const plugins = appPlugins(
      {
        deepLinkSchemes: !!target.deepLinks?.schemes?.length,
        desktopServer: !!desktopServer,
        updates: !!updates,
        widgets: !!(target.widgets?.kinds?.length || target.widgets?.controls?.length),
        liveActivities: !!target.widgets?.liveActivities,
        localNetwork: !!(target.localNetwork?.access || target.localNetwork?.services?.length),
        health: !!target.health,
        incoming: !!target.incoming,
        documents: !!target.incoming?.documents?.length,
        shortcuts: !!target.shortcuts?.length || listed.includes("shortcuts"),
      },
      granted.plugins,
      [
        ...background.plugins,
        ...(backgroundHandlers ? ["account", "background"] : []),
        ...listed,
        ...nativePlugins.map((plugin) => plugin.dir),
      ],
    );
    const pluginIds = plugins.map(
      (spec) => nativePlugins.find((plugin) => plugin.dir === spec)?.id ?? NativeConfig.#pluginId(appPath, spec),
    );
    for (const handler of backgroundHandlers ?? []) {
      const [plugin, setting] = NativeConfig.#handlerNeeds[handler];
      if (!pluginIds.includes(plugin))
        warnings.push(`background.ts has a \`${handler}\` handler, which nothing calls without ${setting}`);
    }
    const { usageDescriptions, permissions: webPermissions } = granted;
    const ios = NativeConfig.#compact<NativeIos>({
      infoPlist: NativeConfig.#withBackgroundModes(
        { ...granted.infoPlist, ...target.ios?.infoPlist },
        background.backgroundModes,
      ),
      entitlements: { ...granted.entitlements, ...target.ios?.entitlements },
    });
    const manifest = [...granted.androidManifest, ...(target.android?.manifest ?? [])];
    const android = NativeConfig.#compact({
      manifest,
      application: target.android?.application ?? [],
      activity: target.android?.activity ?? [],
    });
    const resources = [
      ...Object.entries(target.ios?.files ?? {}).map(([to, from]) => ({ from: abs(from), to: `ios/${to}` })),
      ...Object.entries(target.android?.files ?? {}).map(([to, from]) => ({ from: abs(from), to: `android/${to}` })),
    ];
    const { entitlements, infoPlist } = target.desktop ?? {};
    const macos = NativeConfig.#compact({ entitlements, infoPlist });
    const native = NativeConfig.#compact({ values: target.values, ios, macos, android, resources });
    const push = NativeConfig.#push(target, abs);
    const desktop = NativeConfig.#desktop(target, { env, publicEnv, desktopServer, desktopBin }, abs);
    const color = target.backgroundColor;
    const shell = NativeConfig.#compact<NonNullable<AkanNativeConfig["shell"]>>({
      backgroundColor: typeof color === "string" ? color : color?.light,
      backgroundColorDark: typeof color === "string" ? undefined : color?.dark,
      devtools: target.devtools ? true : undefined,
    });
    const csp = NativeConfig.#csp(target, NativeConfig.#plainOrigins(publicEnv, env, !!desktopServer));
    const { openUrls, externalSchemes } = NativeConfig.#links(target, warnings);
    const security = NativeConfig.#compact<NonNullable<AkanNativeConfig["security"]>>({
      csp,
      shell: NativeConfig.#compact({ externalSchemes }),
    });
    const named = [...granted.plugins, ...folderIds, ...listed.map((spec) => NativeConfig.#pluginId(appPath, spec))];
    const reach = { openUrls, csp, carried: !!desktopServer, asksWithHttp: named.includes("http") };
    const config: AkanNativeConfig = {
      app: {
        id: resolveAppId(target.appId, platform),
        name: target.appName,
        fileName: target.fileName ?? folderFileName(path.basename(appPath)),
        version: target.version,
        build: target.buildNum,
        locales: [...new Set([...(i18n?.defaultLocale ? [i18n.defaultLocale] : []), ...locales])],
      },
      web: { dir: webDir },
      plugins,
      //? PL-11: named, not implied: every plugin with its own default permissions, which is what a build without
      //? capabilities grants too, so a release states what it allows.
      capabilities: [
        {
          identifier: "app",
          description: `The plugins ${target.appName} ships, each with its default permissions`,
          permissions: NativeConfig.#permissions(pluginIds, target, reach, warnings),
        },
      ],
      ...(security ? { security } : {}),
      ...(Object.keys(usageDescriptions).length ? { usageDescriptions } : {}),
      ...(Object.keys(webPermissions).length ? { permissions: webPermissions } : {}),
      ...(target.deepLinks?.schemes?.length || target.deepLinks?.domains?.length
        ? { deepLinks: NativeConfig.#deepLinks(target, locales, i18n) }
        : {}),
      ...(native ? { native } : {}),
      ...(target.widgets ? { widgets: target.widgets } : {}),
      ...(target.localNetwork ? { localNetwork: target.localNetwork } : {}),
      ...(target.health ? { health: target.health } : {}),
      ...(target.incoming
        ? {
            incoming: NativeConfig.#compact<NonNullable<AkanNativeConfig["incoming"]>>({
              share: target.incoming.share,
              documents: target.incoming.documents,
            }),
          }
        : {}),
      ...(target.shortcuts?.length
        ? { shortcuts: target.shortcuts.map((shortcut) => NativeConfig.#shortcut(shortcut, abs)) }
        : {}),
      ...(target.appGroup ? { appGroup: target.appGroup } : {}),
      ...(updates ? { updates } : {}),
      ...(push ? { push } : {}),
      ...(target.ios?.privacy ? { privacy: target.ios.privacy } : {}),
      ...NativeConfig.#phoneSections(target, abs),
      keyboard: { resize: "none" },
      ...(desktop ? { desktop } : {}),
      ...(target.icon ? { icon: NativeConfig.#icon(target.icon, abs) } : {}),
      splash: NativeConfig.#splash(target.splash, abs),
      ...(shell ? { shell } : {}),
    };
    return { config, warnings };
  }

  /** What the stores ask of a release that carries the target's `background` or its `health`. */
  static storeDuties(target: AkanNativeTarget, platform: NativePlatform) {
    if (platform !== "ios" && platform !== "android") return [];
    const background = NativeConfig.#background(target).flatMap((name) => {
      const duty = APP_BACKGROUND[name].duties[platform];
      return duty ? [`background "${name}": ${duty}`] : [];
    });
    return [...background, ...(target.health ? [`health: ${HEALTH_DUTIES[platform]}`] : [])];
  }

  static #background({ name, background = [], permissions = [], ios }: AkanNativeTarget) {
    const unknown = background.filter((part) => !Object.hasOwn(APP_BACKGROUND, part));
    if (unknown.length)
      throw new Error(
        `Native target '${name}': native.background holds ${unknown.map((part) => `"${part}"`).join(", ")}; it takes ${Object.keys(APP_BACKGROUND).join(", ")}.`,
      );
    for (const [part, permission] of NativeConfig.#permissionOf)
      if (background.includes(part) && !permissions.includes(permission))
        throw new Error(
          `Native target '${name}': native.background "${part}" needs native.permissions: ["${permission}"].`,
        );
    //? The text the location permission brings says nothing of an app that asks for "always": Apple refuses such an app.
    if (background.includes("places") && !ios?.infoPlist?.[NativeConfig.#alwaysText])
      throw new Error(
        `Native target '${name}': native.background "places" needs native.ios.infoPlist.${NativeConfig.#alwaysText}, your own words for why the app asks for the location at all times.`,
      );
    return background;
  }

  static #withBackgroundModes(infoPlist: NonNullable<NativeIos["infoPlist"]>, modes: string[]) {
    if (!modes.length) return infoPlist;
    const own = Array.isArray(infoPlist.UIBackgroundModes) ? infoPlist.UIBackgroundModes : [];
    return { ...infoPlist, UIBackgroundModes: [...new Set([...own, ...modes])] };
  }

  static #push({ ios, android }: AkanNativeTarget, abs: (relative: string) => string): AkanNativeConfig["push"] {
    if (!ios?.push && !android?.push) return undefined;
    const icon = android?.push?.smallIcon;
    return {
      ...(ios?.push ? { ios: ios.push } : {}),
      ...(android?.push ? { android: { ...android.push, ...(icon ? { smallIcon: abs(icon) } : {}) } } : {}),
    };
  }

  static #shortcut(shortcut: ShortcutConfig, abs: (relative: string) => string) {
    const image = shortcut.icon?.image;
    return image ? { ...shortcut, icon: { ...shortcut.icon, image: abs(image) } } : shortcut;
  }

  static #phoneSections(target: AkanNativeTarget, abs: (relative: string) => string) {
    const googleServices = target.android?.googleServices;
    const autoplay = target.android?.autoplay ?? target.background?.includes("audio");
    return {
      //? A dev build installs as `<appId>.debug` named "<appName> Dev" next to the store app; AASA and assetlinks.json vouch for it outside main.
      ios: {
        ...DEBUG_SUFFIXES,
        ...(target.ios?.hideFormAccessoryBar ? { hideFormAccessoryBar: true } : {}),
      },
      android: {
        ...DEBUG_SUFFIXES,
        ...(googleServices ? { googleServices: abs(googleServices) } : {}),
        ...(autoplay ? { autoplay: true } : {}),
        ...(target.android?.targetSdk ? { targetSdk: target.android.targetSdk } : {}),
      },
      ...(target.sounds?.length ? { sounds: target.sounds.map(abs) } : {}),
    } satisfies Pick<AkanNativeConfig, "ios" | "android" | "sounds">;
  }

  static #csp({ name, csp: setting }: AkanNativeTarget, plainOrigins: string[]) {
    if (setting === false) return undefined;
    if (typeof setting === "string") {
      if (!setting.trim())
        throw new Error(
          `Native target '${name}': csp "" is no policy; write \`csp: false\` to ship the page without one.`,
        );
      return setting;
    }
    return appCsp(setting, plainOrigins);
  }

  static #links(target: AkanNativeTarget, warnings: string[]) {
    const openUrls = target.openUrls ?? NativeConfig.defaultOpenUrls;
    const { external, never } = openSchemes(openUrls);
    if (never.length)
      warnings.push(
        `Native target '${target.name}': native.openUrls names ${never.map((scheme) => `${scheme}:`).join(", ")}, and such a link never leaves an app.`,
      );
    return { openUrls, externalSchemes: external };
  }

  static #permissions(
    pluginIds: string[],
    target: AkanNativeTarget,
    {
      openUrls,
      csp,
      carried,
      asksWithHttp,
    }: { openUrls: readonly string[]; csp: AppPolicy; carried: boolean; asksWithHttp: boolean },
    warnings: string[],
  ) {
    const listed = connectUrls(csp);
    const isCarried = (url: string) => carried && url === NativeConfig.#carriedServer;
    const servers = new Map([
      //? The page reaches the server its app carries with fetch. `transfers` brings http along for its native code alone.
      ["http", asksWithHttp ? listed.filter((url) => !isCarried(url)) : []],
      //? The page's policy is written into the build and has to allow every port the carried server may get.
      ["transfers", listed.map((url) => (isCarried(url) ? CARRIED_SERVER : url))],
    ]);
    const refused = pluginIds.filter((id) => servers.get(id)?.length === 0 && (id !== "http" || asksWithHttp));
    if (refused.length)
      warnings.push(
        `Native target '${target.name}': connect-src of native.csp names no server for ${refused.join(" and ")}, so every request is refused (NOT_ALLOWED).`,
      );
    const documents = NativeConfig.#documents(target);
    if (documents.length && !pluginIds.includes("filesystem"))
      warnings.push(
        `Native target '${target.name}': native.documentPaths is for filesystem, which the app does not have: add it to native.plugins.`,
      );
    return pluginIds.flatMap((id): (string | CapabilityPermission)[] => {
      if (id === "opener" && !openUrls.includes("*"))
        return [{ identifier: "opener:default", allow: openUrls.map((url) => ({ url })) }];
      const urls = servers.get(id);
      if (urls) return [{ identifier: `${id}:default`, allow: urls.map((url) => ({ url })) }];
      if (id === "filesystem" && documents.length)
        return ["filesystem:default", { identifier: "filesystem:default", allow: documents }];
      if (id === "external-view") return NativeConfig.#externalView(target, warnings);
      if (id === "print") return NativeConfig.#print(target);
      return [`${id}:default`];
    });
  }

  static #documents({ name, documentPaths = [] }: AkanNativeTarget) {
    const wrong = documentPaths.find((glob) => /^$|^~?\/|\\|(^|\/)\.{1,2}(\/|$)/.test(glob));
    if (wrong !== undefined)
      throw new Error(
        `Native target '${name}': native.documentPaths holds "${wrong}"; it takes globs below the documents folder with "/" between folders, such as "My App/**".`,
      );
    return documentPaths.map((glob) => ({ base: "documents", path: glob }));
  }

  //? `external-view:default` alone opens no origin and leaves out evaluate and sendKey (the plugin's manifest).
  static #externalView({ name, desktop }: AkanNativeTarget, warnings: string[]): (string | CapabilityPermission)[] {
    const { allowOrigins = [], evaluate, sendKey } = desktop?.externalView ?? {};
    const origins = allowOrigins.map((origin) => NativeConfig.#exactOrigin(name, origin));
    if (!origins.length)
      warnings.push(
        `Native target '${name}': external-view opens no origin until native.desktop.externalView.allowOrigins lists one.`,
      );
    return [
      { identifier: "external-view:default", allow: origins.map((origin) => ({ origin })) },
      ...(evaluate ? ["external-view:allow-evaluate"] : []),
      ...(sendKey ? ["external-view:allow-sendKey"] : []),
    ];
  }

  //? `print:default` alone leaves out sendFile and sendRaw (the plugin's manifest).
  static #print({ desktop }: AkanNativeTarget) {
    const { sendFile, sendRaw } = desktop?.print ?? {};
    return [
      "print:default",
      ...(sendFile ? ["print:allow-sendFile"] : []),
      ...(sendRaw ? ["print:allow-sendRaw"] : []),
    ];
  }

  static #exactOrigin(name: string, origin: string) {
    const url = URL.canParse(origin) ? new URL(origin) : null;
    if (!url || !/^https?:$/.test(url.protocol) || url.hostname.includes("*") || url.href !== `${url.origin}/`)
      throw new Error(
        `Native target '${name}': native.desktop.externalView.allowOrigins holds "${origin}", which is not an exact http(s) origin such as "https://board.example".`,
      );
    return url.origin;
  }

  //? https: and wss: cover a cloud API, so only plain-http origins are named.
  static #plainOrigins(publicEnv: Record<string, string | undefined>, env: NativeEnv | undefined, carried: boolean) {
    const origins = new Set<string>();
    const pinned = publicEnv.AKAN_PUBLIC_SERVER_URL;
    if (pinned && URL.canParse(pinned) && new URL(pinned).protocol === "http:") origins.add(new URL(pinned).origin);
    const environment = publicEnv.AKAN_PUBLIC_ENV ?? env ?? "debug";
    const mode = publicEnv.AKAN_PUBLIC_OPERATION_MODE ?? (environment === "local" ? "local" : "cloud");
    if (mode === "local") origins.add("http://localhost:*");
    if (carried) origins.add(NativeConfig.#carriedServer);
    return [...origins];
  }

  //? The page of an app that carries its server calls that one, which the shell knows by its port.
  static #serverOrigins(target: AkanNativeTarget, { env, publicEnv = {}, desktopServer }: DesktopBuildInput) {
    const home = desktopServer ? undefined : publicEnv.AKAN_PUBLIC_SERVER_URL;
    const named = env ?? (publicEnv.AKAN_PUBLIC_ENV as NativeEnv | undefined) ?? "debug";
    return [
      ...(home && URL.canParse(home) ? [new URL(home).origin] : []),
      ...NativeServerUrl.allowedOrigins(target, named),
    ];
  }

  static #icon(
    icon: NonNullable<AkanNativeTarget["icon"]>,
    abs: (relative: string) => string,
  ): NonNullable<AkanNativeConfig["icon"]> {
    return typeof icon === "string" ? abs(icon) : { ...icon, image: abs(icon.image) };
  }

  //? The shell's own hide fires when the document has loaded, before the CSR page is drawn; the runtime hides it then
  //? (`NativeSplash`), so it stays off unless the app says otherwise.
  static #splash(
    splash: AkanNativeTarget["splash"],
    abs: (relative: string) => string,
  ): NonNullable<AkanNativeConfig["splash"]> {
    if (!splash) return { autoHide: false };
    if (typeof splash === "string") return { image: abs(splash), autoHide: false };
    return { autoHide: false, ...splash, ...(splash.image ? { image: abs(splash.image) } : {}) };
  }

  static #desktop(target: AkanNativeTarget, input: DesktopBuildInput, abs: (relative: string) => string) {
    const { desktop } = target;
    return NativeConfig.#compact<NonNullable<AkanNativeConfig["desktop"]>>({
      quitOnLastWindowClosed: desktop?.quitOnLastWindowClosed,
      recovery: desktop?.recovery,
      screenCapture: desktop?.screenCapture,
      webview2: desktop?.webview2,
      publisher: desktop?.publisher,
      msix: desktop?.msix,
      window: NativeConfig.#compact({ ...desktop?.window }),
      server: input.desktopServer,
      serverOrigins: NativeConfig.#serverOrigins(target, input),
      bin: input.desktopBin,
      provisioningProfile: desktop?.provisioningProfile ? abs(desktop.provisioningProfile) : undefined,
      dmg: NativeConfig.#dmg(desktop?.dmg, abs),
    });
  }

  static #dmg(dmg: AkanNativeDmgConfig | undefined, abs: (relative: string) => string) {
    if (!dmg) return undefined;
    const { background, background2x, ...layout } = dmg;
    return {
      ...layout,
      ...(background === undefined ? {} : { background: background === false ? false : abs(background) }),
      ...(background2x ? { background2x: abs(background2x) } : {}),
    };
  }

  //? akanConfig refuses a target whose merged updates lack url or a key, or hold both key forms; the type still has
  //? them optional.
  static #updates(target: AkanNativeTarget, env?: NativeEnv): NonNullable<AkanNativeConfig["updates"]> | undefined {
    const { url, publicKey, publicKeys, channel = env, ...rest } = target.updates ?? {};
    const keys = publicKeys ? { publicKeys: [...publicKeys] } : publicKey ? { publicKey } : null;
    return url && keys ? { ...rest, url, ...keys, ...(channel ? { channel } : {}), target: target.name } : undefined;
  }

  //? A permission names a plugin by its id, and a plugin given by folder is named in its manifest; a spec the runtime
  //? cannot read is left as it is for the runtime to report.
  static #pluginId(appPath: string, spec: string) {
    if (NativeConfig.#isId(spec)) return spec;
    try {
      const { id } = JSON.parse(readFileSync(path.join(path.resolve(appPath, spec), "native-plugin.json"), "utf8"));
      return typeof id === "string" ? id : spec;
    } catch {
      return spec;
    }
  }

  static #isId(spec: string) {
    return !spec.startsWith(".") && !path.isAbsolute(spec);
  }

  /** Drops empty arrays and objects, and answers undefined when nothing is left. */
  static #compact<T extends object>(value: { [key: string]: unknown }): T | undefined {
    const kept = Object.entries(value).filter(([, entry]) =>
      Array.isArray(entry)
        ? entry.length > 0
        : entry && typeof entry === "object"
          ? Object.keys(entry).length > 0
          : entry !== undefined,
    );
    return kept.length ? (Object.fromEntries(kept) as T) : undefined;
  }

  //* An app link limited to a basePath lists it per locale, plus the unprefixed URL `"as-needed"` gives the default one.
  static #deepLinks(
    target: AkanNativeTarget,
    locales: readonly string[],
    i18n: Pick<AkanI18nConfig, "defaultLocale" | "localePrefix"> = { defaultLocale: "" },
  ) {
    const basePath = target.basePath ? trimSlashes(target.basePath) : "";
    const pathPrefixes = basePath
      ? [
          ...new Set(
            locales.flatMap((locale) => [LocalePath.join(locale, `/${basePath}`, i18n), `/${locale}/${basePath}`]),
          ),
        ]
      : undefined;
    return {
      ...(target.deepLinks?.schemes?.length ? { schemes: target.deepLinks.schemes } : {}),
      ...(target.deepLinks?.domains?.length
        ? { domains: target.deepLinks.domains.map((host) => (pathPrefixes ? { host, pathPrefixes } : host)) }
        : {}),
    };
  }
}
