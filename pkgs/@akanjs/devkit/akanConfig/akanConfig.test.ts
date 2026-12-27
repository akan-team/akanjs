import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type {
  AkanNativeAndroidConfig,
  AkanNativeDeepLinks,
  AkanNativeDesktopConfig,
  AkanNativeDesktopServerConfig,
  AkanNativeDmgConfig,
  AkanNativeIosConfig,
  AkanNativeSettings,
} from "akanjs";
import { AppExecutor, WorkspaceExecutor } from "../executors";
import { AppPublicEnv } from "../frontendBuild/appPublicEnv";
import { NativeConfig } from "../mobile/nativeConfig";
import { TestFolders } from "../test/testHelpers";
import type { PackageJson } from "../workspace/types";
import { AkanBin } from "./akanBin";
import { AkanAppConfig, AkanLibConfig, deriveDefaultAppId } from "./akanConfig";
import { AppTimeZone } from "./appTimeZone";
import {
  BUN_IMAGE_PIN,
  DEFAULT_DOCKER_IMAGE,
  DOCKER_BASE_PACKAGES,
  DOCKER_BASE_RUNS,
  DOCKER_INIT,
  DOCKERFILE_FORMAT,
  dockerfileLayoutOf,
  dockerfileOf,
  dockerfileSections,
  dockerProfilesOf,
} from "./dockerImage";
import type { nativeKeys } from "./nativeKeys";
import type { LibConfigInput } from "./types";

type Unlisted<T, K extends readonly string[]> = Exclude<keyof T & string, K[number]>;

const akanPackageJson = JSON.parse(
  fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "../../../akanjs/package.json"), "utf8"),
) as PackageJson;
const rootPackageJson = JSON.parse(
  fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "../../../../package.json"), "utf8"),
) as { engines: { bun: string } };
const writeDirsStep =
  "RUN mkdir -p /workspace/sqlite /workspace/local /workspace/runtime /workspace/data /workspace/.akan/artifact/image-cache && chown 1000:1000 /workspace/sqlite /workspace/local /workspace/runtime /workspace/data /workspace/.akan/artifact/image-cache";
const setupAction = Bun.YAML.parse(
  fs.readFileSync(
    path.join(path.dirname(fileURLToPath(import.meta.url)), "../../../../.github/actions/setup/action.yml"),
    "utf8",
  ),
) as { inputs: { bun: { default: string } }; runs: { steps: { with?: { "bun-version"?: string } }[] } };

const packageJson: PackageJson = {
  name: "repo",
  version: "1.0.0",
  description: "repo",
  dependencies: {
    react: "19.0.0",
    "react-dom": "19.0.0",
    "react-server-dom-webpack": "19.0.0",
    "@external/runtime": "2.0.0",
  },
};

const app = { name: "portal" } as never;
const baseDevEnv = {
  repoName: "akanjs",
  serveDomain: "akanjs.com",
  env: "debug" as const,
  portOffset: 0,
  workspaceRoot: "/workspace",
};

const loadExtAppConfig = async (tmpPrefix: string, appConfig: string, libConfig: string) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), tmpPrefix));
  try {
    fs.mkdirSync(path.join(root, "apps/extapp"), { recursive: true });
    fs.mkdirSync(path.join(root, "libs/extlib"), { recursive: true });
    fs.writeFileSync(path.join(root, "apps/extapp/akan.config.ts"), appConfig);
    fs.writeFileSync(path.join(root, "libs/extlib/akan.config.ts"), libConfig);
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "extrepo", version: "1.0.0" }));
    fs.writeFileSync(path.join(root, ".env"), "AKAN_PUBLIC_REPO_NAME=extrepo\nAKAN_PUBLIC_SERVE_DOMAIN=ext.test\n");
    const workspace = WorkspaceExecutor.fromRoot({ workspaceRoot: root, repoName: "extrepo" });
    return await AppExecutor.from(workspace, "extapp").getConfig();
  } finally {
    TestFolders.removeNow(root);
  }
};

