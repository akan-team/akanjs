import type { AkanAppConfig } from "../akanConfig/akanConfig";

const CONFIG_KEYS = [
  "AKAN_PUBLIC_API_PREFIX",
  "AKAN_PUBLIC_WS_PREFIX",
  "AKAN_PUBLIC_DEFAULT_LOCALE",
  "AKAN_PUBLIC_LOCALES",
  "AKAN_PUBLIC_LOCALE_PREFIX",
  "AKAN_PUBLIC_TIME_ZONE",
  "AKAN_PUBLIC_IMAGE_SOURCES",
] as const;
const ROUTE_KEYS = ["AKAN_PUBLIC_BASE_PATHS"] as const;
const COMMAND_KEYS = ["AKAN_PUBLIC_APP_NAME"] as const;
const BUNDLE_KEYS = ["AKAN_PUBLIC_RENDER_ENV"] as const;

type Env = Record<string, string | undefined>;

export interface AppPublicEnvLayers {
  process: Env;
  pin?: Env | null;
  command?: Env;
  image?: Env;
  config?: Env;
  dropped?: readonly string[];
}

export class AppPublicEnv {
  static readonly prefix = "AKAN_PUBLIC_";
  static readonly derivedKeys: readonly string[] = [...COMMAND_KEYS, ...BUNDLE_KEYS, ...ROUTE_KEYS, ...CONFIG_KEYS];
  static readonly buildDropped: readonly string[] = [
    "AKAN_PUBLIC_CLIENT_PORT",
    "AKAN_PUBLIC_SERVER_PORT",
    "AKAN_PUBLIC_OPERATION_MODE",
  ];

  static ofConfig({
    api,
    i18n,
    images,
  }: Pick<AkanAppConfig, "api" | "i18n"> & { images: Pick<AkanAppConfig["images"], "remotePatterns"> }): Record<
    (typeof CONFIG_KEYS)[number],
    string
  > {
    return {
      AKAN_PUBLIC_API_PREFIX: api.prefix,
      AKAN_PUBLIC_WS_PREFIX: api.websocketPrefix,
      AKAN_PUBLIC_DEFAULT_LOCALE: i18n.defaultLocale,
      AKAN_PUBLIC_LOCALES: i18n.locales.join(","),
      AKAN_PUBLIC_LOCALE_PREFIX: i18n.localePrefix ?? "always",
      AKAN_PUBLIC_TIME_ZONE: i18n.timeZone ?? "",
      AKAN_PUBLIC_IMAGE_SOURCES: JSON.stringify(images.remotePatterns),
    };
  }

  static ofRoutes({ basePaths }: Pick<AkanAppConfig, "basePaths">): Record<(typeof ROUTE_KEYS)[number], string> {
    return { AKAN_PUBLIC_BASE_PATHS: [...basePaths].join(",") };
  }

  static ofApp(name: string): Record<(typeof COMMAND_KEYS)[number], string> {
    return { AKAN_PUBLIC_APP_NAME: name };
  }

  static of(env: Env): Record<string, string> {
    return Object.fromEntries(
      Object.entries(env).flatMap(([key, value]) =>
        key.startsWith(AppPublicEnv.prefix) && typeof value === "string" ? [[key, value]] : [],
      ),
    );
  }

  static without(env: Env): Record<string, string> {
    return Object.fromEntries(
      Object.entries(env).flatMap(([key, value]) =>
        key.startsWith(AppPublicEnv.prefix) || typeof value !== "string" ? [] : [[key, value]],
      ),
    );
  }

  static resolve({
    process,
    pin,
    command,
    image,
    config,
    dropped = [],
  }: AppPublicEnvLayers): Readonly<Record<string, string>> {
    const own = Object.entries(process).filter(([key]) => !pin || AppPublicEnv.derivedKeys.includes(key));
    const layered = AppPublicEnv.of({ ...Object.fromEntries(own), ...pin, ...command, ...image, ...config });
    return Object.freeze(Object.fromEntries(Object.entries(layered).filter(([key]) => !dropped.includes(key))));
  }
}
