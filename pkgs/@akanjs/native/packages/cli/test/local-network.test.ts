import { describe, expect, test } from "bun:test";
import { validateConfig } from "../src/api.ts";
import type { AkanNativeConfig } from "../src/config.ts";
import { nativeApi, nativeApiHash } from "../src/lib/compat.ts";
import { unknownConfigKeys } from "../src/lib/configkeys.ts";
import { localNetworkPermissions, localNetworkPlist, localNetworkProblems } from "../src/lib/local-network.ts";
import { macosInfoPlistEntries } from "../src/platforms/macos.ts";

const text = "Shop requires access to the local network to connect to devices near you.";

describe("localNetwork", () => {
  test("an app that does not name it, or names it false, declares nothing on any platform", () => {
    for (const config of [undefined, {}, { access: false }]) {
      expect(localNetworkPermissions(config, 37)).toEqual([]);
      expect(localNetworkPlist(config, "Shop")).toEqual({});
      expect(localNetworkProblems(config)).toEqual([]);
    }
  });

  test("access: Android's permission at target 37 alone, Apple's usage text always", () => {
    expect(localNetworkPermissions({ access: true }, 36)).toEqual([]);
    expect(localNetworkPermissions({ access: true }, 37)).toEqual(["android.permission.ACCESS_LOCAL_NETWORK"]);
    expect(localNetworkPlist({ access: true }, "Shop")).toEqual({ NSLocalNetworkUsageDescription: text });
  });

  test("the app's own usage text replaces the one written for it", () => {
    const entries = (config: Partial<AkanNativeConfig>) =>
      macosInfoPlistEntries({
        config: { app: { name: "Shop" }, permissions: {}, usageDescriptions: {}, ...config } as never,
        plugins: [],
      });
    expect(entries({})).toEqual({});
    expect(entries({ localNetwork: { access: true } })).toEqual({ NSLocalNetworkUsageDescription: text });
    const own = { NSLocalNetworkUsageDescription: "Prints receipts." };
    expect(entries({ localNetwork: { access: true }, usageDescriptions: own })).toEqual(own);
    expect(entries({ localNetwork: { access: true }, native: { macos: { infoPlist: own } } })).toEqual(own);
  });

  test("a wrong setting is told", () => {
    expect(localNetworkProblems(true as never)).toEqual(["localNetwork must be an object like { access: true }"]);
    expect(localNetworkProblems({ access: "yes" as never })).toEqual([
      'localNetwork.access must be true or false (got "yes")',
    ]);
    expect(unknownConfigKeys({ localNetwork: { acess: true } })).toHaveLength(1);
    expect(validateConfig({ localNetwork: { access: 1 } } as never, { appDir: "/nowhere" })).toContain(
      "localNetwork.access must be true or false (got 1)",
    );
  });

  test("a web-only update knows a binary without it; every other binary keeps its hash", () => {
    const api = (localNetwork?: AkanNativeConfig["localNetwork"]) =>
      nativeApi(
        {
          plugins: [],
          config: { permissions: { camera: true }, deepLinks: { schemes: [] }, localNetwork },
        } as never,
        "android",
        {},
        undefined,
        "0.5.2",
      );
    expect(api().permissions).toEqual(["camera"]);
    expect(nativeApiHash(api({ access: false }))).toBe(nativeApiHash(api()));
    expect(api({ access: true }).permissions).toEqual(["camera", "local-network"]);
  });
});
