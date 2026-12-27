import { describe, expect, test } from "bun:test";
import { AkanAppConfig } from "./akanConfig";

const baseDevEnv = {
  repoName: "akanjs",
  serveDomain: "akanjs.com",
  env: "debug" as const,
  portOffset: 0,
  workspaceRoot: "/workspace",
};
const packageJson = { name: "repo", version: "1.0.0", description: "repo" };
const configPath = "apps/portal/akan.config.ts";
const url = "https://releases.example.com/portal";

const resolve = (native: object, basePaths: string[] = []) =>
  new AkanAppConfig(
    { name: "portal" } as never,
    [],
    packageJson,
    { native, routes: basePaths.map((basePath) => ({ basePath, domains: {} })) } as never,
    baseDevEnv,
  ).native;

describe("the native section of an app", () => {
  test("names the app itself, whatever a target calls its own", () => {
    const own = { appName: "Kiosk", appId: "com.acme.kiosk", version: "2.0.0", buildNum: 9 };
    expect(
      resolve({ appName: "Acme", appId: "com.acme.app", fileName: "acme", targets: { kiosk: own, store: {} } }),
    ).toEqual({
      appName: "Acme",
      appId: "com.acme.app",
      fileName: "acme",
      version: "0.0.1",
      buildNum: 1,
      targets: {
        kiosk: { name: "kiosk", fileName: "acme", ...own },
        store: {
          name: "store",
          fileName: "acme",
          appName: "Acme",
          appId: "com.acme.app",
          version: "0.0.1",
          buildNum: 1,
        },
      },
    });
  });

  test("without a target named has one: the base path of the app's own name, else default", () => {
    const targetsOf = (native: object, basePaths: string[]) =>
      Object.entries(resolve(native, basePaths).targets).map(([name, { basePath }]) => [name, basePath]);
    expect(targetsOf({}, ["portal", "shop"])).toEqual([["portal", "portal"]]);
    expect(targetsOf({ targets: {} }, ["portal"])).toEqual([["portal", "portal"]]);
    expect(targetsOf({ basePath: "/shop/" }, ["portal", "shop"])).toEqual([["portal", "shop"]]);
    expect(targetsOf({}, ["shop"])).toEqual([["default", undefined]]);
    expect(targetsOf({ targets: { shop: {}, kiosk: { basePath: "/" } } }, ["shop"])).toEqual([
      ["shop", undefined],
      ["kiosk", undefined],
    ]);
    expect(() => resolve({ targets: { kiosk: { basePath: "/gone/" } } }, ["shop"])).toThrow(
      `Native target 'kiosk' uses unknown basePath 'gone' in ${configPath}`,
    );
  });

  test("a target's setting written as undefined leaves the section's, at every depth", () => {
    const { targets } = resolve({
      appName: "Acme",
      ios: { teamId: "TEAM", infoPlist: { A: "1", B: "2" } },
      targets: { store: { appName: undefined, ios: { teamId: undefined, infoPlist: { A: undefined, B: "3" } } } },
    });
    expect(targets.store).toMatchObject({ appName: "Acme", ios: { teamId: "TEAM", infoPlist: { A: "1", B: "3" } } });
  });

  test("an icon, a splash and a backgroundColor are one value each, where the same name inside another merges", () => {
    const { targets } = resolve({
      icon: { image: "icon.png", backgroundColor: "#000000" },
      splash: { image: "splash.png", backgroundColor: "#000000" },
      backgroundColor: { light: "#ffffff", dark: "#000000" },
      values: { icon: { a: "1" } },
      targets: {
        store: {
          icon: { image: "store.png" },
          splash: { image: "store.png" },
          backgroundColor: { light: "#eeeeee" },
          values: { icon: { b: "2" } },
        },
      },
    });
    expect(targets.store).toMatchObject({ values: { icon: { a: "1", b: "2" } } });
    expect(targets.store?.icon).toEqual({ image: "store.png" });
    expect(targets.store?.splash as unknown).toEqual({ image: "store.png" });
    expect(targets.store?.backgroundColor as unknown).toEqual({ light: "#eeeeee" });
  });

  test("a deep link's domain is a host alone, as written where it is no URL, and none leaves no deepLinks", () => {
    const linksOf = (deepLinks: object) => resolve({ deepLinks }).targets.default;
    expect(linksOf({ domains: ["https://App.Example.com/path", "b.example.com:8443", " "] })?.deepLinks).toEqual({
      domains: ["app.example.com", "b.example.com:8443"],
    });
    expect(linksOf({ domains: ["https://[Broken//"] })?.deepLinks).toEqual({ domains: ["[broken"] });
    expect(linksOf({ schemes: [" acme ", "acme", ""], domains: [] })?.deepLinks).toEqual({ schemes: ["acme"] });
    expect(linksOf({ schemes: [" "], domains: [""] })).not.toHaveProperty("deepLinks");
  });

  test("updates need a url and a key, and the refusal says where a named target takes them from", () => {
    const refusal = `updates in ${configPath} has no url or publicKeys`;
    for (const updates of [{ url }, { publicKey: "k=" }, { url, publicKeys: [] }])
      expect(() => resolve({ updates })).toThrow(new Error(`native.${refusal}.`));
    expect(() => resolve({ targets: { store: { updates: { url } } } })).toThrow(
      new Error(`native.targets.store.${refusal}; give them in native.updates or the target's own.`),
    );
    expect(resolve({ updates: { url }, targets: { store: { updates: { publicKey: "k=" } } } })).toMatchObject({
      targets: { store: { updates: { url, publicKey: "k=" } } },
    });
  });

  test("health data needs the page that says what it is for, in the section or in a target", () => {
    const refusal = `health in ${configPath} has no page`;
    expect(() => resolve({ health: { read: ["steps"] } })).toThrow(`native.${refusal}`);
    expect(() => resolve({ health: { read: ["steps"], page: "privacy" } })).toThrow(`native.${refusal}`);
    expect(() => resolve({ targets: { store: { health: { read: ["steps"] } } } })).toThrow(
      `native.targets.store.${refusal}`,
    );
    const health = { read: ["steps"], page: "/privacy" };
    expect(resolve({ health }).targets.default).toMatchObject({ health });
  });

  test("a refused desktop server is named with its target", () => {
    expect(() => resolve({ desktop: { server: "yes" } })).toThrow(
      `native.desktop.server in ${configPath} must be true or { omit, profile, modules }.`,
    );
    expect(() => resolve({ targets: { kiosk: { desktop: { server: "yes" } } } })).toThrow(
      `native.targets.kiosk.desktop.server in ${configPath} must be true or { omit, profile, modules }.`,
    );
  });

  test("a setting no platform knows is refused with the ones it takes, in the section and in a target", () => {
    for (const [section, known] of [
      ["localNetwork", "access, services"],
      ["health", "read, write, page"],
      ["widgets", "kinds, liveActivities, controls, appGroup, images"],
      ["deepLinks", "schemes, domains"],
    ])
      for (const [native, where] of [
        [{ [section ?? ""]: { odd: 1 } }, "native"],
        [{ targets: { store: { [section ?? ""]: { odd: 1 } } } }, "native.targets.store"],
      ] as const)
        expect(() => resolve(native)).toThrow(
          new Error(`${where}.${section}.odd in ${configPath} is not a native setting. Known: ${known}.`),
        );
  });

  test("the first thing wrong is the one named: the section's keys, its files, then target by target", () => {
    const files = { ios: { files: { "../x": "x" } } };
    const kiosk = { odd: 1, basePath: "gone", updates: { url } };
    const refusalOf = (native: object) => {
      try {
        return String(resolve(native)) && "none";
      } catch (error) {
        return (error as Error).message.split(` in ${configPath}`)[0];
      }
    };
    expect(refusalOf({ strange: 1, ...files, targets: { kiosk } })).toBe("native.strange");
    expect(refusalOf({ ...files, targets: { kiosk } })).toBe('native.ios.files["../x"]');
    expect(refusalOf({ targets: { store: { updates: { url } }, kiosk } })).toBe("native.targets.store.updates");
    expect(refusalOf({ targets: { kiosk } })).toBe("native.targets.kiosk.odd");
    expect(refusalOf({ targets: { kiosk: { ...kiosk, odd: undefined } } })).toBe("native.targets.kiosk.odd");
    expect(refusalOf({ targets: { kiosk: { basePath: "gone", updates: { url } } } })).toBe(
      "Native target 'kiosk' uses unknown basePath 'gone'",
    );
    expect(refusalOf({ targets: { kiosk: { updates: { url }, ...files } } })).toBe("native.targets.kiosk.updates");
    expect(refusalOf({ targets: { kiosk: { ...files, desktop: { server: "yes" } } } })).toBe(
      'native.targets.kiosk.ios.files["../x"]',
    );
  });
});