describe("AkanAppConfig", () => {
  test("applies defaults for route domains, i18n, image, native, and imports", () => {
    const shellLocale = process.env.AKAN_PUBLIC_DEFAULT_LOCALE;
    delete process.env.AKAN_PUBLIC_DEFAULT_LOCALE;
    const config = new AkanAppConfig(app, ["shared"], packageJson, {}, baseDevEnv);

    expect([...config.domains].sort()).toEqual([
      "portal-debug.akanjs.com",
      "portal-develop.akanjs.com",
      "portal-main.akanjs.com",
    ]);
    expect(config.basePaths.size).toBe(0);
    expect(config.i18n.defaultLocale).toBe("en");
    expect(config.i18n.locales).toContain("en");
    expect(config.images.formats).toEqual(["image/webp"]);
    expect(config.native).toMatchObject({
      appName: "portal",
      appId: "com.akanjs.portal",
      version: "0.0.1",
      buildNum: 1,
      targets: {
        default: {
          name: "default",
          appName: "portal",
          appId: "com.akanjs.portal",
          version: "0.0.1",
          buildNum: 1,
        },
      },
    });
    expect(config.barrelImports).toEqual(
      expect.arrayContaining(["@apps/portal/ui", "@libs/shared/server", "akanjs/common", "akanjs/server"]),
    );
    expect(config.dockerfile).toContain("ENV AKAN_PUBLIC_APP_NAME=portal");
    expect(config.dockerfile).toContain("ENV AKAN_LOG_TO_FILE=0");
    expect(process.env.AKAN_PUBLIC_DEFAULT_LOCALE).toBeUndefined();
    if (shellLocale !== undefined) process.env.AKAN_PUBLIC_DEFAULT_LOCALE = shellLocale;
  });

  test("normalizes explicit routes, branch domains, base paths, and docker options", () => {
    const config = new AkanAppConfig(
      app,
      [],
      packageJson,
      {
        routes: [
          { domains: { debug: ["Root.Local:8282"], qa: ["QA.Root.Local"] } },
          {
            basePath: "/admin/",
            domains: {
              debug: ["Admin.Local:8282"],
              main: ["Admin.Main.Local"],
            },
          },
        ],
        i18n: { locales: ["ko", "en"], defaultLocale: "ko" },
        native: {
          appName: "Portal App",
          appId: "com.portal.mobile",
          version: "1.2.3",
          buildNum: 7,
        },
        images: { qualities: [80, 90], dangerouslyAllowSVG: true },
        docker: {
          image: { amd64: "oven/bun:amd64", arm64: "oven/bun:arm64" },
          preRuns: ["echo before", { arm64: "echo arm" }],
          postRuns: ["echo after"],
          command: ["bun", "server.js"],
        },
        optimizeImports: ["custom-icons"],
        publicEnv: ["AKAN_PUBLIC_FEATURE"],
      },
      baseDevEnv,
    );

    expect([...config.domains].sort()).toEqual(["qa.root.local", "root.local"]);
    expect([...config.basePaths]).toEqual(["admin"]);
    expect([...(config.subRoutes.get("admin") ?? [])].sort()).toEqual([
      "admin-debug.akanjs.com",
      "admin-develop.akanjs.com",
      "admin-main.akanjs.com",
      "admin-qa.akanjs.com",
      "admin.local",
      "admin.main.local",
    ]);
    expect([...config.branches].sort()).toEqual(["debug", "develop", "main", "qa"]);
    expect(config.i18n.defaultLocale).toBe("ko");
    expect(config.images.qualities).toEqual([80, 90]);
    expect(config.images.dangerouslyAllowSVG).toBe(true);
    expect(config.native.buildNum).toBe(7);
    expect(config.native.targets.default).toMatchObject({
      name: "default",
      appName: "Portal App",
      appId: "com.portal.mobile",
      version: "1.2.3",
      buildNum: 7,
    });
    expect(config.publicEnv).toEqual(["AKAN_PUBLIC_FEATURE"]);
    expect(config.optimizeImports).toContain("custom-icons");
    expect(config.dockerfile).toContain('CMD ["bun","server.js"]');
    expect(config.dockerfile).toContain(
      "FROM oven/bun:amd64 AS amd64\nFROM oven/bun:arm64 AS arm64\nFROM $TARGETARCH\n",
    );
    expect(config.dockerfile).toContain('RUN if [ "$TARGETARCH" = "arm64"');
  });

  test("installs from the build's bun.lock frozen, or unlocked when the build wrote none", () => {
    const config = new AkanAppConfig(app, [], packageJson, { docker: { postRuns: ["echo after"] } }, baseDevEnv);
    const locked = config.dockerfileFor("main");
    const unlocked = config.dockerfileFor("main", { lockfile: false });

    expect(locked).toContain("COPY ./package.json ./bun.lock ./\nRUN bun install --production --frozen-lockfile\n");
    expect(locked.indexOf("--frozen-lockfile")).toBeLessThan(locked.indexOf("echo after"));
    expect(unlocked).toContain("COPY ./package.json ./package.json\nRUN bun install --production\n");
    expect(unlocked).not.toContain("bun.lock");
  });

  test("a PATH the build hands in lands after the TARGETARCH it reads and the files it points at", () => {
    const config = new AkanAppConfig(app, [], packageJson, {}, baseDevEnv);
    const carrying = config.dockerfileFor("main", { env: { PATH: AkanBin.imagePath("bin") } });

    expect(carrying).toContain("ENV PATH=/workspace/bin/$TARGETARCH:$PATH\n");
    expect(carrying.indexOf("ARG TARGETARCH")).toBeLessThan(carrying.indexOf("ENV PATH="));
    expect(carrying.indexOf("COPY . .")).toBeLessThan(carrying.indexOf("ENV PATH="));
    expect(config.dockerfileFor("main")).not.toContain("ENV PATH=");
  });

  test.skipIf(process.platform === "win32")(
    "writes a Dockerfile for a local build that refuses docker build without an explicit build arg",
    () => {
      const config = new AkanAppConfig(app, [], packageJson, {}, baseDevEnv);
      const local = config.dockerfileFor("local");
      const guard = local
        .split("\n")
        .find((line) => line.includes("AKAN_ALLOW_LOCAL_IMAGE") && line.startsWith("RUN "));
      if (!guard) throw new Error("expected the local image guard");
      const run = (allow?: string) =>
        Bun.spawnSync(["sh", "-c", guard.slice("RUN ".length)], {
          env: { PATH: process.env.PATH ?? "", ...(allow ? { AKAN_ALLOW_LOCAL_IMAGE: allow } : {}) },
        });

      expect(local).toContain(`FROM ${DEFAULT_DOCKER_IMAGE}\nARG AKAN_ALLOW_LOCAL_IMAGE\nRUN if`);
      expect(config.dockerfileFor("main")).not.toContain("AKAN_ALLOW_LOCAL_IMAGE");
      expect(run().exitCode).toBe(1);
      expect(run().stderr.toString()).toContain("--build-arg AKAN_ALLOW_LOCAL_IMAGE=1");
      expect(run("1").exitCode).toBe(0);
    },
  );

  test("defaults both web surfaces on and keeps the image free of web env overrides", () => {
    const config = new AkanAppConfig(app, [], packageJson, {}, baseDevEnv);

    expect(config.web).toEqual({ ssr: true, csr: true });
    expect(config.dockerfile).not.toContain("AKAN_SSR");
    expect(config.dockerfile).not.toContain("AKAN_CSR");
  });

  test("bakes the disabled surface into the image env so the default matches what was built", () => {
    const ssrOnly = new AkanAppConfig(app, [], packageJson, { web: { csr: false } }, baseDevEnv);
    expect(ssrOnly.web).toEqual({ ssr: true, csr: false });
    expect(ssrOnly.dockerfile).toContain("ENV AKAN_CSR=false");
    expect(ssrOnly.dockerfile).not.toContain("ENV AKAN_SSR=false");

    const apiOnly = new AkanAppConfig(app, [], packageJson, { web: false }, baseDevEnv);
    expect(apiOnly.web).toEqual({ ssr: false, csr: false });
    expect(apiOnly.dockerfile).toContain("ENV AKAN_SSR=false");
    expect(apiOnly.dockerfile).toContain("ENV AKAN_CSR=false");

    expect(new AkanAppConfig(app, [], packageJson, { web: true }, baseDevEnv).web).toEqual({ ssr: true, csr: true });
  });

  test("writes the image env from getProductionEnv, one ENV line per key in its order", () => {
    const config = new AkanAppConfig(
      app,
      [],
      packageJson,
      { routes: [{ basePath: "admin", domains: {} }], web: false, database: { modes: ["single", "cluster"] } },
      baseDevEnv,
    );

    expect(config.getProductionEnv()).toEqual({
      PORT: "8282",
      NODE_ENV: "production",
      AKAN_PUBLIC_REPO_NAME: "akanjs",
      AKAN_PUBLIC_SERVE_DOMAIN: "akanjs.com",
      AKAN_PUBLIC_APP_NAME: "portal",
      AKAN_PUBLIC_ENV: "debug",
      AKAN_PUBLIC_BASE_PATHS: "admin",
      AKAN_PUBLIC_DEFAULT_LOCALE: "en",
      AKAN_PUBLIC_LOCALES: config.i18n.locales.join(","),
      AKAN_PUBLIC_API_PREFIX: "/api",
      AKAN_PUBLIC_WS_PREFIX: "/ws",
      AKAN_PUBLIC_OPERATION_MODE: "cloud",
      AKAN_DATABASE_MODES: "single,cluster",
      AKAN_LOG_TO_FILE: "0",
      AKAN_SSR: "false",
      AKAN_CSR: "false",
      BUN_CONFIG_MAX_HTTP_REQUESTS: "65535",
    });
    const envBlock = Object.entries(config.getProductionEnv())
      .map(([key, value]) => `ENV ${key}=${value}`)
      .join("\n");
    expect(config.dockerfile).toContain(
      `COPY . .\n${writeDirsStep}\n${envBlock}\nUSER 1000:1000\nENTRYPOINT ["tini","-s","--"]\nCMD ["bun","main.js"]`,
    );
  });

  test('publishes localePrefix "as-needed" to the bundles and the image, and leaves the default out of the image', () => {
    const asNeeded = new AkanAppConfig(app, [], packageJson, { i18n: { localePrefix: "as-needed" } }, baseDevEnv);
    expect(AppPublicEnv.ofConfig(asNeeded).AKAN_PUBLIC_LOCALE_PREFIX).toBe("as-needed");
    expect(asNeeded.getProductionEnv().AKAN_PUBLIC_LOCALE_PREFIX).toBe("as-needed");
    expect(asNeeded.dockerfile).toContain("ENV AKAN_PUBLIC_LOCALE_PREFIX=as-needed");

    const always = new AkanAppConfig(app, [], packageJson, {}, baseDevEnv);
    expect(AppPublicEnv.ofConfig(always).AKAN_PUBLIC_LOCALE_PREFIX).toBe("always");
    expect(always.getProductionEnv()).not.toHaveProperty("AKAN_PUBLIC_LOCALE_PREFIX");
  });

  test("hands i18n.timeZone to the bundles, the processes and the clock of the image", () => {
    const configOf = (timeZone?: string) => new AkanAppConfig(app, [], packageJson, { i18n: { timeZone } }, baseDevEnv);
    const zoned = configOf("america/new_york");
    expect(zoned.i18n.timeZone).toBe("America/New_York");
    expect(AppPublicEnv.ofConfig(zoned).AKAN_PUBLIC_TIME_ZONE).toBe("America/New_York");
    expect(AppTimeZone.env(zoned.i18n)).toEqual({ TZ: "America/New_York" });
    expect(zoned.dockerfile).toContain("RUN ln -sf /usr/share/zoneinfo/America/New_York /etc/localtime");
    expect(zoned.dockerfile).toContain("ENV AKAN_PUBLIC_TIME_ZONE=America/New_York");
    expect(zoned.dockerfile).not.toContain("Asia/Seoul");

    const unset = configOf();
    expect(unset.i18n).not.toHaveProperty("timeZone");
    expect(AppTimeZone.env(unset.i18n)).toEqual({});
    expect(unset.getProductionEnv()).not.toHaveProperty("AKAN_PUBLIC_TIME_ZONE");
    expect(unset.dockerfile).toBe(new AkanAppConfig(app, [], packageJson, {}, baseDevEnv).dockerfile);

    for (const name of ["Asia/Seul", "+09:00", "KST", ""])
      expect(() => configOf(name)).toThrow(
        `i18n.timeZone in apps/portal/akan.config.ts is "${name}", which is no time zone`,
      );
  });

  test("writes the Dockerfile instructions it wrote before its env came from getProductionEnv", () => {
    //? 9adfb95c's output for this config, less the blank lines its empty interpolations left, its floating tag and root, plus the init.
    const before = [
      `FROM ${DEFAULT_DOCKER_IMAGE}`,
      "RUN apt-get update && apt-get upgrade -y && apt-get install -y --no-install-recommends ca-certificates tzdata tini && rm -rf /var/lib/apt/lists/*",
      "RUN ln -sf /usr/share/zoneinfo/Asia/Seoul /etc/localtime",
      "ARG TARGETARCH",
      "",
      "WORKDIR /workspace",
      "COPY ./package.json ./bun.lock ./",
      "RUN bun install --production --frozen-lockfile",
      "",
      "COPY . .",
      writeDirsStep,
      "ENV PORT=8282",
      "ENV NODE_ENV=production",
      "ENV AKAN_PUBLIC_REPO_NAME=akanjs",
      "ENV AKAN_PUBLIC_SERVE_DOMAIN=akanjs.com",
      "ENV AKAN_PUBLIC_APP_NAME=portal",
      "ENV AKAN_PUBLIC_ENV=debug",
      "",
      "ENV AKAN_PUBLIC_DEFAULT_LOCALE=en",
      "ENV AKAN_PUBLIC_LOCALES=en,ko",
      "ENV AKAN_PUBLIC_API_PREFIX=/api",
      "ENV AKAN_PUBLIC_WS_PREFIX=/ws",
      "ENV AKAN_PUBLIC_OPERATION_MODE=cloud",
      "ENV AKAN_DATABASE_MODES=single",
      "ENV AKAN_LOG_TO_FILE=0",
      "ENV BUN_CONFIG_MAX_HTTP_REQUESTS=65535",
      "",
      "USER 1000:1000",
      'ENTRYPOINT ["tini","-s","--"]',
      'CMD ["bun","main.js"]',
    ];
    const lines = (text: string) => text.split("\n").filter((line) => line !== "" && !line.startsWith("#"));

    expect(lines(new AkanAppConfig(app, [], packageJson, {}, baseDevEnv).dockerfile)).toEqual(lines(before.join("\n")));
  });

  test("refuses a csr-less build that ships a native app", () => {
    expect(
      () => new AkanAppConfig(app, [], packageJson, { web: { csr: false }, native: { appName: "portal" } }, baseDevEnv),
    ).toThrow("the native apps ship that bundle");
  });

  test("installs only ca-certificates, tzdata and the init in the default image", () => {
    const config = new AkanAppConfig(app, [], packageJson, {}, baseDevEnv);

    expect(config.dockerfile).toContain(
      "RUN apt-get update && apt-get upgrade -y && apt-get install -y --no-install-recommends ca-certificates tzdata tini && rm -rf /var/lib/apt/lists/*",
    );
    // The Chromium/ffmpeg toolchain moved to per-app `preRuns`; keeping it here paid for it in every image.
    for (const dropped of ["libnss3", "ffmpeg", "build-essential", "redis", "xdg-utils"])
      expect(config.dockerfile).not.toContain(dropped);
  });

  test("pins the default image to the Bun release the repo runs, by the digest kept beside that version", () => {
    expect(rootPackageJson.engines.bun).toBe(BUN_IMAGE_PIN.version);
    expect(setupAction.inputs.bun.default).toBe(rootPackageJson.engines.bun);
    expect(setupAction.runs.steps[0]?.with?.["bun-version"]).toBe(`$\{{ inputs.bun }}`);
    expect(BUN_IMAGE_PIN.digest).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(DEFAULT_DOCKER_IMAGE).toBe(`oven/bun:${BUN_IMAGE_PIN.version}-slim@${BUN_IMAGE_PIN.digest}`);
  });

  test("runs the generated image as the bun user once every root step is done, owning only what it writes", () => {
    const config = new AkanAppConfig(
      app,
      [],
      packageJson,
      { docker: { preRuns: ["apt-get install -y ffmpeg"], postRuns: ["echo after"] } },
      baseDevEnv,
    );
    const instructions = config.dockerfile.split("\n").filter((line) => line !== "");
    const userAt = instructions.indexOf("USER 1000:1000");

    expect(instructions.filter((line) => line.startsWith("USER "))).toEqual(["USER 1000:1000"]);
    expect(instructions.slice(userAt + 1)).toEqual(['ENTRYPOINT ["tini","-s","--"]', 'CMD ["bun","main.js"]']);
    for (const rootStep of ["apt-get update", "apt-get install -y ffmpeg", "bun install", "echo after"])
      expect(instructions.findIndex((line) => line.includes(rootStep))).toBeLessThan(userAt);
    expect(instructions.filter((line) => line.includes("--chown"))).toEqual([]);
    expect(instructions[instructions.indexOf("COPY . .") + 1]).toBe(writeDirsStep);
    expect(instructions.filter((line) => line.includes("chown") && / \/workspace( |$)/.test(line))).toEqual([]);
  });

  test("runs installRuns in the layer of bun install, a lib's before the app's, so a deleted file reaches no layer", () => {
    const config = new AkanAppConfig(
      app,
      ["vision"],
      packageJson,
      {
        docker: {
          installRuns: [
            "find node_modules -name '*.map' -delete || true",
            { arm64: "rm -rf node_modules/a/linux/x64" },
          ],
        },
      },
      baseDevEnv,
      [],
      { externalLibs: [], docker: { preRuns: [], installRuns: ["rm -rf node_modules/a/darwin"], postRuns: [] } },
    );

    expect(config.dockerfile).toContain(
      [
        "RUN bun install --production --frozen-lockfile \\",
        "  && ( rm -rf node_modules/a/darwin ) \\",
        "  && ( find node_modules -name '*.map' -delete || true ) \\",
        '  && if [ "$TARGETARCH" = "arm64" ]; then     rm -rf node_modules/a/linux/x64;   fi',
        "# akan:app",
        "COPY . .",
      ].join("\n"),
    );
  });

  test("crossBuild installs on the build machine for the target, and the target's stage runs no bun", () => {
    const docker = { crossBuild: true, preRuns: ["echo pre"], installRuns: ["echo prune"], postRuns: ["echo post"] };
    const lines = new AkanAppConfig(app, [], packageJson, { docker }, baseDevEnv).dockerfile.split("\n");
    const target = lines.lastIndexOf(`FROM ${DEFAULT_DOCKER_IMAGE}`);

    expect(lines.slice(0, target)).toEqual([
      "# akan:dockerfile 1",
      "# akan:install-stage",
      `FROM --platform=$BUILDPLATFORM ${DEFAULT_DOCKER_IMAGE} AS install`,
      "ARG TARGETARCH",
      "WORKDIR /workspace",
      "COPY ./package.json ./bun.lock ./",
      'RUN bun install --production --frozen-lockfile --os linux --cpu "$(echo "$TARGETARCH" | sed s/amd64/x64/)" \\',
      "  && ( echo prune )",
      "# akan:base",
    ]);
    expect(lines.slice(target).filter((line) => line.includes("bun install"))).toEqual([]);
    expect(lines.slice(lines.indexOf("# akan:pre-runs"), lines.indexOf("COPY . .") + 1)).toEqual([
      "# akan:pre-runs",
      "RUN echo pre",
      "# akan:install",
      "WORKDIR /workspace",
      "COPY --from=install /workspace ./",
      "# akan:post-runs",
      "RUN echo post",
      "# akan:app",
      "COPY . .",
    ]);
  });

  test("crossBuild installs with the pinned image where each architecture names its own, and a local build still refuses", () => {
    const docker = { crossBuild: true, image: { arm64: "vendor/bun:arm64" } };
    const local = new AkanAppConfig(app, [], packageJson, { docker }, baseDevEnv).dockerfileFor("local");

    expect(local).toContain(
      `# akan:install-stage\nFROM --platform=$BUILDPLATFORM ${DEFAULT_DOCKER_IMAGE} AS install\n`,
    );
    expect(local).toContain(
      `FROM ${DEFAULT_DOCKER_IMAGE} AS amd64\nFROM vendor/bun:arm64 AS arm64\nFROM $TARGETARCH\nARG AKAN_ALLOW_LOCAL_IMAGE\n`,
    );
  });

  test("lays docker.env over the build's ENV lines in place, quoting a value Docker would split", () => {
    const docker = { env: { AKAN_PUBLIC_OPERATION_MODE: "edge", EDGE_MODE: "camera", MOTD: 'say "hi" there' } };
    const env = new AkanAppConfig(app, [], packageJson, { docker }, baseDevEnv).dockerfile
      .split("\n")
      .filter((line) => line.startsWith("ENV "));
    const plain = new AkanAppConfig(app, [], packageJson, {}, baseDevEnv).dockerfile
      .split("\n")
      .filter((line) => line.startsWith("ENV "));

    expect(env).toEqual([
      ...plain.map((line) =>
        line === "ENV AKAN_PUBLIC_OPERATION_MODE=cloud" ? "ENV AKAN_PUBLIC_OPERATION_MODE=edge" : line,
      ),
      "ENV EDGE_MODE=camera",
      'ENV MOTD="say \\"hi\\" there"',
    ]);
  });

  test("refuses a docker.env key that names no variable and a value holding a line break", () => {
    const configOf = (docker: object) => new AkanAppConfig(app, [], packageJson, { docker }, baseDevEnv);

    expect(() => configOf({ env: { "EDGE MODE": "camera" } })).toThrow('docker.env names "EDGE MODE"');
    expect(() => configOf({ variants: { edge: { env: { EDGE_MODE: "a\nb" } } } })).toThrow(
      "docker.variants.edge.env.EDGE_MODE holds a line break",
    );
  });

  test("a variant is the app's docker with its named fields replaced and its env laid over the app's, and a lib's steps reach it", () => {
    const tools = "curl -fsSL https://example.com/kubectl -o /usr/local/bin/kubectl";
    const docker = {
      preRuns: [tools],
      postRuns: ["echo post"],
      env: { REGION: "seoul", EDGE_MODE: "off" },
      variants: {
        edge: { preRuns: [], crossBuild: true, env: { AKAN_PUBLIC_OPERATION_MODE: "edge", EDGE_MODE: "camera" } },
      },
    };
    const lib = { externalLibs: [], docker: { preRuns: ["echo lib"], installRuns: [], postRuns: [] } };
    const config = new AkanAppConfig(app, ["vision"], packageJson, { docker }, baseDevEnv, [], lib);
    const edge = config.dockerfileFor("main", { variant: "edge" });

    expect(config.dockerVariants).toEqual({
      edge: {
        image: DEFAULT_DOCKER_IMAGE,
        preRuns: ["echo lib"],
        installRuns: [],
        postRuns: ["echo post"],
        command: ["bun", "main.js"],
        crossBuild: true,
        baseSetup: true,
        env: { REGION: "seoul", EDGE_MODE: "camera", AKAN_PUBLIC_OPERATION_MODE: "edge" },
      },
    });
    expect(config.dockerfileFor("main")).toContain("ENV EDGE_MODE=off\n");
    expect(config.dockerfileFor("main")).toContain(`RUN echo lib\nRUN ${tools}\n`);
    expect(config.dockerfileFor("main")).toContain("ENV AKAN_PUBLIC_OPERATION_MODE=cloud\n");
    expect(config.dockerfileFor("main")).toContain("ENV REGION=seoul\n");
    expect(edge).toContain(`# akan:install-stage\nFROM --platform=$BUILDPLATFORM ${DEFAULT_DOCKER_IMAGE} AS install\n`);
    expect(edge).toContain("RUN echo lib\n# akan:install\nWORKDIR /workspace\n");
    expect(edge).not.toContain("kubectl");
    expect(edge).toContain("ENV AKAN_PUBLIC_OPERATION_MODE=edge\n");
    expect(edge).toContain("ENV EDGE_MODE=camera\n");
    expect(edge).toContain("ENV REGION=seoul\n");
    expect(edge).not.toContain("EDGE_MODE=off");
  });

  test("refuses a variant name that cannot end a file name, and a variant nothing declares", () => {
    const configOf = (docker: string | object) => new AkanAppConfig(app, [], packageJson, { docker }, baseDevEnv);

    expect(() => configOf({ variants: { "Edge Box": {} } })).toThrow('docker.variants names "Edge Box"');
    expect(() => configOf({ variants: { edge: {} } }).dockerfileFor("main", { variant: "kiosk" })).toThrow(
      'declares no docker variant "kiosk"',
    );
    expect(configOf("FROM scratch").dockerVariants).toEqual({});
  });

  test("a variant's profile becomes its AKAN_ENV_PROFILE line and one of the profiles an image build carries", () => {
    const configOf = (docker: string | object) => new AkanAppConfig(app, [], packageJson, { docker }, baseDevEnv);
    const config = configOf({
      env: { EDGE_MODE: "camera" },
      variants: {
        edge: { profile: "edge", env: { AKAN_PUBLIC_OPERATION_MODE: "edge" } },
        kiosk: { profile: "edge" },
        desk: { profile: "desk" },
        plain: {},
      },
    });
    expect(dockerProfilesOf(config.dockerVariants)).toEqual(["edge", "desk"]);
    expect(config.dockerVariants.edge.env).toEqual({
      EDGE_MODE: "camera",
      AKAN_PUBLIC_OPERATION_MODE: "edge",
      AKAN_ENV_PROFILE: "edge",
    });
    expect(config.dockerfileFor("main", { variant: "edge" })).toContain("ENV AKAN_ENV_PROFILE=edge\n");
    expect(config.dockerfileFor("main", { variant: "plain" })).not.toContain("AKAN_ENV_PROFILE");
    expect(config.dockerfileFor("main")).not.toContain("AKAN_ENV_PROFILE");
    expect(dockerProfilesOf(configOf({}).dockerVariants)).toEqual([]);
    expect(dockerProfilesOf(configOf("FROM scratch").dockerVariants)).toEqual([]);
  });

  test("refuses a profile that is no profile name, and AKAN_ENV_PROFILE set as a plain env line", () => {
    const configOf = (docker: string | object) => new AkanAppConfig(app, [], packageJson, { docker }, baseDevEnv);
    expect(() => configOf({ variants: { edge: { profile: "Edge Box" } } })).toThrow(
      'docker.variants.edge.profile is "Edge Box", which is not a server env profile name',
    );
    expect(() => configOf({ env: { AKAN_ENV_PROFILE: "edge" } })).toThrow(
      "docker.env sets AKAN_ENV_PROFILE, which the build has to know to carry the profile: name it as docker.variants.<name>.profile",
    );
    expect(() => configOf({ variants: { edge: { env: { AKAN_ENV_PROFILE: "edge" } } } })).toThrow(
      "docker.variants.edge.env sets AKAN_ENV_PROFILE",
    );
  });

  test("opens the Dockerfile with its format and marks each section it wrote, so a tool finds one without matching its instructions", () => {
    const plain = dockerfileLayoutOf(new AkanAppConfig(app, [], packageJson, {}, baseDevEnv).dockerfile);
    expect(plain?.format).toBe(DOCKERFILE_FORMAT);
    expect([...(plain?.sections.keys() ?? [])]).toEqual(["base", "install", "app"]);
    expect(plain?.sections.get("install")).toEqual([
      "WORKDIR /workspace",
      "COPY ./package.json ./bun.lock ./",
      "RUN bun install --production --frozen-lockfile",
    ]);
    expect(plain?.sections.get("base")?.[0]).toBe(`FROM ${DEFAULT_DOCKER_IMAGE}`);
    expect(plain?.sections.get("app")?.at(-2)).toBe(`ENTRYPOINT ${JSON.stringify(DOCKER_INIT)}`);

    const docker = { crossBuild: true, preRuns: ["echo pre"], installRuns: ["echo prune"], postRuns: ["echo post"] };
    const every = dockerfileLayoutOf(new AkanAppConfig(app, [], packageJson, { docker }, baseDevEnv).dockerfile);
    expect([...(every?.sections.keys() ?? [])]).toEqual([...dockerfileSections]);
    expect(every?.sections.get("install")).toEqual(["WORKDIR /workspace", "COPY --from=install /workspace ./"]);
    expect(every?.sections.get("install-stage")?.at(-1)).toBe("  && ( echo prune )");
  });

  test("reads no layout from a Dockerfile it did not write, and the format of one a later version wrote", () => {
    expect(dockerfileLayoutOf('FROM oven/bun:1-slim\nCOPY . .\nCMD ["bun","main.js"]')).toBeNull();
    expect(dockerfileLayoutOf("# akan:base\nFROM scratch")).toBeNull();
    const later = dockerfileLayoutOf("# akan:dockerfile 7\n# akan:base\nFROM scratch\n# akan:warm\nRUN true");
    expect(later?.format).toBe(7);
    expect(later?.sections.get("warm")).toEqual(["RUN true"]);
  });

  test("baseSetup false leaves the base step to the image, which then has to be named for every architecture", () => {
    const configOf = (docker: object) => new AkanAppConfig(app, [], packageJson, { docker }, baseDevEnv);
    const baseOf = (docker: object) => dockerfileLayoutOf(configOf(docker).dockerfile)?.sections.get("base");

    expect(baseOf({})).toEqual([
      `FROM ${DEFAULT_DOCKER_IMAGE}`,
      `RUN apt-get update && apt-get upgrade -y && apt-get install -y --no-install-recommends ${DOCKER_BASE_PACKAGES.join(" ")} && rm -rf /var/lib/apt/lists/*`,
      "RUN ln -sf /usr/share/zoneinfo/Asia/Seoul /etc/localtime",
      "ARG TARGETARCH",
    ]);
    expect(baseOf({})?.slice(1, -1)).toEqual(DOCKER_BASE_RUNS.map((run) => `RUN ${run}`));
    expect(baseOf({ image: "registry.example.com/akan-base:1", baseSetup: false })).toEqual([
      "FROM registry.example.com/akan-base:1",
      "ARG TARGETARCH",
    ]);
    const edge = configOf({ variants: { edge: { image: "registry.example.com/akan-base:1", baseSetup: false } } });
    expect(edge.dockerfile).toContain("apt-get update");
    expect(edge.dockerfileFor("main", { variant: "edge" })).not.toContain("apt-get");

    expect(() => configOf({ baseSetup: false })).toThrow("docker.baseSetup is false, so docker.image has to name");
    expect(() => configOf({ baseSetup: false, image: { amd64: "registry.example.com/akan-base:1" } })).toThrow(
      "for every architecture",
    );
    expect(() => configOf({ variants: { edge: { baseSetup: false } } })).toThrow(
      "docker.variants.edge.baseSetup is false",
    );
  });

  test("the akanConfig entry carries the generator, for a tool that checks its edits against the installed one", async () => {
    const entry = await import("./index");
    expect(entry.dockerfileOf).toBe(dockerfileOf);
    expect(entry.dockerfileLayoutOf).toBe(dockerfileLayoutOf);
    expect(entry.DEFAULT_DOCKER_IMAGE).toBe(DEFAULT_DOCKER_IMAGE);
    expect(entry.DOCKER_INIT).toBe(DOCKER_INIT);
    expect(entry.DOCKERFILE_FORMAT).toBe(DOCKERFILE_FORMAT);
  });

  test("keeps a declared Dockerfile string verbatim", () => {
    const dockerfile = 'FROM oven/bun:1-slim\nCOPY . .\nCMD ["bun","main.js"]';
    const config = new AkanAppConfig(app, [], packageJson, { docker: dockerfile }, baseDevEnv);

    expect(config.docker).toBe(dockerfile);
    expect(config.dockerfile).toBe(dockerfile);
  });

  test("resolves the image parts, defaulting the command and the base image to the Bun the repo pins", () => {
    const config = new AkanAppConfig(app, [], packageJson, { docker: { preRuns: ["echo hi"] } }, baseDevEnv);

    expect(config.docker).toEqual({
      image: DEFAULT_DOCKER_IMAGE,
      preRuns: ["echo hi"],
      installRuns: [],
      postRuns: [],
      command: ["bun", "main.js"],
      crossBuild: false,
      baseSetup: true,
      env: {},
    });
  });

  test("creates production package json and reports missing external versions", () => {
    const config = new AkanAppConfig(app, [], packageJson, { externalLibs: ["@external/runtime"] }, baseDevEnv);

    expect(config.getProductionPackageJson({ scripts: { start: "bun main.js" } })).toMatchObject({
      name: "portal",
      main: "./main.js",
      scripts: { start: "bun main.js" },
      dependencies: {
        react: "19.0.0",
        "react-dom": "19.0.0",
        "react-server-dom-webpack": "19.0.0",
        "@external/runtime": "2.0.0",
      },
    });

    const brokenConfig = new AkanAppConfig(
      app,
      [],
      { ...packageJson, dependencies: { react: "19.0.0" } },
      { externalLibs: ["missing-lib"] },
      baseDevEnv,
    );
    expect(() => brokenConfig.getProductionPackageJson()).toThrow("Dependency missing-lib not found");
  });

  test("carries the root's overrides and resolutions, so the image resolves what the workspace locked", () => {
    const pinned = new AkanAppConfig(
      app,
      [],
      { ...packageJson, overrides: { "js-tokens": "2.0.0" }, resolutions: { ms: "2.0.0" } },
      {},
      baseDevEnv,
    );
    expect(pinned.getProductionPackageJson()).toMatchObject({
      overrides: { "js-tokens": "2.0.0" },
      resolutions: { ms: "2.0.0" },
    });
    const local = new AkanAppConfig(
      app,
      [],
      {
        ...packageJson,
        overrides: { "js-tokens": "2.0.0", patched: "file:./patches/patched", shared: "workspace:*" },
        resolutions: { ms: "link:../ms" },
      },
      {},
      baseDevEnv,
    ).getProductionPackageJson();
    expect(local.overrides).toEqual({ "js-tokens": "2.0.0" });
    expect(local).not.toHaveProperty("resolutions");
    const unpinned = new AkanAppConfig(app, [], packageJson, {}, baseDevEnv).getProductionPackageJson();
    expect(unpinned).not.toHaveProperty("overrides");
    expect(unpinned).not.toHaveProperty("resolutions");
  });

  test("falls back to akanjs package versions for built-in runtime dependencies", () => {
    const runtimeDependencies = {
      ...akanPackageJson.dependencies,
      ...akanPackageJson.peerDependencies,
    };
    const config = new AkanAppConfig(
      app,
      [],
      {
        name: "repo",
        version: "1.0.0",
        description: "repo",
        dependencies: {
          akanjs: "2.0.5-canary.0",
        },
      },
      {},
      baseDevEnv,
    );

    expect(config.getProductionPackageJson().dependencies).toEqual({
      react: runtimeDependencies.react,
      "react-dom": runtimeDependencies["react-dom"],
      "react-server-dom-webpack": runtimeDependencies["react-server-dom-webpack"],
    });
  });

  test("adds backend runtime packages by database mode", () => {
    const runtimeDependencies = {
      ...akanPackageJson.dependencies,
      ...akanPackageJson.peerDependencies,
    };
    //? Of the majors a driver works in, the first: `akan start` prints it in a command, which `||` would split.
    const ioredis = runtimeDependencies.ioredis.split(" || ")[0];
    const configOf = (database: { modes: ("single" | "multiple" | "cluster")[] }) =>
      new AkanAppConfig(app, [], packageJson, { database }, baseDevEnv);
    const dependenciesOf = (config: AkanAppConfig) => config.getProductionPackageJson().dependencies ?? {};
    const singleConfig = configOf({ modes: ["single"] });
    const multipleConfig = configOf({ modes: ["multiple"] });
    const clusterConfig = configOf({ modes: ["cluster"] });
    const edgeAndCloud = configOf({ modes: ["single", "cluster"] });

    for (const driver of ["ioredis", "bullmq", "postgres", "protobufjs"])
      expect(dependenciesOf(singleConfig)).not.toHaveProperty(driver);
    expect(dependenciesOf(multipleConfig)).toMatchObject({
      bullmq: runtimeDependencies.bullmq,
      ioredis,
    });
    expect(dependenciesOf(clusterConfig)).toMatchObject({
      bullmq: runtimeDependencies.bullmq,
      ioredis,
      postgres: runtimeDependencies.postgres,
    });
    // Redis replaced protobuf on the wire, so it ships with no mode.
    for (const config of [multipleConfig, clusterConfig])
      expect(dependenciesOf(config)).not.toHaveProperty("protobufjs");
    expect(dependenciesOf(multipleConfig)).not.toHaveProperty("postgres");
    // One image for an edge site and a cloud cluster carries both modes' drivers, and says which it carries.
    expect(dependenciesOf(edgeAndCloud)).toMatchObject({ postgres: runtimeDependencies.postgres });
    expect(edgeAndCloud.dockerfile).toContain("ENV AKAN_DATABASE_MODES=single,cluster");
    expect(singleConfig.dockerfile).toContain("ENV AKAN_DATABASE_MODES=single");
  });

  test("runs single when the app declares no mode", () => {
    expect(new AkanAppConfig(app, [], packageJson, {}, baseDevEnv).database.modes).toEqual(["single"]);
  });

  test("refuses a mode name that is not one of the three, naming the file", () => {
    expect(
      () => new AkanAppConfig(app, [], packageJson, { database: { modes: ["clsuter" as "cluster"] } }, baseDevEnv),
    ).toThrow("database.modes in apps/portal/akan.config.ts");
  });

  test("resolves a command's mode within the declared ones", () => {
    const previous = process.env.AKAN_DATABASE_MODE;
    try {
      const config = new AkanAppConfig(
        app,
        [],
        packageJson,
        { database: { modes: ["single", "cluster"] } },
        baseDevEnv,
      );
      delete process.env.AKAN_DATABASE_MODE;
      expect(config.resolveDatabaseMode()).toBe("single");
      process.env.AKAN_DATABASE_MODE = "cluster";
      expect(config.resolveDatabaseMode()).toBe("cluster");
      process.env.AKAN_DATABASE_MODE = "multiple";
      expect(() => config.resolveDatabaseMode()).toThrow('Add "multiple" to database.modes');
    } finally {
      if (previous === undefined) delete process.env.AKAN_DATABASE_MODE;
      else process.env.AKAN_DATABASE_MODE = previous;
    }
  });

  test("resolves database mode runtime packages and missing install specs", () => {
    const runtimeDependencies = {
      ...akanPackageJson.dependencies,
      ...akanPackageJson.peerDependencies,
    };
    const config = new AkanAppConfig(
      app,
      [],
      {
        name: "repo",
        version: "1.0.0",
        description: "repo",
        dependencies: {
          bullmq: "5.0.0",
        },
        devDependencies: {
          ioredis: "5.0.0",
        },
      },
      {},
      baseDevEnv,
    );

    expect(config.getDatabaseModeRuntimePackages("single")).toEqual([]);
    expect(config.getDatabaseModeRuntimePackages("multiple")).toEqual(["bullmq", "ioredis"]);
    expect(config.getDatabaseModeRuntimePackages("cluster")).toEqual(["bullmq", "ioredis", "postgres"]);
    expect(config.getMissingDatabaseModeDependencySpecs("multiple")).toEqual([]);
    expect(config.getMissingDatabaseModeDependencySpecs("cluster")).toEqual([
      `postgres@${runtimeDependencies.postgres}`,
    ]);
  });

  test("normalizes the native targets and validates base paths", () => {
    const config = new AkanAppConfig(
      app,
      [],
      packageJson,
      {
        routes: [{ basePath: "admin", domains: {} }],
        native: {
          appName: "Portal",
          appId: "com.portal.app",
          version: "1.0.0",
          buildNum: 3,
          targets: {
            admin: {
              basePath: "admin",
              indexPath: "/admin/home/",
              appName: "Portal Admin",
              appId: "com.portal.admin",
              buildNum: 8,
              permissions: ["camera"],
              deepLinks: { schemes: ["portal-admin", "portal-admin"], domains: ["https://Portal.Admin/"] },
              ios: { teamId: " TEAMID " },
              android: { sha256CertFingerprints: ["AA:BB", "AA:BB"] },
            },
          },
        },
      },
      baseDevEnv,
    );

    expect(config.native.targets.admin).toMatchObject({
      name: "admin",
      basePath: "admin",
      indexPath: "/admin/home",
      appName: "Portal Admin",
      appId: "com.portal.admin",
      version: "1.0.0",
      buildNum: 8,
      permissions: ["camera"],
      deepLinks: { schemes: ["portal-admin"], domains: ["portal.admin"] },
      ios: { teamId: "TEAMID" },
      android: { sha256CertFingerprints: ["AA:BB"] },
    });

    expect(
      () =>
        new AkanAppConfig(app, [], packageJson, { native: { targets: { bad: { basePath: "missing" } } } }, baseDevEnv),
    ).toThrow("unknown basePath");
  });

  test("a desktop server is true or { omit, profile, modules }, its lists trimmed, deduplicated and sorted", () => {
    const resolve = (server: unknown) =>
      new AkanAppConfig(app, [], packageJson, { native: { desktop: { server } } } as never, baseDevEnv).native.targets
        .default.desktop?.server;

    expect(resolve(true)).toBe(true);
    expect(resolve({ omit: [" rclnodejs", "protobufjs", "rclnodejs"] })).toEqual({ omit: ["protobufjs", "rclnodejs"] });
    expect(resolve({})).toEqual({ omit: [] });
    expect(() => resolve({ omit: "rclnodejs" })).toThrow("native.desktop.server.omit in apps/");
    expect(() => resolve({ exclude: ["rclnodejs"] })).toThrow("native.desktop.server.exclude in apps/");
    expect(resolve({ profile: "edge", modules: ["@edge", " edgeAgent"] })).toEqual({
      omit: [],
      profile: "edge",
      modules: ["@edge", "edgeAgent"],
    });
    expect(() => resolve({ profile: "../main" })).toThrow("native.desktop.server.profile in apps/");
    expect(() => resolve({ modules: "@edge" })).toThrow("native.desktop.server.modules in apps/");
  });

  test("a desktop server's env, restart and watchdog: secret-free, what the stage owns refused, a watchdog defaulted", () => {
    const resolve = (server: unknown) =>
      new AkanAppConfig(app, [], packageJson, { native: { desktop: { server } } } as never, baseDevEnv).native.targets
        .default.desktop?.server;

    expect(
      resolve({
        env: { CLOUD_ORIGIN: "https://cloud.example", ENROLL_KEY: "fleet" },
        restart: "forever",
        watchdog: true,
      }),
    ).toEqual({
      omit: [],
      env: { CLOUD_ORIGIN: "https://cloud.example", ENROLL_KEY: "fleet" },
      restart: "forever",
      watchdog: { intervalMs: 10_000, failures: 3 },
    });
    expect(resolve({ restart: 8, watchdog: { failures: 5 } })).toMatchObject({
      restart: 8,
      watchdog: { intervalMs: 10_000, failures: 5 },
    });
    expect(() => resolve({ env: { SLACK_WEBHOOK_URL: "https://hooks" } })).toThrow("SLACK_WEBHOOK_URL");
    for (const key of ["AKAN_MODULES", "AKAN_MCP", "AKAN_SHUTDOWN_TIMEOUT_MS", "AKAN_MIGRATE_AT_START"])
      expect(() => resolve({ env: { [key]: "1" } })).toThrow(`sets ${key}, which the carried server's stage owns`);
    expect(() => resolve({ env: { PORT: 1 } })).toThrow("must be an object of strings");
    expect(() => resolve({ restart: 0 })).toThrow('must be "forever" or a count');
    for (const watchdog of [{ intervalMs: -1 }, null, 5, [], { interval: 5_000 }])
      expect(() => resolve({ watchdog })).toThrow(
        "native.desktop.server.watchdog in apps/portal/akan.config.ts must be",
      );
  });

  test("a desktop server migrates nothing until it is asked to: all, or from one migration on", () => {
    const resolve = (migrate: unknown) =>
      new AkanAppConfig(app, [], packageJson, { native: { desktop: { server: { migrate } } } } as never, baseDevEnv)
        .native.targets.default.desktop?.server;

    expect(resolve(undefined)).toEqual({ omit: [] });
    expect(resolve(false)).toEqual({ omit: [] });
    expect(resolve(true)).toEqual({ omit: [], migrate: true });
    expect(resolve({ from: " 202610211000_orderToppings " })).toEqual({
      omit: [],
      migrate: { from: "202610211000_orderToppings" },
    });
    for (const migrate of ["202610211000_orderToppings", null, {}, { from: "" }, { from: "202610211000_a", to: "b" }])
      expect(() => resolve(migrate)).toThrow("native.desktop.server.migrate in apps/portal/akan.config.ts must be");
  });

  test("an app without basePaths has one target, default, with no basePath and the section's settings", () => {
    const config = new AkanAppConfig(
      app,
      [],
      packageJson,
      { native: { indexPath: "/explore", desktop: { server: true } } },
      baseDevEnv,
    );

    expect(Object.keys(config.native.targets)).toEqual(["default"]);
    expect(config.native.targets.default.basePath).toBeUndefined();
    expect(config.native.targets.default).toMatchObject({ indexPath: "/explore", desktop: { server: true } });
  });

  test("a platform section may name its own indexPath, normalized like the section's", () => {
    const config = new AkanAppConfig(
      app,
      [],
      packageJson,
      {
        native: {
          indexPath: "/mobile",
          ios: { indexPath: "cockpit/" },
          desktop: { indexPath: " / ", server: true },
        },
      },
      baseDevEnv,
    );

    expect(config.native.targets.default).toMatchObject({
      indexPath: "/mobile",
      ios: { indexPath: "/cockpit" },
      desktop: { indexPath: "/", server: true },
    });
    expect(config.native.targets.default.android).toBeUndefined();
  });

  test("a target takes the native section with its own fields over it: objects merge, lists and values replace", () => {
    const config = new AkanAppConfig(
      app,
      [],
      packageJson,
      {
        native: {
          fileName: "portal",
          plugins: ["iap"],
          ios: { infoPlist: { ITSAppUsesNonExemptEncryption: false }, files: { "sound.caf": "assets/sound.caf" } },
          android: {
            manifest: ["<queries/>"],
            googleServices: "secrets/google-services.json",
            files: { "res/raw/chime.mp3": "assets/chime.mp3" },
          },
          targets: {
            default: {
              plugins: ["share"],
              ios: { files: { "extra.caf": "assets/extra.caf" }, hideFormAccessoryBar: true },
              android: { manifest: ["<uses-feature/>"] },
            },
          },
        },
      },
      baseDevEnv,
    );

    expect(config.native.targets.default).toMatchObject({
      fileName: "portal",
      plugins: ["share"],
      ios: {
        infoPlist: { ITSAppUsesNonExemptEncryption: false },
        files: { "sound.caf": "assets/sound.caf", "extra.caf": "assets/extra.caf" },
        hideFormAccessoryBar: true,
      },
      android: {
        manifest: ["<uses-feature/>"],
        googleServices: "secrets/google-services.json",
        files: { "res/raw/chime.mp3": "assets/chime.mp3" },
      },
    });
  });

  test("gives every target the section's updates, a target overriding a field", () => {
    const updates = { url: "https://releases.example.com/portal", publicKey: "key=" };
    const config = new AkanAppConfig(
      app,
      [],
      packageJson,
      { native: { updates, targets: { default: {}, pilot: { updates: { channel: "pilot" } } } } },
      baseDevEnv,
    );

    expect(config.native.targets.default.updates).toEqual(updates);
    expect(config.native.targets.pilot.updates).toEqual({ ...updates, channel: "pilot" });
    expect(
      () =>
        new AkanAppConfig(
          app,
          [],
          packageJson,
          { native: { targets: { pilot: { updates: { channel: "pilot" } } } } },
          baseDevEnv,
        ),
    ).toThrow("native.targets.pilot.updates in apps/portal/akan.config.ts has no url or publicKeys");
    expect(
      () => new AkanAppConfig(app, [], packageJson, { native: { updates: { channel: "pilot" } } }, baseDevEnv),
    ).toThrow("native.updates in apps/portal/akan.config.ts has no url or publicKeys.");
  });

  test("takes the page policy, the opener's links and the release checks from akan.config.ts into the native build", () => {
    const updates = { url: "https://releases.example.com/portal", publicKey: "key=", expiresIn: 86_400 };
    const native = new AkanAppConfig(
      app,
      [],
      packageJson,
      {
        native: {
          csp: { "connect-src": ["https://upload.example.com"] },
          openUrls: ["https://*.example.com/*"],
          updates,
          targets: {
            default: {},
            kiosk: { csp: false, openUrls: ["*"], updates: { windowsSigners: ["AB12"] } },
          },
        },
      },
      baseDevEnv,
    ).native;
    const build = (name: string) =>
      NativeConfig.build({
        appPath: "/repo/apps/portal",
        target: native.targets[name] as NonNullable<(typeof native.targets)[string]>,
        webDir: "/web",
        contributions: [],
        locales: ["en"],
        platform: "windows",
        publicEnv: { AKAN_PUBLIC_APP_NAME: "portal", AKAN_PUBLIC_ENV: "main", AKAN_PUBLIC_SERVE_DOMAIN: "example.com" },
      }).config;
    const opener = (config: ReturnType<typeof build>) =>
      config.capabilities?.[0]?.permissions.find((permission) => JSON.stringify(permission).includes("opener"));

    const store = build("default");
    expect(store.security?.csp).toMatchObject({
      "connect-src": expect.arrayContaining(["https://upload.example.com"]),
    });
    expect(opener(store)).toEqual({ identifier: "opener:default", allow: [{ url: "https://*.example.com/*" }] });
    expect(store.updates).toMatchObject({ expiresIn: 86_400 });
    expect(store.updates).not.toHaveProperty("windowsSigners");

    const kiosk = build("kiosk");
    expect(kiosk.security).toBeUndefined();
    expect(opener(kiosk)).toBe("opener:default");
    expect(kiosk.updates).toMatchObject({ expiresIn: 86_400, windowsSigners: ["AB12"] });
  });

  test("refuses updates holding both publicKey and publicKeys, a target's own key beside the section's list included", () => {
    const url = "https://releases.example.com/portal";
    const resolve = (native: object) =>
      new AkanAppConfig(app, [], packageJson, { native } as never, baseDevEnv).native.targets;

    expect(() =>
      resolve({
        updates: { url, publicKeys: ["a="] },
        targets: { store: {}, pilot: { updates: { publicKey: "p=" } } },
      }),
    ).toThrow(
      "native.targets.pilot.updates in apps/portal/akan.config.ts has both publicKey and publicKeys, native.updates merged in",
    );
    expect(() => resolve({ updates: { url, publicKey: "a=", publicKeys: ["b="] } })).toThrow(
      "native.updates in apps/portal/akan.config.ts has both publicKey and publicKeys: give one.",
    );
    expect(
      resolve({
        updates: { url, publicKeys: ["a="] },
        targets: { store: {}, pilot: { updates: { publicKeys: ["p="] } } },
      }).pilot.updates,
    ).toEqual({ url, publicKeys: ["p="] });
  });

  test("merges the desktop settings field by field, the target winning", () => {
    const config = new AkanAppConfig(
      app,
      [],
      packageJson,
      {
        native: {
          desktop: { recovery: "reload", window: { fullscreen: true } },
          targets: { default: { desktop: { window: { skipTaskbar: true } } } },
        },
      },
      baseDevEnv,
    );

    expect(config.native.targets.default.desktop).toEqual({
      recovery: "reload",
      window: { fullscreen: true, skipTaskbar: true },
    });
  });

  test("merges the section's push and privacy into each target field by field; an icon object is one value", () => {
    const publicKey = Buffer.alloc(32, 7).toString("base64");
    const config = new AkanAppConfig(
      app,
      [],
      packageJson,
      {
        native: {
          updates: { url: "https://updates.example.com/portal", publicKey },
          icon: { image: "assets/icon.png", backgroundColor: "#000000" },
          android: { push: { color: "#ff5a5f" } },
          ios: { privacy: { tracking: false } },
          targets: {
            default: {},
            beta: {
              updates: { channel: "beta" },
              icon: { image: "assets/beta.png" },
              android: { push: { smallIcon: "assets/noti.png" } },
            },
          },
        },
      },
      baseDevEnv,
    );

    expect(config.native.targets.default.updates).toEqual({ url: "https://updates.example.com/portal", publicKey });
    expect(config.native.targets.beta).toMatchObject({
      updates: { url: "https://updates.example.com/portal", publicKey, channel: "beta" },
      android: { push: { color: "#ff5a5f", smallIcon: "assets/noti.png" } },
      ios: { privacy: { tracking: false } },
    });
    expect(config.native.targets.beta.icon).toEqual({ image: "assets/beta.png" });
  });

  test("refuses `mobile` and every setting that moved, naming where it went", () => {
    const make = (config: Record<string, unknown>) => () =>
      new AkanAppConfig(app, [], packageJson, config as never, baseDevEnv);

    expect(make({ mobile: { appName: "portal" } })).toThrow("declares `mobile`, which is now `native`");
    expect(make({ native: { assets: { icon: "assets/icon.png" } } })).toThrow(
      "native.assets in apps/portal/akan.config.ts has moved: icon and splash sit directly in the native section.",
    );
    expect(make({ native: { targets: { default: { native: { desktop: { server: true } } } } } })).toThrow(
      "native.targets.default.native in apps/portal/akan.config.ts has moved",
    );
    expect(make({ native: { files: { "ios/sound.caf": "assets/sound.caf" } } })).toThrow(
      "native.files in apps/portal/akan.config.ts has moved: ios.files",
    );
    expect(make({ native: { deepLinks: { ios: { teamId: "TEAMID" } } } })).toThrow(
      "native.deepLinks.ios in apps/portal/akan.config.ts has moved: ios.teamId.",
    );
    expect(make({ native: { android: { files: { "App/x.json": "x.json" } } } })).toThrow(
      'native.android.files["App/x.json"] in apps/portal/akan.config.ts must land at res/<type>/<file> or assets/<path>.',
    );
    expect(make({ native: { targets: { kiosk: { ios: { files: { "../x.caf": "x.caf" } } } } } })).toThrow(
      'native.targets.kiosk.ios.files["../x.caf"] in apps/portal/akan.config.ts must land at <path in the app bundle>.',
    );
    expect(make({ native: { ios: { scheme: "App" } } })).toThrow(
      "native.ios.scheme in apps/portal/akan.config.ts is not a native setting",
    );
    expect(make({ native: { server: { url: "http://x" } } })).toThrow(
      "native.server in apps/portal/akan.config.ts is not a native setting",
    );
    expect(make({ native: { desktop: { dmg: { backgroundImage: "bg.png" } } } })).toThrow(
      "native.desktop.dmg.backgroundImage in apps/portal/akan.config.ts is not a native setting",
    );
    expect(make({ native: { desktop: { msix: { name: "Acme.Board" } } } })).toThrow(
      "native.desktop.msix.name in apps/portal/akan.config.ts is not a native setting. Known: identity, publisher.",
    );
    expect(make({ native: { targets: { kiosk: { serverUrl: { local: "http://localhost:8282" } } } } })).toThrow(
      "native.targets.kiosk.serverUrl.local in apps/portal/akan.config.ts is not a native setting. Known: debug, develop, main.",
    );
    expect(
      make({ native: { targets: { staff: { allowedServerOrigins: { local: ["https://*.x.example"] } } } } }),
    ).toThrow(
      "native.targets.staff.allowedServerOrigins.local in apps/portal/akan.config.ts is not a native setting. Known: debug, develop, main.",
    );
    expect(make({ native: { desktop: { externalView: { origins: ["https://board.example"] } } } })).toThrow(
      "native.desktop.externalView.origins in apps/portal/akan.config.ts is not a native setting. Known: allowOrigins, evaluate, sendKey.",
    );
    expect(
      make({
        native: {
          desktop: { externalView: { allowOrigins: ["https://board.example"], evaluate: true, sendKey: true } },
        },
      }),
    ).not.toThrow();
    expect(make({ native: { desktop: { print: { file: true } } } })).toThrow(
      "native.desktop.print.file in apps/portal/akan.config.ts is not a native setting. Known: sendFile, sendRaw.",
    );
    expect(make({ native: { desktop: { print: { sendFile: true, sendRaw: true } } } })).not.toThrow();
  });

  test("what other apps may send names the page that shows it", () => {
    const make = (incoming: object) => () =>
      new AkanAppConfig(app, [], packageJson, { native: { incoming } } as never, baseDevEnv);
    expect(make({ share: { text: true } })).toThrow("native.incoming in apps/portal/akan.config.ts has no page");
    expect(make({ page: "incoming", share: { text: true } })).toThrow("has no page");
    expect(make({ page: "/incoming", share: { images: true } })).toThrow(
      "native.incoming.share.images in apps/portal/akan.config.ts is not a native setting. Known: text, links, files, maxFiles.",
    );
    expect(make({ page: "/incoming" })).toThrow("native.incoming in apps/portal/akan.config.ts takes nothing");
    const board = { name: "Board", mime: "application/vnd.acme.board", extensions: ["board"], role: "owner" };
    expect(make({ page: "/incoming", documents: [{ ...board, icon: "x.png" }] })).toThrow(
      "native.incoming.documents[0].icon in apps/portal/akan.config.ts is not a native setting. Known: name, mime, extensions, role, uti.",
    );
    expect(make({ page: "/incoming", documents: [board] })).not.toThrow();
    expect(make({ page: "/incoming", share: { text: true } })).not.toThrow();
  });

  test("a misspelled key of a shortcut names the place and what it takes", () => {
    const make = (shortcut: object) => () =>
      new AkanAppConfig(app, [], packageJson, { native: { shortcuts: [shortcut] } } as never, baseDevEnv);
    const compose = { id: "compose", title: "New note", url: "/note/new" };
    expect(make({ ...compose, href: "/note/new" })).toThrow(
      "native.shortcuts[0].href in apps/portal/akan.config.ts is not a native setting. Known: id, title, icon, url, phrases.",
    );
    expect(make({ ...compose, icon: { sfSymbol: "square.and.pencil" } })).toThrow(
      "native.shortcuts[0].icon.sfSymbol in apps/portal/akan.config.ts is not a native setting. Known: image, symbol.",
    );
    expect(make({ ...compose, icon: { symbol: "square.and.pencil" } })).not.toThrow();
  });

  test("the key check knows every setting the native config types declare", () => {
    const unlisted: [
      Unlisted<AkanNativeSettings, typeof nativeKeys.native>,
      Unlisted<AkanNativeIosConfig, typeof nativeKeys.ios>,
      Unlisted<AkanNativeAndroidConfig, typeof nativeKeys.android>,
      Unlisted<AkanNativeDesktopConfig, typeof nativeKeys.desktop>,
      Unlisted<AkanNativeDesktopServerConfig, typeof nativeKeys.desktopServer>,
      Unlisted<AkanNativeDmgConfig, typeof nativeKeys.dmg>,
      Unlisted<NonNullable<AkanNativeDesktopConfig["msix"]>, typeof nativeKeys.msix>,
      Unlisted<NonNullable<AkanNativeDesktopConfig["externalView"]>, typeof nativeKeys.externalView>,
      Unlisted<NonNullable<AkanNativeDesktopConfig["print"]>, typeof nativeKeys.print>,
      Unlisted<AkanNativeDeepLinks, typeof nativeKeys.deepLinks>,
      Unlisted<NonNullable<AkanNativeSettings["localNetwork"]>, typeof nativeKeys.localNetwork>,
      Unlisted<NonNullable<AkanNativeSettings["health"]>, typeof nativeKeys.health>,
      Unlisted<NonNullable<AkanNativeSettings["widgets"]>, typeof nativeKeys.widgets>,
      Unlisted<NonNullable<AkanNativeSettings["incoming"]>, typeof nativeKeys.incoming>,
      Unlisted<NonNullable<NonNullable<AkanNativeSettings["incoming"]>["share"]>, typeof nativeKeys.incomingShare>,
      Unlisted<
        NonNullable<NonNullable<AkanNativeSettings["incoming"]>["documents"]>[number],
        typeof nativeKeys.incomingDocument
      >,
      Unlisted<NonNullable<AkanNativeSettings["shortcuts"]>[number], typeof nativeKeys.shortcut>,
      Unlisted<
        NonNullable<NonNullable<AkanNativeSettings["shortcuts"]>[number]["icon"]>,
        typeof nativeKeys.shortcutIcon
      >,
      Unlisted<NonNullable<AkanNativeSettings["serverUrl"]>, typeof nativeKeys.serverUrl>,
      Unlisted<NonNullable<AkanNativeSettings["allowedServerOrigins"]>, typeof nativeKeys.allowedServerOrigins>,
    ] extends [
      never,
      never,
      never,
      never,
      never,
      never,
      never,
      never,
      never,
      never,
      never,
      never,
      never,
      never,
      never,
      never,
      never,
      never,
      never,
      never,
    ]
      ? "none"
      : "some" = "none";
    expect(unlisted).toBe("none");

    const infoPlist = { NSCameraUsageDescription: "화상 회의에 카메라를 씁니다." };
    const config = new AkanAppConfig(
      app,
      [],
      packageJson,
      { native: { targets: { desk: { desktop: { infoPlist } } } } } as never,
      baseDevEnv,
    );
    expect(config.native.targets.desk?.desktop?.infoPlist).toEqual(infoPlist);
  });

  test("native.audit is the app's, not a target's", () => {
    const nativeOf = (native: object) =>
      new AkanAppConfig(app, [], packageJson, { native } as never, baseDevEnv).native;
    expect(nativeOf({ audit: false }).audit).toBe(false);
    expect(nativeOf({}).audit).toBeUndefined();
    expect(() => nativeOf({ targets: { desk: { audit: false } } })).toThrow("native.targets.desk.audit");
  });

  test("derives a repo-scoped default appId and records an explicit native section", () => {
    const withoutNative = new AkanAppConfig(app, [], packageJson, {}, baseDevEnv);
    expect(withoutNative.native.appId).toBe("com.akanjs.portal");
    expect(withoutNative.hasNativeConfig).toBe(false);

    const withNative = new AkanAppConfig(app, [], packageJson, { native: { version: "2.0.0" } }, baseDevEnv);
    expect(withNative.native.appId).toBe("com.akanjs.portal");
    expect(withNative.hasNativeConfig).toBe(true);
  });
});

