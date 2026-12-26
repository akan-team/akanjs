import { describe, expect, test } from "bun:test";
import path from "node:path";
import { resolveAcl } from "../../native/packages/cli/src/lib/acl";
import { createDispatcher } from "../../native/packages/desktop/src/dispatcher";
import filesystemManifest from "../../native/plugins/filesystem/native-plugin.json";
import { createDesktopFilesystem } from "../../native/plugins/filesystem/src/desktop";
import httpManifest from "../../native/plugins/http/native-plugin.json";
import { createDesktopHttp } from "../../native/plugins/http/src/desktop";
import type { AkanNativeTarget } from "../akanConfig";
import { tempDirs } from "../test/testHelpers";
import type { DesktopServerBundle } from "./desktopServerStage";
import type { NativePlatform } from "./mobileTarget";
import { NativeConfig } from "./nativeConfig";

const makeTempRoot = tempDirs("akan-native-scopes-");
const platforms: NativePlatform[] = ["ios", "android", "macos", "windows", "linux"];

const build = (
  setting: Partial<AkanNativeTarget>,
  platform: NativePlatform = "macos",
  desktopServer?: DesktopServerBundle,
) =>
  NativeConfig.build({
    appPath: "/repo/apps/minimal",
    target: {
      name: "default",
      appName: "minimal",
      appId: "com.minimal.dev.app",
      version: "0.0.1",
      buildNum: 1,
      ...setting,
    },
    webDir: "/web",
    contributions: [],
    locales: ["en"],
    platform,
    desktopServer,
    publicEnv: { AKAN_PUBLIC_ENV: "main" },
  });

type Permissions = NonNullable<ReturnType<typeof build>["config"]["capabilities"]>[number]["permissions"];
const permissionsOf = (plugin: string, permissions: Permissions = []) =>
  permissions.filter((permission) =>
    (typeof permission === "string" ? permission : permission.identifier).startsWith(`${plugin}:`),
  );

const appOf = (setting: Partial<AkanNativeTarget>, dir: string) => {
  const permissions = build(setting).config.capabilities?.[0]?.permissions;
  const acl = resolveAcl(
    [
      {
        identifier: "app",
        permissions: [...permissionsOf("http", permissions), ...permissionsOf("filesystem", permissions)],
      },
    ],
    [
      { spec: "http", dir: "/plugins/http", manifest: httpManifest as never },
      { spec: "filesystem", dir: "/plugins/filesystem", manifest: filesystemManifest as never },
    ],
    "macos",
  );
  const base = (name: string) => path.join(dir, name);
  const dispatcher = createDispatcher(
    [
      createDesktopHttp(),
      createDesktopFilesystem(() => ({
        data: base("data"),
        cache: base("cache"),
        documents: base("documents"),
        temp: base("temp"),
      })),
    ],
    {
      app: { id: "com.minimal.dev.app", name: "minimal", version: "0.0.1", build: 1 },
      appDataDir: dir,
      emit: () => undefined,
      registerFile: () => ({ url: "", mime: "", size: 0 }),
    },
    { acl },
  );
  return async (plugin: string, method: string, args: object): Promise<unknown> => {
    const answer = await dispatcher.handle(JSON.stringify({ v: 1, id: 1, plugin, method, args }));
    return answer.ok ? answer.result : answer.error.code;
  };
};

