import { DesktopServerConfig } from "./desktopServerConfig";
import { NativeFileSettings } from "./nativeFileSettings";
import { nativeKeys } from "./nativeKeys";
import type {
  AkanNativeAppConfig,
  AkanNativeAppResult,
  AkanNativeDeepLinks,
  AkanNativeSettings,
  AkanNativeTarget,
  AkanNativeUpdatesConfig,
} from "./types";

const normalizeIndexPath = (indexPath: string | undefined): string | undefined => {
  const normalized = indexPath?.trim();
  if (!normalized) return undefined;
  const path = `/${normalized.replace(/^\/+|\/+$/g, "")}`;
  return path === "/" ? "/" : path;
};

const normalizeStringList = (values: string[] | undefined) => {
  const normalized = values?.map((value) => value.trim()).filter(Boolean) ?? [];
  return normalized.length > 0 ? [...new Set(normalized)] : undefined;
};

// A reverse-DNS / Android package segment: lowercase alphanumerics, never empty, never starting with a digit.
const sanitizeAppIdSegment = (value: string): string => {
  const cleaned = value.toLowerCase().replace(/[^a-z0-9]+/g, "");
  if (!cleaned) return "app";
  return /^[a-z]/.test(cleaned) ? cleaned : `app${cleaned}`;
};

// The repo name is the org segment: a bare `com.<appName>.app` is routinely already claimed on Apple's portal.
export const deriveDefaultAppId = (orgName: string, appName: string): string =>
  `com.${sanitizeAppIdSegment(orgName)}.${sanitizeAppIdSegment(appName)}`;