describe("deriveDefaultAppId", () => {
  test("sanitizes org/app names into a valid reverse-DNS bundle id", () => {
    expect(deriveDefaultAppId("my-org", "myapp")).toBe("com.myorg.myapp");
    expect(deriveDefaultAppId("Acme Corp", "Store")).toBe("com.acmecorp.store");
    // Empty org and digit-leading segments stay valid package identifiers.
    expect(deriveDefaultAppId("", "app")).toBe("com.app.app");
    expect(deriveDefaultAppId("123repo", "9app")).toBe("com.app123repo.app9app");
  });
});

describe("AkanAppConfig lib externalLibs", () => {
  test("merges lib-declared external libs into the app's own, deduped", () => {
    const libAwarePackageJson: PackageJson = {
      ...packageJson,
      dependencies: { ...packageJson.dependencies, puppeteer: "24.0.0" },
    };
    const config = new AkanAppConfig(
      app,
      ["shared"],
      libAwarePackageJson,
      { externalLibs: ["@external/runtime"] },
      baseDevEnv,
      [],
      { externalLibs: ["@external/runtime", "puppeteer"], docker: { preRuns: [], installRuns: [], postRuns: [] } },
    );

    expect(config.externalLibs).toEqual(["@external/runtime", "puppeteer"]);
    expect(config.getProductionPackageJson().dependencies).toMatchObject({
      "@external/runtime": "2.0.0",
      puppeteer: "24.0.0",
    });
  });

  test("reads them off every workspace lib config on load", async () => {
    const config = await loadExtAppConfig(
      "akan-config-libext-",
      "export default { externalLibs: ['shiki'] };\n",
      "export default { externalLibs: ['puppeteer'] };\n",
    );

    expect(config.externalLibs).toEqual(["shiki", "puppeteer"]);
  });
});