describe("the servers http may reach", () => {
  const allowed = (csp: AkanNativeTarget["csp"], platform?: NativePlatform) =>
    permissionsOf("http", build({ plugins: ["http"], csp }, platform).config.capabilities?.[0]?.permissions);
  const http = (...urls: string[]) => [{ identifier: "http:default", allow: urls.map((url) => ({ url })) }];

  test("are the ones the page may fetch from, on every platform", () => {
    for (const platform of platforms) {
      expect(allowed(undefined, platform)).toEqual(http("https://*:*"));
      expect(allowed({ "connect-src": ["http://10.0.0.5:8080"] }, platform)).toEqual(
        http("https://*:*", "http://10.0.0.5:8080"),
      );
      expect(allowed("connect-src 'self' https://api.example.com", platform)).toEqual(http("https://api.example.com"));
      expect(allowed(false, platform)).toEqual(http("https://*:*", "http://*:*"));
    }
  });

  test("leave out the server a desktop app carries, which its page reaches with fetch", () => {
    const carried = (csp?: AkanNativeTarget["csp"]) =>
      build({ plugins: ["http"], csp }, "macos", { dir: "/srv", entry: "main.js", env: {} }).config;
    const own = carried();
    expect(own.security?.csp).toMatchObject({ "connect-src": expect.arrayContaining(["http://127.0.0.1:*"]) });
    expect(permissionsOf("http", own.capabilities?.[0]?.permissions)).toEqual(http("https://*:*"));
    const named = carried({ "connect-src": ["http://127.0.0.1:9100"] });
    expect(permissionsOf("http", named.capabilities?.[0]?.permissions)).toEqual(
      http("https://*:*", "http://127.0.0.1:9100"),
    );
    const whole = carried("connect-src 'self' https://api.example.com http://127.0.0.1:*");
    expect(permissionsOf("http", whole.capabilities?.[0]?.permissions)).toEqual(http("https://api.example.com"));
  });

  test("http answers an app that lists it, and transfers needs no listing of it", () => {
    const urls = [{ url: "https://*:*" }];
    const allowed = (setting: Partial<AkanNativeTarget>, id: string) =>
      permissionsOf(id, build(setting).config.capabilities?.[0]?.permissions);
    const background: AkanNativeTarget["background"] = ["transfers"];
    expect(allowed({ background }, "http")).toEqual([{ identifier: "http:default", allow: [] }]);
    expect(allowed({ background }, "transfers")).toEqual([{ identifier: "transfers:default", allow: urls }]);
    expect(allowed({ background, plugins: ["http"] }, "http")).toEqual([{ identifier: "http:default", allow: urls }]);
  });

  test("the build says when there is none", () => {
    const warnings = (setting: Partial<AkanNativeTarget>) => build(setting).warnings;
    expect(warnings({ plugins: ["http"], csp: "strict" })).toEqual([
      "Native target 'default': connect-src of native.csp names no server for http, so every request is refused (NOT_ALLOWED).",
    ]);
    expect(warnings({ background: ["transfers"], csp: "connect-src 'self' wss://a.example" })).toEqual([
      "Native target 'default': connect-src of native.csp names no server for transfers, so every request is refused (NOT_ALLOWED).",
    ]);
    expect(warnings({ plugins: ["http"], background: ["transfers"], csp: "strict" })).toEqual([
      "Native target 'default': connect-src of native.csp names no server for http and transfers, so every request is refused (NOT_ALLOWED).",
    ]);
    expect(warnings({ plugins: ["http"] })).toEqual([]);
    expect(warnings({ csp: "strict" })).toEqual([]);
  });

  test("a desktop app gets the answer of a listed server alone, over a redirect too", async () => {
    const seen: string[] = [];
    const serve = (name: string) =>
      Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch: (request) => {
          const { pathname, searchParams } = new URL(request.url);
          seen.push(`${name}${pathname}`);
          const to = searchParams.get("to");
          return to ? Response.redirect(to) : new Response(name);
        },
      });
    using listed = serve("listed");
    using other = serve("other");
    const call = appOf({ plugins: ["http"], csp: { "connect-src": [listed.url.origin] } }, await makeTempRoot());
    const request = (url: string) => call("http", "request", { url });

    expect(await request(`${listed.url.origin}/answer`)).toMatchObject({ status: 200, data: "listed" });
    expect(await request(`${other.url.origin}/answer`)).toBe("NOT_ALLOWED");
    expect(await request(`${listed.url.origin}/away?to=${other.url.origin}/answer`)).toBe("NOT_ALLOWED");
    expect(await request(`${listed.url.origin}/near?to=${listed.url.origin}/end`)).toMatchObject({ data: "listed" });
    expect(seen).toEqual(["listed/answer", "listed/away", "listed/near", "listed/end"]);
  });
});

