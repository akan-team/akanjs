import { afterEach, describe, expect, test } from "bun:test";
import { pluginDecls } from "../../../packages/cli/src/lib/native-plugins.ts";
import { isAkanNativeError } from "../../../packages/core/src/index.ts";
import { installMockHost, type MockHost } from "../../../packages/core/src/testing.ts";
import manifest from "../native-plugin.json";
import { storeReview } from "../src/index.ts";

let host: MockHost | null = null;
afterEach(() => {
  host?.uninstall();
  host = null;
});

describe("store-review", () => {
  test("manifest: iOS alone has the sheet", () => {
    const plugin = { spec: "store-review", dir: `${import.meta.dir}/..`, manifest: manifest as never };
    expect(pluginDecls([plugin], "ios")).toEqual({ "store-review": { methods: ["request"], events: [] } });
    expect(pluginDecls([plugin], "android")).toEqual({});
    expect(pluginDecls([plugin], "macos")).toEqual({});
  });

  test("iOS answers whether the store was asked", async () => {
    host = installMockHost({
      platform: "ios",
      plugins: { "store-review": { methods: { request: () => ({ asked: true }) } } },
    });
    expect(storeReview.isSupported("request")).toBe(true);
    expect(await storeReview.request()).toEqual({ asked: true });
  });

  test("every other platform is refused as UNSUPPORTED", async () => {
    for (const platform of ["web", "android", "macos", "windows", "linux"] as const) {
      host = installMockHost({ platform, plugins: {} });
      expect(storeReview.isSupported("request")).toBe(false);
      expect(isAkanNativeError(await storeReview.request().catch((error: unknown) => error), "UNSUPPORTED")).toBe(true);
      host.uninstall();
    }
  });
});