describe("AkanAppConfig lib docker runs", () => {
  const libDocker = (preRuns: string[], postRuns: string[] = [], installRuns: string[] = []) => ({
    externalLibs: [],
    docker: { preRuns, installRuns, postRuns },
  });

  test("runs lib steps before the app's own, deduped", () => {
    const config = new AkanAppConfig(
      app,
      ["shared"],
      packageJson,
      { docker: { preRuns: ["apt-get install -y ffmpeg", "echo app"], postRuns: ["echo app-post"] } },
      baseDevEnv,
      [],
      libDocker(["apt-get install -y ffmpeg", "echo lib"], ["echo lib-post"]),
    );

    expect(config.docker).toMatchObject({
      preRuns: ["apt-get install -y ffmpeg", "echo lib", "echo app"],
      postRuns: ["echo lib-post", "echo app-post"],
    });
    expect(config.dockerfile).toContain("RUN echo lib\nRUN echo app\n");
    expect(config.dockerfile.match(/RUN apt-get install -y ffmpeg/g)).toHaveLength(1);
  });

  test("drops them when the app hands over a whole Dockerfile", () => {
    const config = new AkanAppConfig(
      app,
      ["shared"],
      packageJson,
      { docker: "FROM scratch" },
      baseDevEnv,
      [],
      libDocker(["echo lib"]),
    );

    expect(config.dockerfile).toBe("FROM scratch");
  });

  test("reads them off every workspace lib config on load", async () => {
    const config = await loadExtAppConfig(
      "akan-config-libdocker-",
      "export default {};\n",
      "export default { docker: { preRuns: ['echo from-lib'], postRuns: [{ arm64: 'echo arm-only' }] } };\n",
    );

    expect(config.dockerfile).toContain("RUN echo from-lib");
    expect(config.dockerfile).toContain('RUN if [ "$TARGETARCH" = "arm64"');
  });
});