describe("the links that leave the app", () => {
  const shell = (openUrls?: string[], csp?: AkanNativeTarget["csp"]) => {
    const { config, warnings } = build({ openUrls, csp });
    return { schemes: config.security?.shell?.externalSchemes, warnings };
  };

  test("another app's scheme leaves once native.openUrls names it", () => {
    expect(shell()).toEqual({ schemes: undefined, warnings: [] });
    expect(shell(["*"])).toEqual({ schemes: undefined, warnings: [] });
    expect(shell(["https://*:*", "SMS:*", "maps://*", "maps://seoul"])).toEqual({
      schemes: ["sms", "maps"],
      warnings: [],
    });
    expect(shell(["sms:*"], false).schemes).toEqual(["sms"]);
  });

  test("the build says which can not", () => {
    expect(shell(["sms:*", "file:*", "intent:*"])).toEqual({
      schemes: ["sms"],
      warnings: ["Native target 'default': native.openUrls names file:, intent:, and such a link never leaves an app."],
    });
  });
});

describe("the documents folder", () => {
  const allowed = (documentPaths?: string[], platform?: NativePlatform) =>
    permissionsOf(
      "filesystem",
      build({ plugins: ["filesystem"], documentPaths }, platform).config.capabilities?.[0]?.permissions,
    );

  test("opens for the globs native.documentPaths lists, on every platform", () => {
    for (const platform of platforms) {
      expect(allowed(undefined, platform)).toEqual(["filesystem:default"]);
      expect(allowed(["My App/**", "report-*.csv"], platform)).toEqual([
        "filesystem:default",
        {
          identifier: "filesystem:default",
          allow: [
            { base: "documents", path: "My App/**" },
            { base: "documents", path: "report-*.csv" },
          ],
        },
      ]);
    }
  });

  test("an iPhone shows it in Files only when the app's own Info.plist entries say so", () => {
    expect(build({ plugins: ["filesystem"], documentPaths: ["**"] }, "ios").config.native).toBeUndefined();
  });

  test("a glob that can match nothing below the folder stops the build, and one no plugin reads is named", () => {
    for (const glob of ["", "/My App/**", "~/Documents/**", "My App\\**", "../**", "My App/../**", "./My App/**"])
      expect(() => allowed([glob])).toThrow(`native.documentPaths holds "${glob}"`);
    expect(allowed(["..drafts/**"])).toHaveLength(2);
    expect(build({ documentPaths: ["**"] }).warnings).toEqual([
      "Native target 'default': native.documentPaths is for filesystem, which the app does not have: add it to native.plugins.",
    ]);
  });

  test("a desktop app writes there where a glob says so, and in its own folders as before", async () => {
    const write = async (documentPaths: string[] | undefined, base: string, file: string) => {
      const call = appOf({ plugins: ["filesystem"], documentPaths }, await makeTempRoot());
      return (await call("filesystem", "writeFile", { base, path: file, data: "x", recursive: true })) ?? "written";
    };
    expect(await write(undefined, "documents", "My App/a.txt")).toBe("NOT_ALLOWED");
    expect(await write(["My App/**"], "documents", "My App/2026/a.txt")).toBe("written");
    expect(await write(["My App/**"], "documents", "Taxes/a.txt")).toBe("NOT_ALLOWED");
    expect(await write(["My App/**"], "documents", "My App/.key")).toBe("NOT_ALLOWED");
    expect(await write(["**"], "documents", "Taxes/a.txt")).toBe("written");
    expect(await write(["My App/**"], "data", "a.txt")).toBe("written");
  });
});
