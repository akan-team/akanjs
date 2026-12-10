import { readFileSync } from "node:fs";
import path from "node:path";
import type {
  AkanNativeDmgConfig,
  AkanNativeTarget,
  AkanNativeValue,
  AkanPluginNativeConfig,
  NativeEnv,
  NativePermission,
} from "akanjs";
import { type AkanI18nConfig, LocalePath, trimSlashes } from "akanjs/common";
import type { AkanNativeConfig, CapabilityPermission } from "akanjs/native/config";
import type { DesktopServerBundle } from "./desktopServerStage";
import { type NativePlatform, resolveAppId } from "./mobileTarget";
import type { NativePluginFolder } from "./nativePluginFolders";
import { toIosInfoPlistUsageDescriptions } from "./usageDescriptions";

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
  /** A desktop build's staged `bin` executables (DesktopBin). */
  desktopBin?: string;
  /** The `AKAN_PUBLIC_*` the web build inlined, derived keys included. */
  publicEnv?: Record<string, string>;
}

export interface NativeConfigResult {
  config: AkanNativeConfig;
  warnings: string[];
}

type NativeIos = NonNullable<NonNullable<AkanNativeConfig["native"]>["ios"]>;
type NativeWebPermissions = NonNullable<AkanNativeConfig["permissions"]>;