describe("AkanAppConfig assets", () => {
  test("holds an app's own paths, and a lib's under the folder its public files are mounted at", async () => {
    const config = await loadExtAppConfig(
      "akan-config-assets-",
      "export default { assets: { webOnly: ['/downloads/', 'press/**/*.zip', 'downloads'], keepFonts: ['fonts/A.woff2'] } };\n",
      "export default { assets: { webOnly: ['skills'], keepFonts: ['fonts/B.woff2'] } };\n",
    );

    expect(config.assets).toEqual({
      pruneFonts: true,
      keepFonts: ["fonts/A.woff2", "libs/extlib/fonts/B.woff2"],
      webOnly: ["downloads", "press/**/*.zip", "libs/extlib/skills"],
    });
  });
});

describe("AkanAppConfig trustedDependencies and bin", () => {
  const sha256 = "b".repeat(64);
  const libBin = { ffmpeg: { "linux-x64": { url: "https://files.test/ffmpeg.tar.xz", sha256, file: "bin/ffmpeg" } } };

  test("the production package.json trusts the app's and its libs' packages, and nothing when none are named", () => {
    const withTrusted = new AkanAppConfig(
      app,
      [],
      packageJson,
      { trustedDependencies: [" rclnodejs ", "sharp"] },
      baseDevEnv,
      [],
      {
        externalLibs: [],
        trustedDependencies: ["sharp", "@serialport/bindings-cpp"],
        docker: { preRuns: [], installRuns: [], postRuns: [] },
      },
    );
    expect(withTrusted.getProductionPackageJson().trustedDependencies).toEqual([
      "rclnodejs",
      "sharp",
      "@serialport/bindings-cpp",
    ]);
    expect(new AkanAppConfig(app, [], packageJson, {}, baseDevEnv).getProductionPackageJson()).not.toHaveProperty(
      "trustedDependencies",
    );
    expect(() => new AkanAppConfig(app, [], packageJson, { trustedDependencies: [""] }, baseDevEnv)).toThrow(
      "apps/portal/akan.config.ts: trustedDependencies lists package names",
    );
  });

  test("keeps the app's bin apart from each lib's, with paths made absolute where they were declared", () => {
    const config = new AkanAppConfig(
      { name: "portal", cwdPath: "/repo/apps/portal" } as never,
      [],
      packageJson,
      { bin: { ffmpeg: { "darwin-arm64": { path: "tools/ffmpeg" } } } },
      baseDevEnv,
      [],
      {
        externalLibs: [],
        docker: { preRuns: [], installRuns: [], postRuns: [] },
        bin: [{ lib: "media", bin: libBin }],
      },
    );
    expect(config.bin).toEqual({
      ffmpeg: { "darwin-arm64": { path: path.resolve("/repo/apps/portal/tools/ffmpeg") } },
    });
    expect(config.libBins).toEqual([{ lib: "media", bin: libBin }]);
    expect(
      new AkanLibConfig({ name: "media", cwdPath: "/repo/libs/media" } as never, {
        bin: { ffprobe: { "linux-x64": { path: "../../tools/ffprobe" } } },
      }).bin,
    ).toEqual({ ffprobe: { "linux-x64": { path: path.resolve("/repo/tools/ffprobe") } } });
  });

  test("reads them off every workspace lib config on load", async () => {
    const config = await loadExtAppConfig(
      "akan-config-libbin-",
      "export default { trustedDependencies: ['sharp'] };\n",
      `export default { trustedDependencies: ['rclnodejs'], bin: ${JSON.stringify(libBin)} };\n`,
    );
    expect(config.trustedDependencies).toEqual(["sharp", "rclnodejs"]);
    expect(config.libBins).toEqual([{ lib: "extlib", bin: libBin }]);
  });
});

