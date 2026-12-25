import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import path from "node:path";
import type { App } from "../command";
import { NativeApi, type NativeBuildApiModule } from "./nativeApi";
import { NativeLibraries } from "./nativeLibraries";
import { NativePluginFolders } from "./nativePluginFolders";

const repoRoot = path.resolve(import.meta.dir, "../../../..");

afterEach(() => {
  mock.restore();
});

describe("osv.dev", () => {
  test("is asked unless the command or the app's config says no", async () => {
    const lockLibraries = mock(async ({ audit }: { audit?: boolean }) => audit);
    spyOn(NativeApi, "load").mockResolvedValue({ lockLibraries } as unknown as NativeBuildApiModule);
    const asks = async (native: { audit?: boolean }, options?: { audit?: boolean }) => {
      const app = { cwdPath: "/w/apps/shop", getConfig: async () => ({ native: { ...native, targets: {} } }) };
      return (await NativeLibraries.lock(app as unknown as App, options)) as unknown as boolean;
    };
    expect(await asks({})).toBe(true);
    expect(await asks({}, { audit: false })).toBe(false);
    expect(await asks({ audit: false })).toBe(false);
    expect(await asks({ audit: false }, { audit: true })).toBe(false);
  });
});

describe("the libs Akan ships", () => {
  test("bring no outside native library to the apps that use them", async () => {
    const api = await NativeApi.load(path.join(repoRoot, "apps/minimal"));
    const folders = await Promise.all(
      ["shared", "util"].map((lib) => NativePluginFolders.in(path.join(repoRoot, "libs", lib), `libs/${lib}`)),
    );
    const unnamed = folders.flat().flatMap(({ android }) => android ?? []);
    const outside = api.outsideLibraries({ appDir: repoRoot, plugins: [], shipped: [], unnamed });
    expect(outside.flat()).toEqual([]);
  });
});
