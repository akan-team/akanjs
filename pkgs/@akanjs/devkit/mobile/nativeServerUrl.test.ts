import { describe, expect, test } from "bun:test";
import path from "node:path";
import type { AkanRouteConfig } from "akanjs";
import { tempDirs, writeText } from "../test/testHelpers";
import { NativeServerUrl } from "./nativeServerUrl";

const makeTempRoot = tempDirs("akan-native-server-");

const routes: AkanRouteConfig[] = [
  { domains: { main: ["portal.example.com"] } },
  { basePath: "/admin/", domains: { main: ["*.admin.example.com", "admin.example.com"], develop: [] } },
];
const inlined = { AKAN_PUBLIC_ENV: "main", AKAN_PUBLIC_SERVE_DOMAIN: "acme.example" };
const resolve = (over: Partial<Parameters<typeof NativeServerUrl.resolve>[0]> = {}) =>
  NativeServerUrl.resolve({
    env: "main",
    target: { name: "admin", basePath: "admin" },
    routes,
    inlined,
    appName: "portal",
    devPort: 8284,
    carried: false,
    ...over,
  });

describe("NativeServerUrl", () => {
  test("a cloud build calls the first callable domain the routes give the target's basePath", () => {
    expect(resolve()).toEqual({ url: "https://admin.example.com", source: "routes" });
    expect(resolve({ target: { name: "default" } })).toEqual({ url: "https://portal.example.com", source: "routes" });
  });

  test("the target's serverUrl for the env wins over the routes, and an empty env falls back to the default host", () => {
    expect(
      resolve({ target: { name: "admin", basePath: "admin", serverUrl: { main: "https://api.example.com/" } } }),
    ).toEqual({ url: "https://api.example.com", source: "target" });
    expect(resolve({ env: "develop" })).toEqual({ url: "https://portal-develop.acme.example", source: "fallback" });
  });

  test("the servers a build may switch to are its env's https origins, a wildcard only as the first label", () => {
    const target = {
      name: "staff",
      allowedServerOrigins: { main: ["https://*.Hub.example", "https://hub.example/"], develop: [] },
    };
    expect(NativeServerUrl.allowedOrigins(target, "main")).toEqual(["https://*.hub.example", "https://hub.example"]);
    expect(NativeServerUrl.allowedOrigins(target, "develop")).toEqual([]);
    expect(NativeServerUrl.allowedOrigins(target, "debug")).toEqual([]);
    expect(NativeServerUrl.allowedOrigins(target, "local")).toEqual([]);
    for (const bad of [
      "http://*.hub.example",
      "https://*",
      "https://a.*.hub.example",
      "https://*hub.example",
      "https://hub.example/api",
      "hub.example",
      7,
    ])
      expect(() =>
        NativeServerUrl.allowedOrigins({ name: "staff", allowedServerOrigins: { main: [bad as string] } }, "main"),
      ).toThrow("Native target 'staff': allowedServerOrigins.main");
    expect(() =>
      NativeServerUrl.allowedOrigins(
        { name: "staff", allowedServerOrigins: { main: "https://*.hub.example" as unknown as string[] } },
        "main",
      ),
    ).toThrow("must be a list of origins");
  });

  test("a serverUrl that is not an http(s) origin stops the build with the setting it came from", () => {
    for (const bad of ["api.example.com", "ftp://api.example.com", "https://api.example.com/v1"])
      expect(() => resolve({ target: { name: "admin", serverUrl: { main: bad } } })).toThrow(
        "Native target 'admin': serverUrl.main",
      );
  });

  test("an inlined AKAN_PUBLIC_SERVER_URL, a local build and a carried server each decide before the config", () => {
    const declared = { name: "admin", basePath: "admin", serverUrl: { main: "https://api.example.com" } };
    const pinned = { ...inlined, AKAN_PUBLIC_SERVER_URL: "http://192.168.0.20:8080/" };
    expect(resolve({ target: declared, inlined: pinned })).toEqual({
      url: "http://192.168.0.20:8080",
      source: "public-env",
    });
    expect(resolve({ env: "local" })).toEqual({ url: "http://localhost:8284", source: "local" });
    expect(resolve({ target: declared, carried: true })).toEqual({ url: null, source: "carried" });
  });

  test("only an address the build chose goes into the runtime env; the inlined pin and the default are left to the page", () => {
    expect(NativeServerUrl.runtimeEnv(resolve())).toEqual({ PUBLIC_AKAN_SERVER_URL: "https://admin.example.com" });
    expect(NativeServerUrl.runtimeEnv(resolve({ env: "local" }))).toEqual({
      PUBLIC_AKAN_SERVER_URL: "http://localhost:8284",
    });
    expect(NativeServerUrl.runtimeEnv(resolve({ env: "develop" }))).toEqual({});
    expect(
      NativeServerUrl.runtimeEnv(resolve({ inlined: { AKAN_PUBLIC_SERVER_URL: "https://x.example.com" } })),
    ).toEqual({});
    expect(NativeServerUrl.runtimeEnv(resolve({ carried: true }))).toEqual({});
  });

  test("a pack that calls another server than its store build is a problem, read from either record", async () => {
    const root = await makeTempRoot();
    const bundle = async (name: string, web: object) => {
      const file = path.join(root, `${name}.json`);
      await writeText(file, JSON.stringify({ schema: 1, web: { hash: "w", files: 1, ...web } }));
      return file;
    };
    const legacy = await bundle("legacy", { publicEnv: inlined });
    const pinned = await bundle("pinned", {
      publicEnv: { ...inlined, AKAN_PUBLIC_SERVER_URL: "https://a.example.com/" },
    });
    const same = await bundle("same", { serverUrl: "https://portal-main.acme.example" });
    const moved = await bundle("moved", { serverUrl: "https://portal.example.com" });
    const unknown = await bundle("unknown", {});

    expect(await NativeServerUrl.problemAgainst(legacy, same, "portal")).toBeNull();
    expect(await NativeServerUrl.problemAgainst(legacy, moved, "portal")).toBe(
      "it calls https://portal.example.com, the store build https://portal-main.acme.example (name https://portal-main.acme.example in the target's serverUrl or AKAN_PUBLIC_SERVER_URL)",
    );
    expect(await NativeServerUrl.problemAgainst(pinned, moved, "portal")).toContain(
      "the store build https://a.example.com",
    );
    expect(await NativeServerUrl.problemAgainst(unknown, moved, "portal")).toBeNull();
  });
});