describe("AkanLibConfig", () => {
  test("uses empty external libs by default and preserves explicit libs", () => {
    const lib = { name: "shared" } as never;
    expect(new AkanLibConfig(lib, {}).externalLibs).toEqual([]);

    const config: LibConfigInput = {
      externalLibs: ["firebase-admin"],
    };
    expect(new AkanLibConfig(lib, config).externalLibs).toEqual(["firebase-admin"]);
  });

  test("defaults docker runs to empty lists and preserves declared ones", () => {
    const lib = { name: "shared" } as never;
    expect(new AkanLibConfig(lib, {}).docker).toEqual({ preRuns: [], installRuns: [], postRuns: [] });
    expect(new AkanLibConfig(lib, { docker: { preRuns: ["echo lib"], installRuns: ["rm -rf a"] } }).docker).toEqual({
      preRuns: ["echo lib"],
      installRuns: ["rm -rf a"],
      postRuns: [],
    });
  });
});

describe("AkanAppConfig.importConfigModule", () => {
  test("busting the import cache re-evaluates an edited config module", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "akan-config-bust-"));
    try {
      const configPath = path.join(root, "akan.config.ts");
      fs.writeFileSync(configPath, "export default { basePaths: ['first'] };\n");
      const first = await AkanAppConfig.importConfigModule<{ basePaths: string[] }>(root);
      expect(first.basePaths).toEqual(["first"]);

      fs.writeFileSync(configPath, "export default { basePaths: ['second'] };\n");
      const stale = await AkanAppConfig.importConfigModule<{ basePaths: string[] }>(root);
      expect(stale.basePaths).toEqual(["first"]);

      const busted = await AkanAppConfig.importConfigModule<{ basePaths: string[] }>(root, {
        bustImportCache: true,
      });
      expect(busted.basePaths).toEqual(["second"]);
    } finally {
      TestFolders.removeNow(root);
    }
  });
});