const normalizeDeepLinkDomain = (domain: string) => {
  const normalized = domain.trim();
  if (!normalized) return "";
  try {
    const url = new URL(normalized.includes("://") ? normalized : `https://${normalized}`);
    return url.host.toLowerCase();
  } catch {
    return normalized
      .replace(/^https?:\/\//, "")
      .replace(/\/+$/g, "")
      .toLowerCase();
  }
};

const normalizeDeepLinks = (deepLinks: AkanNativeDeepLinks | undefined): AkanNativeDeepLinks | undefined => {
  const schemes = normalizeStringList(deepLinks?.schemes);
  const domains = normalizeStringList(deepLinks?.domains?.map(normalizeDeepLinkDomain));
  if (!schemes && !domains) return undefined;
  return { ...(schemes ? { schemes } : {}), ...(domains ? { domains } : {}) };
};

export interface NativeConfigSource {
  app: string;
  repoName: string;
  basePaths: ReadonlySet<string>;
}

export class NativeConfigResolver {
  readonly #app: string;
  readonly #repoName: string;
  readonly #basePaths: ReadonlySet<string>;

  constructor({ app, repoName, basePaths }: NativeConfigSource) {
    this.#app = app;
    this.#repoName = repoName;
    this.#basePaths = basePaths;
  }

  resolve(native: AkanNativeAppConfig | undefined): AkanNativeAppResult {
    const configPath = `apps/${this.#app}/akan.config.ts`;
    const { targets: rawTargets, audit, ...root } = native ?? {};
    NativeConfigResolver.#assertNativeKeys(root, "native", configPath);
    NativeFileSettings.assert(root, "native", configPath);
    const appName = root.appName ?? this.#app;
    const appId = root.appId ?? deriveDefaultAppId(this.#repoName, this.#app);
    const version = root.version ?? "0.0.1";
    const buildNum = root.buildNum ?? 1;
    const named = rawTargets !== undefined && Object.keys(rawTargets).length > 0;
    const entries: [string, AkanNativeSettings][] = named
      ? Object.entries(rawTargets)
      : [[this.#basePaths.has(this.#app) ? this.#app : "default", {}]];
    const targets = Object.fromEntries(
      entries.map(([name, own]) => {
        const where = named ? `native.targets.${name}` : "native";
        NativeConfigResolver.#assertNativeKeys(own ?? {}, where, configPath);
        const merged = NativeConfigResolver.#overlay(root, own ?? {});
        const fallbackBasePath = !named && this.#basePaths.has(name) ? name : undefined;
        const basePath = (merged.basePath ?? fallbackBasePath)?.replace(/^\/+|\/+$/g, "") || undefined;
        if (basePath && !this.#basePaths.has(basePath))
          throw new Error(`Native target '${name}' uses unknown basePath '${basePath}' in ${configPath}`);
        const { updates } = merged;
        if (updates && (!updates.url || !(updates.publicKey || updates.publicKeys?.length)))
          throw new Error(
            `${where}.updates in ${configPath} has no url or publicKeys${named ? "; give them in native.updates or the target's own" : ""}.`,
          );
        //? NativeConfig prefers publicKeys to publicKey, so a target's own key beside the section's list would be lost.
        if (updates?.publicKey !== undefined && updates.publicKeys !== undefined)
          throw new Error(
            `${where}.updates in ${configPath} has both publicKey and publicKeys${named ? ", native.updates merged in: give one, in native.updates' own form when overriding its keys" : ": give one"}.`,
          );
        if (merged.incoming && !merged.incoming.page?.startsWith("/"))
          throw new Error(
            `${where}.incoming in ${configPath} has no page: name the route that shows what arrived, such as "/incoming".`,
          );
        if (merged.health && !merged.health.page?.startsWith("/"))
          throw new Error(
            `${where}.health in ${configPath} has no page: name the route that says what the app does with health data, such as "/privacy".`,
          );
        if (merged.incoming && !merged.incoming.share && !merged.incoming.documents)
          throw new Error(`${where}.incoming in ${configPath} takes nothing: set share, documents or both.`);
        NativeFileSettings.assert(own ?? {}, where, configPath);
        const {
          basePath: _basePath,
          indexPath: rawIndexPath,
          deepLinks: rawDeepLinks,
          updates: _updates,
          ...rest
        } = merged;
        const indexPath = normalizeIndexPath(rawIndexPath);
        const deepLinks = normalizeDeepLinks(rawDeepLinks);
        const { teamId: rawTeamId, ...iosRest } = NativeConfigResolver.#platformIndexPath(merged.ios ?? {});
        const teamId = rawTeamId?.trim();
        const { sha256CertFingerprints: rawFingerprints, ...androidRest } = NativeConfigResolver.#platformIndexPath(
          merged.android ?? {},
        );
        const fingerprints = normalizeStringList(rawFingerprints);
        const target: AkanNativeTarget = {
          ...rest,
          name,
          ...(basePath ? { basePath } : {}),
          ...(indexPath ? { indexPath } : {}),
          ...(deepLinks ? { deepLinks } : {}),
          ...(merged.ios ? { ios: { ...iosRest, ...(teamId ? { teamId } : {}) } } : {}),
          ...(merged.android
            ? { android: { ...androidRest, ...(fingerprints ? { sha256CertFingerprints: fingerprints } : {}) } }
            : {}),
          ...(merged.desktop
            ? {
                desktop: DesktopServerConfig.resolve(
                  NativeConfigResolver.#platformIndexPath(merged.desktop),
                  `${where}.desktop.server`,
                  configPath,
                ),
              }
            : {}),
          appName: merged.appName ?? this.#app,
          appId: merged.appId ?? appId,
          version: merged.version ?? version,
          buildNum: merged.buildNum ?? buildNum,
          ...(updates ? { updates: updates as AkanNativeUpdatesConfig } : {}),
        };
        return [name, target];
      }),
    );
    return {
      appName,
      appId,
      ...(root.fileName ? { fileName: root.fileName } : {}),
      version,
      buildNum,
      ...(audit === undefined ? {} : { audit }),
      targets,
    };
  }
  static #platformIndexPath<T extends { indexPath?: string }>(section: T): T {
    const { indexPath: rawIndexPath, ...rest } = section;
    const indexPath = normalizeIndexPath(rawIndexPath);
    return { ...rest, ...(indexPath ? { indexPath } : {}) } as T;
  }
  /** `own` over `base`: plain objects merge key by key, and any other value, a list included, replaces. */
  static #overlay(base: AkanNativeSettings, own: AkanNativeSettings): AkanNativeSettings {
    const merge = (kept: unknown, value: unknown, top: boolean, key: string): unknown => {
      if (!NativeConfigResolver.#isPlainObject(kept) || !NativeConfigResolver.#isPlainObject(value)) return value;
      //? An icon or splash given as an object is one value: its image and color go together.
      if (top && (key === "icon" || key === "splash" || key === "backgroundColor")) return value;
      const out: Record<string, unknown> = { ...kept };
      for (const [inner, next] of Object.entries(value))
        if (next !== undefined) out[inner] = merge(out[inner], next, false, inner);
      return out;
    };
    const out: Record<string, unknown> = { ...base };
    for (const [key, value] of Object.entries(own))
      if (value !== undefined) out[key] = merge(out[key], value, true, key);
    return out as AkanNativeSettings;
  }
  static #isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  }
  //* Settings that moved when `mobile` became `native` are named with where they went, instead of "unknown".
  static readonly #movedKeys: Readonly<Record<string, string>> = {
    native: "the platform sections and plugins sit directly in the native section: ios, android, desktop, plugins",
    assets: "icon and splash sit directly in the native section",
    files:
      "ios.files (keyed by the path in the app bundle) or android.files (keyed res/<type>/<file> or assets/<path>)",
    push: "android.push",
    privacy: "ios.privacy",
    "deepLinks.ios": "ios.teamId",
    "deepLinks.android": "android.sha256CertFingerprints",
  };
  static #assertNativeKeys(section: object, where: string, configPath: string) {
    const check = (value: unknown, known: readonly string[], at: string, kind: string) => {
      if (!NativeConfigResolver.#isPlainObject(value)) return;
      for (const key of Object.keys(value)) {
        if (known.includes(key)) continue;
        const moved = NativeConfigResolver.#movedKeys[kind === "native" ? key : `${kind}.${key}`];
        throw new Error(
          moved
            ? `${at}.${key} in ${configPath} has moved: ${moved}.`
            : `${at}.${key} in ${configPath} is not a native setting. Known: ${known.join(", ")}.`,
        );
      }
    };
    check(section, nativeKeys.native, where, "native");
    const settings = section as AkanNativeSettings;
    check(settings.ios, nativeKeys.ios, `${where}.ios`, "ios");
    check(settings.android, nativeKeys.android, `${where}.android`, "android");
    check(settings.desktop, nativeKeys.desktop, `${where}.desktop`, "desktop");
    check(settings.desktop?.server, nativeKeys.desktopServer, `${where}.desktop.server`, "desktopServer");
    check(settings.desktop?.dmg, nativeKeys.dmg, `${where}.desktop.dmg`, "dmg");
    check(settings.desktop?.msix, nativeKeys.msix, `${where}.desktop.msix`, "msix");
    check(settings.desktop?.externalView, nativeKeys.externalView, `${where}.desktop.externalView`, "externalView");
    check(settings.desktop?.print, nativeKeys.print, `${where}.desktop.print`, "print");
    check(settings.deepLinks, nativeKeys.deepLinks, `${where}.deepLinks`, "deepLinks");
    check(settings.localNetwork, nativeKeys.localNetwork, `${where}.localNetwork`, "localNetwork");
    check(settings.health, nativeKeys.health, `${where}.health`, "health");
    check(settings.widgets, nativeKeys.widgets, `${where}.widgets`, "widgets");
    check(settings.incoming, nativeKeys.incoming, `${where}.incoming`, "incoming");
    check(settings.incoming?.share, nativeKeys.incomingShare, `${where}.incoming.share`, "incomingShare");
    settings.incoming?.documents?.forEach?.((document, i) => {
      check(document, nativeKeys.incomingDocument, `${where}.incoming.documents[${i}]`, "incomingDocument");
    });
    settings.shortcuts?.forEach?.((shortcut, i) => {
      check(shortcut, nativeKeys.shortcut, `${where}.shortcuts[${i}]`, "shortcut");
      check(shortcut?.icon, nativeKeys.shortcutIcon, `${where}.shortcuts[${i}].icon`, "shortcutIcon");
    });
    check(settings.serverUrl, nativeKeys.serverUrl, `${where}.serverUrl`, "serverUrl");
    check(
      settings.allowedServerOrigins,
      nativeKeys.allowedServerOrigins,
      `${where}.allowedServerOrigins`,
      "allowedServerOrigins",
    );
  }
}
