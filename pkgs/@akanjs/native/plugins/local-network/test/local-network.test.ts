import { afterEach, describe, expect, test } from "bun:test";
import { AkanNativeError } from "../../../packages/core/src/index.ts";
import { installMockHost, type MockHost } from "../../../packages/core/src/testing.ts";
import type { DesktopContext } from "../../../packages/desktop/src/plugin.ts";
import { createDesktopLocalNetwork } from "../src/desktop.ts";
import { localNetwork } from "../src/index.ts";

let host: MockHost | null = null;
const permissionsBefore = Object.getOwnPropertyDescriptor(navigator, "permissions");
afterEach(() => {
  host?.uninstall();
  host = null;
  if (permissionsBefore) Object.defineProperty(navigator, "permissions", permissionsBefore);
  else Reflect.deleteProperty(navigator, "permissions");
});

const browserWith = (query: (descriptor: { name: string }) => Promise<unknown>) =>
  Object.defineProperty(navigator, "permissions", { value: { query }, configurable: true });

describe("local-network", () => {
  test("a browser that knows the permission tells its state, another one nothing", async () => {
    const asked: string[] = [];
    browserWith(async ({ name }) => {
      asked.push(name);
      return { state: "prompt" };
    });
    expect(await localNetwork.checkPermission()).toEqual({ access: "prompt" });
    expect(await localNetwork.requestPermission()).toEqual({ access: "prompt" });
    expect(asked).toEqual(["local-network", "local-network"]);
    browserWith(async () => {
      throw new TypeError("'local-network' is not a valid enum value of type PermissionName.");
    });
    expect(await localNetwork.checkPermission()).toEqual({ access: "unknown" });
  });

  test("the desktops: macOS tells no app the answer, Windows and Linux ask nothing", async () => {
    const ctx = {} as DesktopContext;
    for (const [platform, access] of [
      ["darwin", "unknown"],
      ["win32", "granted"],
      ["linux", "granted"],
    ] as const) {
      const { methods } = createDesktopLocalNetwork(platform);
      expect(await methods.checkPermission?.(undefined, ctx)).toEqual({ access });
      expect(await methods.requestPermission?.(undefined, ctx)).toEqual({ access });
    }
  });

  test("a phone's answer reaches the page, and so does a refusal of an app that never named it", async () => {
    host = installMockHost({
      platform: "android",
      plugins: {
        "local-network": {
          methods: {
            checkPermission: () => ({ access: "prompt-with-rationale" }),
            requestPermission: () => {
              throw new AkanNativeError("NOT_ALLOWED", "localNetwork.access");
            },
          },
        },
      },
    });
    expect(await localNetwork.checkPermission()).toEqual({ access: "prompt-with-rationale" });
    expect(await localNetwork.requestPermission().catch((e: { code?: string }) => e.code)).toBe("NOT_ALLOWED");
  });
});