describe("AkanAppConfig.from", () => {
  test("a busted reload re-reads an edited lib config", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "akan-config-lib-bust-"));
    try {
      const libConfigPath = path.join(root, "libs/extlib/akan.config.ts");
      fs.mkdirSync(path.join(root, "apps/extapp"), { recursive: true });
      fs.mkdirSync(path.join(root, "libs/extlib"), { recursive: true });
      fs.writeFileSync(
        path.join(root, "apps/extapp/akan.config.ts"),
        "export default { preview: { signIn: async () => ({ jwt: 'token' }), examples: ['/chat/1'] } };\n",
      );
      fs.writeFileSync(libConfigPath, "export default { externalLibs: ['first'] };\n");
      fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "extrepo", version: "1.0.0" }));
      fs.writeFileSync(path.join(root, ".env"), "AKAN_PUBLIC_REPO_NAME=extrepo\nAKAN_PUBLIC_SERVE_DOMAIN=ext.test\n");
      const workspace = WorkspaceExecutor.fromRoot({ workspaceRoot: root, repoName: "extrepo" });
      const app = AppExecutor.from(workspace, "extapp");
      const config = await AkanAppConfig.from(app);
      expect(config.externalLibs).toEqual(["first"]);
      expect(config.preview.examples).toEqual(["/chat/1"]);
      expect(await config.preview.signIn?.({ origin: "http://localhost:8282", as: null })).toEqual({ jwt: "token" });

      fs.writeFileSync(libConfigPath, "export default { externalLibs: ['second'] };\n");
      expect((await AkanAppConfig.from(app, { bustImportCache: true })).externalLibs).toEqual(["second"]);
    } finally {
      TestFolders.removeNow(root);
    }
  });
});

