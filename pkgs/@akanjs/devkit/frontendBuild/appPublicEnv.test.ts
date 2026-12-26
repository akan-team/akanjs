import { describe, expect, test } from "bun:test";
import { AppPublicEnv } from "./appPublicEnv";

const config = {
  api: { prefix: "/api", websocketPrefix: "/ws" },
  i18n: { defaultLocale: "ko", locales: ["ko", "en"] },
  basePaths: new Set(["admin", "partner"]),
  images: { remotePatterns: [{ protocol: "https" as const, hostname: "cdn.example.com" }] },
};

describe("AppPublicEnv", () => {
  test("layers akan.config.ts over the image, the command, --public-env and the process, in that order", () => {
    const publicEnv = AppPublicEnv.resolve({
      process: {
        AKAN_PUBLIC_ENV: "shell",
        AKAN_PUBLIC_REPO_NAME: "shell",
        AKAN_PUBLIC_APP_NAME: "shell",
        AKAN_PUBLIC_API_PREFIX: "/shell",
        AKAN_PUBLIC_LOG_LEVEL: "shell",
        PATH: "/bin",
        AKAN_PUBLIC_UNSET: undefined,
      },
      command: { AKAN_PUBLIC_REPO_NAME: "command", AKAN_PUBLIC_APP_NAME: "command", PORT: "8282" },
      image: { AKAN_PUBLIC_ENV: "image", AKAN_PUBLIC_REPO_NAME: "image" },
      config: { ...AppPublicEnv.ofRoutes(config), ...AppPublicEnv.ofConfig(config) },
    });
    expect(publicEnv).toEqual({
      AKAN_PUBLIC_ENV: "image",
      AKAN_PUBLIC_REPO_NAME: "image",
      AKAN_PUBLIC_APP_NAME: "command",
      AKAN_PUBLIC_LOG_LEVEL: "shell",
      AKAN_PUBLIC_BASE_PATHS: "admin,partner",
      AKAN_PUBLIC_API_PREFIX: "/api",
      AKAN_PUBLIC_WS_PREFIX: "/ws",
      AKAN_PUBLIC_DEFAULT_LOCALE: "ko",
      AKAN_PUBLIC_LOCALES: "ko,en",
      AKAN_PUBLIC_LOCALE_PREFIX: "always",
      AKAN_PUBLIC_TIME_ZONE: "",
      AKAN_PUBLIC_IMAGE_SOURCES: '[{"protocol":"https","hostname":"cdn.example.com"}]',
    });
    expect(Object.isFrozen(publicEnv)).toBe(true);
  });

  test("--public-env outranks the process and drops its other values, the derived keys aside", () => {
    expect(
      AppPublicEnv.resolve({
        process: { AKAN_PUBLIC_ENV: "shell", AKAN_PUBLIC_LOG_LEVEL: "shell", AKAN_PUBLIC_APP_NAME: "shop" },
        pin: { AKAN_PUBLIC_ENV: "pinned" },
        command: { AKAN_PUBLIC_SERVE_DOMAIN: "localhost" },
      }),
    ).toEqual({ AKAN_PUBLIC_ENV: "pinned", AKAN_PUBLIC_APP_NAME: "shop", AKAN_PUBLIC_SERVE_DOMAIN: "localhost" });
  });

  test("a build drops the ports and the operation mode whichever layer set them", () => {
    expect(
      AppPublicEnv.resolve({
        process: { AKAN_PUBLIC_OPERATION_MODE: "local", AKAN_PUBLIC_SERVER_PORT: "8282" },
        command: { AKAN_PUBLIC_CLIENT_PORT: "8282", AKAN_PUBLIC_APP_NAME: "demo" },
        dropped: AppPublicEnv.buildDropped,
      }),
    ).toEqual({ AKAN_PUBLIC_APP_NAME: "demo" });
  });

  test("names as derived every key a layer other than the process and --public-env sets", () => {
    expect([...AppPublicEnv.derivedKeys].sort()).toEqual(
      [
        "AKAN_PUBLIC_RENDER_ENV",
        ...Object.keys(AppPublicEnv.ofApp("demo")),
        ...Object.keys(AppPublicEnv.ofRoutes(config)),
        ...Object.keys(AppPublicEnv.ofConfig(config)),
      ].sort(),
    );
  });

  test("splits an env into its public keys and the rest", () => {
    const env = { AKAN_PUBLIC_ENV: "main", PORT: "8282", AKAN_PUBLIC_UNSET: undefined, UNSET: undefined };
    expect(AppPublicEnv.of(env)).toEqual({ AKAN_PUBLIC_ENV: "main" });
    expect(AppPublicEnv.without(env)).toEqual({ PORT: "8282" });
  });
});
