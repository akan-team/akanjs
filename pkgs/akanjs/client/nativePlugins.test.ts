import { describe, expect, test } from "bun:test";
import path from "node:path";
import { pagePluginIds, SHIM_SCRIPT, shimDrift } from "../../@akanjs/native/scripts/akanjs-shims";

const akanjs = path.resolve(import.meta.dir, "..");

describe("akanjs/client/native/<plugin>", () => {
  test("every builtin plugin with a page API has its generated path and export, and nothing else does", () => {
    expect(pagePluginIds().length).toBeGreaterThan(0);
    expect({ ...shimDrift(akanjs), fix: SHIM_SCRIPT }).toEqual({ stale: [], extra: [], fix: SHIM_SCRIPT });
  });

  test("the package's exports hold no wildcard", async () => {
    const { exports } = (await Bun.file(path.join(akanjs, "package.json")).json()) as {
      exports: Record<string, unknown>;
    };
    expect(Object.keys(exports).filter((subpath) => subpath.includes("*"))).toEqual([]);
  });

  test("resolves through the package's exports to the plugin's page API", async () => {
    const window = await import("akanjs/client/native/window");
    const shortcut = await import("akanjs/client/native/global-shortcut");
    expect(typeof window.appWindow.setFullscreen).toBe("function");
    expect(typeof shortcut.globalShortcut.register).toBe("function");
  });
});