describe("pipeline and workspace keys in app and lib configs", () => {
  test("an app's pipeline is dropped before the instance exists, so it never reaches akan.app.json", async () => {
    const config = await loadExtAppConfig(
      "akan-config-app-keys-",
      'export default { externalLibs: ["ext-a"], pipeline: { stages: [{ use: "build" }] } };\n',
      "export default {};\n",
    );
    expect(config.externalLibs).toContain("ext-a");
    expect("pipeline" in config).toBe(false);
    expect(Object.keys(JSON.parse(JSON.stringify(config)) as object)).not.toContain("pipeline");
  });

  test("an app refuses the workspace's subspace setting", async () => {
    const loading = loadExtAppConfig(
      "akan-config-subspace-",
      "export default { subspace: { subspaces: [] } };\n",
      "export default {};\n",
    );
    await expect(loading).rejects.toThrow("a workspace setting");
  });

  test("a lib takes neither a pipeline nor a subspace", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "akan-config-lib-keys-"));
    try {
      const lib = { name: "extlib", cwdPath: root } as never;
      fs.writeFileSync(path.join(root, "akan.config.ts"), "export default { pipeline: { stages: [] } };\n");
      await expect(AkanLibConfig.from(lib)).rejects.toThrow("which a lib does not take");
      fs.writeFileSync(path.join(root, "akan.config.ts"), "export default { subspace: { subspaces: [] } };\n");
      await expect(AkanLibConfig.from(lib, { bustImportCache: true })).rejects.toThrow("a workspace setting");
    } finally {
      TestFolders.removeNow(root);
    }
  });

  test("a lib's refused key fails the app's load instead of skipping the lib and its docker steps", async () => {
    const loading = loadExtAppConfig(
      "akan-config-lib-refused-",
      "export default {};\n",
      "export default { docker: { preRuns: ['apt-get install -y ffmpeg'] }, pipeline: { stages: [] } };\n",
    );
    await expect(loading).rejects.toThrow("libs/extlib/akan.config.ts declares `pipeline`, which a lib does not take");
  });

  test("a lib config that fails to load is still skipped with a warning, the app loading without it", async () => {
    const config = await loadExtAppConfig(
      "akan-config-lib-broken-",
      "export default { externalLibs: ['shiki'] };\n",
      'throw new Error("half-written");\nexport default {};\n',
    );
    expect(config.externalLibs).toEqual(["shiki"]);
  });
});
