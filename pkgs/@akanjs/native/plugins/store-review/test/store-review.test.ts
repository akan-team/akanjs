import { afterEach, describe, expect, test } from "bun:test";
import { pluginDecls } from "../../../packages/cli/src/lib/native-plugins.ts";
import { type AkanNativeError, isAkanNativeError } from "../../../packages/core/src/index.ts";
import { installMockHost, type MockHost } from "../../../packages/core/src/testing.ts";
import { type DesktopContext, limitExternalOpens } from "../../../packages/desktop/src/plugin.ts";
import manifest from "../native-plugin.json";
import desktop from "../src/desktop.ts";
import { storeReview } from "../src/index.ts";

let host: MockHost | null = null;
afterEach(() => {
  host?.uninstall();
  host = null;
});

const onDesktop = async (method: "request" | "openPage", args: unknown, ctx: object) =>
  await (desktop.methods[method] as (args: unknown, ctx: DesktopContext) => Promise<unknown>)(
    args,
    ctx as DesktopContext,
  );

describe("store-review", () => {
  test("manifest: a sheet on iOS, macOS and Windows, a page of the Store app on Windows", () => {
    const plugin = { spec: "store-review", dir: `${import.meta.dir}/..`, manifest: manifest as never };
    const methods = (platform: "ios" | "macos" | "windows" | "linux") =>
      (pluginDecls([plugin], platform)["store-review"] as { methods: string[] }).methods;
    expect(pluginDecls([plugin], "ios")).toEqual({ "store-review": { methods: ["request"], events: [] } });
    expect(pluginDecls([plugin], "android")).toEqual({});
    expect([methods("macos"), methods("windows"), methods("linux")]).toEqual([
      ["request"],
      ["request", "openPage"],
      [],
    ]);
  });

  test("a desktop app asks over the calling window, and says when it is built for the sandbox", async () => {
    const calls: unknown[][] = [];
    const ask = async (app: object) => {
      const shell = async (...call: unknown[]) => {
        calls.push(call);
        return { asked: true };
      };
      return await onDesktop("request", undefined, { app, window: 3, shell });
    };
    expect(await ask({ id: "com.example.app" })).toEqual({ asked: true });
    await ask({ id: "com.example.app", sandboxed: true });
    expect(calls).toEqual([
      ["review.request", { window: 3, sandboxed: false }],
      ["review.request", { window: 3, sandboxed: true }],
    ]);
  });

  test("Windows opens the Store app by the Store ID, and by nothing else", async () => {
    limitExternalOpens(false);
    const opened: unknown[][] = [];
    const shell = async (...call: unknown[]) => void opened.push(call);
    await onDesktop("openPage", { productId: "9WZDNCRFHVJL" }, { shell });
    for (const args of [undefined, {}, { productId: "" }, { productId: "9WZDNCRFHVJL&mode=mini" }, { productId: 9 }]) {
      const answer = onDesktop("openPage", args, { shell });
      expect(await answer.catch((error: AkanNativeError) => error.code)).toBe("INVALID_ARGS");
    }
    expect(opened).toEqual([["shell.open", { url: "ms-windows-store://review/?ProductId=9WZDNCRFHVJL" }]]);
    limitExternalOpens(true);
  });

  test("iOS answers whether the store was asked", async () => {
    host = installMockHost({
      platform: "ios",
      plugins: { "store-review": { methods: { request: () => ({ asked: true }) } } },
    });
    expect(storeReview.isSupported("request")).toBe(true);
    expect(await storeReview.request()).toEqual({ asked: true });
  });

  test("an app without the plugin or its platform's part is refused as UNSUPPORTED", async () => {
    for (const platform of ["web", "android", "macos", "windows", "linux"] as const) {
      host = installMockHost({ platform, plugins: {} });
      expect(storeReview.isSupported("request")).toBe(false);
      expect(isAkanNativeError(await storeReview.request().catch((error: unknown) => error), "UNSUPPORTED")).toBe(true);
      host.uninstall();
    }
  });
});
