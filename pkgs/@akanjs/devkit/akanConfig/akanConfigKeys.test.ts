import { describe, expect, test } from "bun:test";
import type { AkanI18nConfigInput } from "akanjs/common";
import type { AkanImageConfig } from "akanjs/server/buildContract";
import { AkanConfigKeys, type appConfigKeys, type libConfigKeys } from "./akanConfigKeys";
import type {
  AkanApiConfig,
  AkanAssetsConfig,
  AkanDatabaseConfig,
  AkanRouteConfig,
  AkanWebOption,
  AppConfigInput,
  DockerImageConfig,
  LibAssetsConfig,
  LibConfigInput,
  LibDockerConfig,
} from "./types";

type Unlisted<T, K extends readonly string[]> = Exclude<keyof T & string, K[number]>;

const owner = "apps/portal/akan.config.ts";
const inApp = (config: object) => AkanConfigKeys.problemInApp(config, owner);

describe("AkanConfigKeys", () => {
  test("names what publicEnv lists in vain, and stays quiet on a name every browser build carries", () => {
    expect(AkanConfigKeys.unreadPublicEnv([], owner)).toBeNull();
    expect(AkanConfigKeys.unreadPublicEnv(["AKAN_PUBLIC_FEATURE"], owner)).toBeNull();
    expect(AkanConfigKeys.unreadPublicEnv(["MAPS_KEY", "AKAN_PUBLIC_FEATURE", "BUN_PUBLIC_*"], owner)).toStartWith(
      `publicEnv in ${owner} names MAPS_KEY, BUN_PUBLIC_*, which no browser build carries: `,
    );
  });

  test("knows every setting the config types declare", () => {
    const unlisted: [
      Unlisted<AppConfigInput, typeof appConfigKeys.app>,
      Unlisted<AkanApiConfig, typeof appConfigKeys.api>,
      Unlisted<AkanAssetsConfig, typeof appConfigKeys.assets>,
      Unlisted<AkanDatabaseConfig, typeof appConfigKeys.database>,
      Unlisted<DockerImageConfig & { variants: unknown; profile: unknown }, typeof appConfigKeys.docker>,
      Unlisted<AkanI18nConfigInput, typeof appConfigKeys.i18n>,
      Unlisted<AkanImageConfig, typeof appConfigKeys.images>,
      Unlisted<AkanRouteConfig, typeof appConfigKeys.routes>,
      Unlisted<Exclude<AkanWebOption, boolean>, typeof appConfigKeys.web>,
      Unlisted<LibConfigInput, typeof libConfigKeys.lib>,
      Unlisted<LibDockerConfig, typeof libConfigKeys.docker>,
      Unlisted<LibAssetsConfig, typeof libConfigKeys.assets>,
    ] extends never[]
      ? "none"
      : "some" = "none";
    expect(unlisted).toBe("none");
  });

  test("names a misspelled setting, where it stands and what it was meant to be", () => {
    expect(inApp({ publicEnvs: ["STRIPE_KEY"] })).toStartWith(
      `publicEnvs in ${owner} is not a setting, so nothing reads it. Did you mean publicEnv? The config takes docker, database, `,
    );
    expect(inApp({ api: { prefx: "/v1" } })).toBe(
      `api.prefx in ${owner} is not a setting, so nothing reads it. Did you mean prefix? api takes prefix, websocketPrefix.`,
    );
    expect(inApp({ database: { mode: ["cluster"] } })).toContain("Did you mean modes?");
    expect(inApp({ asset: { pruneFonts: false } })).toContain("Did you mean assets?");
    expect(inApp({ telemetry: {} })).toStartWith(
      `telemetry in ${owner} is not a setting, so nothing reads it. The config takes docker, `,
    );
    expect(inApp({ routes: [{ domains: {} }, { basepath: "admin", domains: {} }] })).toStartWith(
      "routes[1].basepath in ",
    );
    expect(inApp({ docker: { variants: { cpu: { variants: {} } } } })).toStartWith("docker.variants.cpu.variants in ");
    expect(inApp({ docker: { profile: "cpu" } })).toStartWith("docker.profile in ");
  });

  test("says what turns the page server off, which `web: { ssr: false }` never did", () => {
    expect(inApp({ web: { ssr: false } })).toContain("`web: false` builds an app without pages");
    expect(inApp({ web: { ssr: true, csr: false } })).toBeNull();
  });

  test("passes a config of known settings, a key left undefined and the open-ended sections", () => {
    expect(
      inApp({
        docker: "FROM scratch",
        web: false,
        syncPageLibs: undefined,
        telemetry: undefined,
        images: { remotePatterns: [{ hostname: "*.example.com" }], maxQueue: 4 },
        i18n: { locales: ["ko"], defaultLocale: "ko", localePrefix: "as-needed", timeZone: "Asia/Seoul" },
        bin: { ffmpeg: {} },
        workers: { ocr: "srvkit/ocr.worker.ts" },
      }),
    ).toBeNull();
    expect(AkanConfigKeys.problemInLib({ docker: { preRuns: [] }, assets: { webOnly: [] } }, "libs/l")).toBeNull();
  });

  test("refuses an app's setting in a lib, which hands none on", () => {
    expect(AkanConfigKeys.problemInLib({ publicEnv: ["A"] }, "libs/media/akan.config.ts")).toStartWith(
      "publicEnv in libs/media/akan.config.ts is not a setting, so nothing reads it.",
    );
    expect(AkanConfigKeys.problemInLib({ docker: { image: "x" } }, "libs/media/akan.config.ts")).toStartWith(
      "docker.image in libs/media/akan.config.ts",
    );
  });
});