export class NativeConfig {
  //* What every akanjs page may call: routing, lifecycle, links, storage, the device facts the runtime reads, the
  //* system sheet useCamera asks camera-or-library with, and the splash the CSR runtime hides once the first page is
  //* drawn.
  static readonly basePlugins = [
    "app",
    "app-state",
    "browser",
    "opener",
    "auth-session",
    "device",
    "dialog",
    "keyboard",
    "preferences",
    "secure-storage",
    "haptics",
    "splash-screen",
  ] as const;
  //? Only scripts stay strict ('self', inline ones by hash): injected script must not reach the native bridge.
  static readonly defaultCsp: Readonly<Record<string, readonly string[]>> = {
    "default-src": ["'self'"],
    "script-src": ["'self'", "'wasm-unsafe-eval'"],
    "style-src": ["'self'", "'unsafe-inline'", "https:"],
    "img-src": ["'self'", "blob:", "data:", "https:"],
    "media-src": ["'self'", "blob:", "data:", "https:"],
    "font-src": ["'self'", "data:", "https:"],
    "connect-src": ["'self'", "blob:", "data:", "https:", "wss:"],
    "worker-src": ["'self'", "blob:"],
    "frame-src": ["'self'", "https:"],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
  };
  static readonly #fetchDirectives: readonly string[] = [
    "child-src",
    "connect-src",
    "fenced-frame-src",
    "font-src",
    "frame-src",
    "img-src",
    "manifest-src",
    "media-src",
    "object-src",
    "prefetch-src",
    "script-src",
    "script-src-elem",
    "script-src-attr",
    "style-src",
    "style-src-elem",
    "style-src-attr",
    "worker-src",
  ];
  //? Also bounds the links the shell hands to the OS; on mobile, openExternalUrl sends http(s) to the browser plugin.
  static readonly defaultOpenUrls: readonly string[] = ["https://*:*", "mailto:*", "tel:*"];
  //* Used when no plugin of the app or its libs claims the permission. microphone and speech bring no plugin: the page's
  //* own getUserMedia and webkitSpeechRecognition use them, and webPermissions gives the shell their usage keys.
  static readonly builtinContributions: { [permission in NativePermission]: AkanPluginNativeConfig } = {
    camera: {
      permission: "camera",
      plugins: ["camera"],
      usageDescriptions: {
        cameraUsageDescription: "$(PRODUCT_NAME) requires access to the camera to take photos.",
        photoAddUsageDescription: "$(PRODUCT_NAME) requires access to the photo library to take photos.",
        photoUsageDescription: "$(PRODUCT_NAME) requires access to the photo library to take photos.",
      },
    },
    contacts: {
      permission: "contacts",
      plugins: ["contacts"],
      usageDescriptions: {
        contactsUsageDescription: "$(PRODUCT_NAME) requires access to the contacts to find people you know.",
      },
    },
    location: {
      permission: "location",
      plugins: ["geolocation"],
      usageDescriptions: {
        locationAlwaysUsageDescription: "$(PRODUCT_NAME) requires access to the location to get the user's location.",
        locationWhenInUseUsageDescription:
          "$(PRODUCT_NAME) requires access to the location to get the user's location.",
      },
    },
    microphone: {
      permission: "microphone",
      usageDescriptions: {
        microphoneUsageDescription: "$(PRODUCT_NAME) requires access to the microphone for calls and recordings.",
      },
    },
    push: { permission: "push", plugins: ["push"] },
    speech: {
      permission: "speech",
      usageDescriptions: {
        microphoneUsageDescription: "$(PRODUCT_NAME) requires access to the microphone to recognize speech.",
        speechRecognitionUsageDescription: "$(PRODUCT_NAME) requires speech recognition to turn speech into text.",
      },
    },
  };
  //? Speech recognition listens through the microphone, and WebKit refuses it without both usage texts.
  static readonly webPermissions: { [permission in NativePermission]?: (keyof NativeWebPermissions)[] } = {
    microphone: ["microphone"],
    speech: ["microphone", "speech"],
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
    desktopBin,
    publicEnv = {},
  }: NativeConfigInput): NativeConfigResult {
    const warnings: string[] = [];
    const applied = (target.permissions ?? []).flatMap((permission) => {
      const claimed = contributions.filter((contribution) => contribution.permission === permission);
      const used = claimed.length ? claimed : [NativeConfig.builtinContributions[permission]];
      if (!used.some((contribution) => contribution.plugins?.length) && !NativeConfig.webPermissions[permission])
        warnings.push(`Permission '${permission}' has no native plugin yet; the app ships without it.`);
      return used;
    });
    const abs = (relative: string) => path.resolve(appPath, relative);
    const updates = NativeConfig.#updates(target, env);
    const folders = new Set(nativePlugins.map((plugin) => path.resolve(plugin.dir)));
    const folderIds = new Set(nativePlugins.map((plugin) => plugin.id));
    //? A `native/<id>` folder ships by itself; listed again, by path or by id, it would reach the runtime twice.
    const listed = (target.plugins ?? []).filter((spec) =>
      NativeConfig.#isId(spec) ? !folderIds.has(spec) : !folders.has(path.resolve(appPath, spec)),
    );
    const plugins = [
      ...new Set([
        ...NativeConfig.basePlugins,
        //? Windows and Linux open a link by starting the app again; without the hand-over it runs as a second app and
        //? the instance whose auth-session start() waits for the callback never hears it.
        ...(target.deepLinks?.schemes?.length ? ["single-instance"] : []),
        ...applied.flatMap((contribution) => contribution.plugins ?? []),
        //? A second copy of the app would start a second server on the same data.
        ...(desktopServer ? ["single-instance"] : []),
        ...(updates ? ["updates"] : []),
        ...(target.widgets?.kinds?.length || target.widgets?.controls?.length ? ["widget"] : []),
        ...(target.widgets?.liveActivities ? ["live-activity"] : []),
        ...listed,
        ...nativePlugins.map((plugin) => plugin.dir),
      ]),
    ];
    const pluginIds = plugins.map(
      (spec) => nativePlugins.find((plugin) => plugin.dir === spec)?.id ?? NativeConfig.#pluginId(appPath, spec),
    );
    const usageDescriptions = Object.fromEntries(
      Object.entries(
        toIosInfoPlistUsageDescriptions(
          Object.assign({}, ...applied.map((contribution) => contribution.usageDescriptions ?? {})),
        ),
      ).map(([key, text]) => [key, text.replaceAll("$(PRODUCT_NAME)", target.appName)]),
    );
    const ios = NativeConfig.#compact<NativeIos>({
      infoPlist: NativeConfig.#merged(
        applied.map((c) => c.infoPlist),
        target.ios?.infoPlist,
      ),
      entitlements: NativeConfig.#merged(
        applied.map((c) => c.entitlements),
        target.ios?.entitlements,
      ),
    });
    const manifest = [
      ...[...new Set(applied.flatMap((c) => c.androidPermissions ?? []))].map(
        (name) => `<uses-permission android:name="android.permission.${name}" />`,
      ),
      ...[...new Set(applied.flatMap((c) => c.androidFeatures ?? []))].map(
        (name) => `<uses-feature android:name="${name}" android:required="false" />`,
      ),
      ...(target.android?.manifest ?? []),
    ];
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
    const webPermissions = NativeConfig.#webPermissionsOf(target);
    const native = NativeConfig.#compact({ ios, macos, android, resources });
    const pushAndroid = target.android?.push;
    const desktop = NativeConfig.#desktop(target.desktop, desktopServer, desktopBin, abs);
    const background = target.backgroundColor;
    const shell = NativeConfig.#compact<NonNullable<AkanNativeConfig["shell"]>>({
      backgroundColor: typeof background === "string" ? background : background?.light,
      backgroundColorDark: typeof background === "string" ? undefined : background?.dark,
      devtools: target.devtools ? true : undefined,
    });
    const csp = NativeConfig.#csp(target, NativeConfig.#plainOrigins(publicEnv, env, !!desktopServer));
    const openUrls = target.openUrls ?? NativeConfig.defaultOpenUrls;
    const config: AkanNativeConfig = {
      app: {
        id: resolveAppId(target.appId, platform),
        name: target.appName,
        fileName: target.fileName ?? NativeConfig.fileNameOf(path.basename(appPath)),
        version: target.version,
        build: target.buildNum,
      },
      web: { dir: webDir },
      plugins,
      //? PL-11: named, not implied: every plugin with its own default permissions, which is what a build without
      //? capabilities grants too, so a release states what it allows.
      capabilities: [
        {
          identifier: "app",
          description: `The plugins ${target.appName} ships, each with its default permissions`,
          permissions: NativeConfig.#permissions(pluginIds, target, openUrls, warnings),
        },
      ],
      ...(csp ? { security: { csp } } : {}),
      ...(Object.keys(usageDescriptions).length ? { usageDescriptions } : {}),
      ...(Object.keys(webPermissions).length ? { permissions: webPermissions } : {}),
      ...(target.deepLinks?.schemes?.length || target.deepLinks?.domains?.length
        ? { deepLinks: NativeConfig.#deepLinks(target, locales, i18n) }
        : {}),
      ...(native ? { native } : {}),
      ...(target.widgets ? { widgets: target.widgets } : {}),
      ...(updates ? { updates } : {}),
      ...(pushAndroid
        ? {
            push: {
              android: { ...pushAndroid, ...(pushAndroid.smallIcon ? { smallIcon: abs(pushAndroid.smallIcon) } : {}) },
            },
          }
        : {}),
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

  static #phoneSections(target: AkanNativeTarget, abs: (relative: string) => string) {
    const googleServices = target.android?.googleServices;
    return {
      //? A dev build installs as `<appId>.debug` named "<appName> Dev" next to the store app; AASA and assetlinks.json vouch for it outside main.
      ios: {
        ...DEBUG_SUFFIXES,
        ...(target.ios?.hideFormAccessoryBar ? { hideFormAccessoryBar: true } : {}),
      },
      android: {
        ...DEBUG_SUFFIXES,
        ...(googleServices ? { googleServices: abs(googleServices) } : {}),
        ...(target.android?.autoplay ? { autoplay: true } : {}),
      },
    } satisfies Pick<AkanNativeConfig, "ios" | "android">;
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
    const policy: Record<string, string[]> = Object.fromEntries(
      Object.entries(NativeConfig.defaultCsp).map(([directive, sources]) => [directive, [...sources]]),
    );
    const add = (directive: string, sources: readonly string[]) => {
      const list = policy[directive] ?? [];
      policy[directive] = [...new Set([...list.filter((source) => source !== "'none'"), ...sources])];
    };
    add("connect-src", [...plainOrigins, ...plainOrigins.map((origin) => origin.replace(/^http/, "ws"))]);
    add("img-src", plainOrigins);
    add("media-src", plainOrigins);
    const asked = new Map<string, string[]>();
    for (const [key, sources] of Object.entries(setting ?? {})) {
      const directive = key.toLowerCase();
      const list = typeof sources === "string" ? sources.split(/\s+/).filter(Boolean) : sources;
      asked.set(directive, [...(asked.get(directive) ?? []), ...list]);
    }
    //? Each fetch directive the default names overrides default-src, so a default-src entry has to reach every one.
    const everywhere = asked.get("default-src") ?? [];
    asked.delete("default-src");
    if (everywhere.length)
      for (const directive of Object.keys(policy))
        if (
          directive === "default-src" ||
          (directive !== "object-src" && NativeConfig.#fetchDirectives.includes(directive))
        )
          add(directive, everywhere);
    const variant = /^(script|style)-src-(elem|attr)$/;
    //? A directive the default lacks starts from its CSP fallback, else naming it would drop 'self' and the hashes.
    for (const [directive, sources] of [...asked].sort(
      ([a], [b]) => Number(variant.test(a)) - Number(variant.test(b)),
    )) {
      const from = variant.test(directive)
        ? directive.replace(/-(elem|attr)$/, "")
        : NativeConfig.#fetchDirectives.includes(directive)
          ? "default-src"
          : null;
      policy[directive] ??= [...(from ? (policy[from] ?? []) : [])];
      add(directive, sources);
    }
    return policy;
  }

  static #permissions(pluginIds: string[], target: AkanNativeTarget, openUrls: readonly string[], warnings: string[]) {
    return pluginIds.flatMap((id): (string | CapabilityPermission)[] => {
      if (id === "opener" && !openUrls.includes("*"))
        return [{ identifier: "opener:default", allow: openUrls.map((url) => ({ url })) }];
      if (id === "external-view") return NativeConfig.#externalView(target, warnings);
      return [`${id}:default`];
    });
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

  static #exactOrigin(name: string, origin: string) {
    const url = URL.canParse(origin) ? new URL(origin) : null;
    if (!url || !/^https?:$/.test(url.protocol) || url.hostname.includes("*") || url.href !== `${url.origin}/`)
      throw new Error(
        `Native target '${name}': native.desktop.externalView.allowOrigins holds "${origin}", which is not an exact http(s) origin such as "https://board.example".`,
      );
    return url.origin;
  }

  //? https: and wss: cover a cloud API, so only plain-http origins are named; a carried server's port comes at launch.
  static #plainOrigins(publicEnv: Record<string, string | undefined>, env: NativeEnv | undefined, carried: boolean) {
    const origins = new Set<string>();
    const pinned = publicEnv.AKAN_PUBLIC_SERVER_URL;
    if (pinned && URL.canParse(pinned) && new URL(pinned).protocol === "http:") origins.add(new URL(pinned).origin);
    const environment = publicEnv.AKAN_PUBLIC_ENV ?? env ?? "debug";
    const mode = publicEnv.AKAN_PUBLIC_OPERATION_MODE ?? (environment === "local" ? "local" : "cloud");
    if (mode === "local") origins.add("http://localhost:*");
    if (carried) origins.add("http://127.0.0.1:*");
    return [...origins];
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

  static #desktop(
    desktop: AkanNativeTarget["desktop"],
    server: DesktopServerBundle | undefined,
    bin: string | undefined,
    abs: (relative: string) => string,
  ) {
    return NativeConfig.#compact<NonNullable<AkanNativeConfig["desktop"]>>({
      recovery: desktop?.recovery,
      screenCapture: desktop?.screenCapture,
      webview2: desktop?.webview2,
      publisher: desktop?.publisher,
      window: NativeConfig.#compact({ ...desktop?.window }),
      server,
      bin,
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

  /** Letters, digits, `.`, `_` and `-` only; the folder name of an akan app already is one almost always. */
  static fileNameOf(name: string) {
    return /[^-.](?:.*[^-.])?/.exec(name.replace(/[^A-Za-z0-9._-]/g, "-"))?.[0] ?? "app";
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
  static #webPermissionsOf(target: AkanNativeTarget): NativeWebPermissions {
    const names = (target.permissions ?? []).flatMap((permission) => NativeConfig.webPermissions[permission] ?? []);
    return Object.fromEntries(names.map((name) => [name, true]));
  }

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

  static #merged(
    contributed: (Record<string, AkanNativeValue> | undefined)[],
    own: Record<string, AkanNativeValue> | undefined,
  ): Record<string, AkanNativeValue> {
    return Object.assign({}, ...contributed, own);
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
