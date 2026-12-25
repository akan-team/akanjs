import { afterEach, describe, expect, mock, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileEntry, writeZip } from "../src/lib/apk.ts";
import { iosLibraryNames, lackingSimulator, prepareIosLibraries } from "../src/lib/ios-libraries.ts";
import type { IosLock } from "../src/lib/ios-lock.ts";
import { licenseName } from "../src/lib/license-file.ts";
import { publicPackages } from "../src/lib/lock-ios.ts";
import { lockNativeLibraries } from "../src/lib/lock-libraries.ts";
import { nativeLockPath, nativeLockText, parseNativeLock } from "../src/lib/native-lock.ts";
import { privacyManifest, withLibraryPrivacy } from "../src/lib/privacy.ts";
import type { IosManifest, ResolvedPlugin } from "../src/lib/project.ts";
import { SwiftGraph, type SwiftManifest, type SwiftTarget } from "../src/lib/swift-graph.ts";
import { swiftProblems } from "../src/lib/swift-needs.ts";
import { hasOwnCode } from "../src/lib/swift-packages.ts";
import { filesOf, xcframeworksIn } from "../src/lib/xcframework.ts";
import { NO_FRAMEWORK } from "./fixtures/made-up-maven.ts";
import { type MadeUpFramework, madeUpXcframeworks } from "./fixtures/made-up-xcframework.ts";
import { codesign, type Signature, standInTools } from "./fixtures/stand-in-tools.ts";

const hashOf = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

const plugin = (id: string, ios: Partial<IosManifest>): ResolvedPlugin => ({
  spec: id,
  dir: "",
  manifest: { id, apiVersion: 1, methods: [], events: [], ios: { sources: [], class: "", ...ios } },
});

const dylib = () => {
  const bytes = Buffer.alloc(64);
  bytes.writeUInt32LE(0xfeedfacf, 0);
  bytes.writeUInt32LE(6, 12);
  return new Uint8Array(bytes);
};
const LINKED: MadeUpFramework = {
  name: "Linked",
  device: { Linked: "!<arch>", "Linked.bundle/words.txt": "words" },
  simulator: { Linked: "!<arch>", "Linked.bundle/words.txt": "words" },
};
const BESIDE: MadeUpFramework = {
  name: "Beside",
  device: { Beside: dylib(), "Headers/Beside.h": "" },
  simulator: { Beside: dylib(), "Headers/Beside.h": "" },
};
const PHONE: MadeUpFramework = { name: "Phone", device: { Phone: "!<arch>" } };

const app = () => {
  const appDir = join(mkdtempSync(join(tmpdir(), "akan-native-ios-lock-")), "shop");
  const cache = join(appDir, "cache");
  const zips = new Map<string, Uint8Array>();
  const need = (name: string, ...frameworks: MadeUpFramework[]) => {
    const url = `https://ios.example.com/${name}.zip`;
    zips.set(url, madeUpXcframeworks(frameworks));
    return { url, sha256: hashOf(zips.get(url) ?? new Uint8Array()) };
  };
  const fetcher = (async (url: string) =>
    new Response((zips.get(url) ?? null) as BodyInit | null, {
      status: zips.has(url) ? 200 : 404,
    })) as unknown as typeof fetch;
  const lock = (
    plugins: ResolvedPlugin[],
    options: {
      check?: boolean;
      acceptSigner?: boolean;
      elsewhere?: boolean;
      iosTargets?: ResolvedPlugin[][];
    } = {},
  ) => {
    const { elsewhere, ...rest } = options;
    return lockNativeLibraries({
      appDir,
      targets: [plugins],
      iosCache: cache,
      cache: join(appDir, "maven"),
      framework: NO_FRAMEWORK,
      fetcher,
      canLockIos: async () => !elsewhere,
      ...rest,
    });
  };
  const read = () => parseNativeLock(readFileSync(nativeLockPath(appDir), "utf8"), "the lock");
  const write = (ios: IosLock) => {
    mkdirSync(dirname(nativeLockPath(appDir)), { recursive: true });
    writeFileSync(nativeLockPath(appDir), nativeLockText({ format: "akan-native-lock/1", ios }));
  };
  return { appDir, cache, fetcher, need, lock, read, write };
};

describe("what a plugin asks for on iOS", () => {
  test("a package has an https address, one exact version and its products; a binary has its hash", () => {
    const good = { url: "https://github.com/a/b.git", version: "1.2.3", products: ["Sdk"] };
    const binary = { url: "https://a.example/x.zip", sha256: "a".repeat(64) };
    expect(swiftProblems({ swiftPackages: [good], xcframeworks: [binary] })).toEqual([]);
    const refused = (swiftPackages: unknown, xcframeworks?: unknown) =>
      swiftProblems({ swiftPackages, xcframeworks }).join();
    expect(refused([{ ...good, url: "git@github.com:a/b.git" }])).toContain("must be an https address");
    expect(refused([{ ...good, url: 'https://a.example/"), .package(' }])).toContain("must be an https address");
    expect(refused([{ ...good, url: "https://me:secret@a.example/b" }])).toContain("without a user name");
    expect(refused([{ ...good, version: "from: 1.2.3" }])).toContain("one exact version");
    expect(refused([{ ...good, products: [] }])).toContain('needs "products"');
    expect(refused([{ ...good, branch: "main" }])).toContain("unknown keys: branch");
    expect(refused(undefined, [{ url: binary.url }])).toContain('needs its "sha256"');
    expect(refused({})).toContain("must be a list");
  });
});

describe("what a product of a Swift package links", () => {
  const target = (name: string, rest: Partial<SwiftTarget> = {}): SwiftTarget => ({ name, type: "regular", ...rest });
  const binary = (name: string) =>
    target(name, { type: "binary", url: `https://a.example/${name}.zip`, checksum: "c".repeat(64) });
  const manifest = (name: string, targets: SwiftTarget[], needs: string[] = []): SwiftManifest => ({
    name,
    products: [{ name, targets: [targets[0]?.name ?? ""] }],
    targets,
    dependencies: needs.map((identity) => ({ sourceControl: [{ identity }] })),
  });
  const graph = (...manifests: SwiftManifest[]) =>
    new SwiftGraph(
      manifests.map((one) => ({
        identity: one.name.toLowerCase(),
        url: `https://git.example/${one.name}`,
        manifest: one,
      })),
    );

  test("follows its targets into other packages, and leaves out what is for another system", () => {
    const setting = (kind: string, name: string, platformNames?: string[]) => ({
      tool: "linker",
      kind: { [kind]: { _0: name } },
      ...(platformNames ? { condition: { platformNames } } : {}),
    });
    const maps = manifest(
      "Maps",
      [
        target("Shim", {
          dependencies: [
            { target: ["MapsBinary"] },
            { product: ["Geometry", "Geometry", null, null] },
            { byName: ["DesktopOnly", { platformNames: ["macos"] }] },
          ],
          settings: [
            setting("linkedFramework", "UIKit"),
            setting("linkedLibrary", "z"),
            setting("linkedFramework", "AppKit", ["macos"]),
          ],
        }),
        binary("MapsBinary"),
        binary("DesktopOnly"),
      ],
      ["geometry"],
    );
    const product = graph(maps, manifest("Geometry", [binary("GeometryBinary")])).product("maps", "Maps");
    expect(product.packages).toEqual(["https://git.example/Maps", "https://git.example/Geometry"]);
    expect(product.binaries.map(({ url }) => url)).toEqual([
      "https://a.example/MapsBinary.zip",
      "https://a.example/GeometryBinary.zip",
    ]);
    expect(product.sources.map((one) => one.target.name)).toEqual(["Shim"]);
    expect([product.frameworks, product.libraries]).toEqual([["UIKit"], ["z"]]);
  });

  test("says which product or package is not there", () => {
    const one = graph(manifest("Maps", [target("Shim", { dependencies: [{ byName: ["Elsewhere"] }] })]));
    expect(() => one.product("maps", "Map")).toThrow("has no product Map; it has Maps");
    expect(() => one.product("maps", "Maps")).toThrow("asks for Elsewhere, which none of its packages has");
    const inside = graph(manifest("Maps", [target("Sdk", { type: "binary", path: "Sdk.xcframework" })]));
    expect(() => inside.product("maps", "Maps")).toThrow("keeps its binary in the package's repository");
    const platforms = [{ platformName: "ios", version: "99.0" }];
    const newer = graph({ ...manifest("Maps", [target("Shim")]), platforms });
    expect(() => newer.product("maps", "Maps")).toThrow("https://git.example/Maps needs iOS 99.0");
  });

  test("a macro, a build plugin and a system library are named as what keeps source from being built", () => {
    const sdk = target("Sdk", { dependencies: [{ byName: ["Macros"] }, { byName: ["Zip"] }], pluginUsages: [{}] });
    const targets = [sdk, target("Macros", { type: "macro" }), target("Zip", { type: "system" })];
    expect(graph(manifest("Sdk", targets)).product("sdk", "Sdk").problems).toEqual([
      "Sdk of https://git.example/Sdk runs a program of its own while it is built",
      "Macros of https://git.example/Sdk runs a program of its own while it is built",
      'Zip of https://git.example/Sdk is of the kind "system"',
    ]);
    expect(graph(manifest("Sdk", [target("Sdk")])).product("sdk", "Sdk").problems).toEqual([]);
  });

  test("a target of comments and imports has no code of its own", () => {
    const dir = mkdtempSync(join(tmpdir(), "akan-native-shim-"));
    const write = (path: string, text: string) => {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), text);
    };
    write("Sources/Shim/Shim.swift", "// Licence\n/* two\n lines */\n@_exported import MapsBinary\nimport UIKit\n");
    write("Sources/Shim/Shim.h", "@interface A : NSObject\n@end\n");
    write("Lib/Real.m", '#import "Real.h"\nint answer(void) { return 42; }\n');
    expect(hasOwnCode(dir, target("Shim"))).toBe(false);
    expect(hasOwnCode(dir, target("Shim", { resources: [{ path: "x.png" }] }))).toBe(true);
    expect(hasOwnCode(dir, target("Real", { path: "Lib" }))).toBe(true);
  });
});

describe("XCFrameworks", () => {
  test("names each, its parts for the iPhone and the simulator, and whether it is linked in", () => {
    const [beside, linked, phone, ...others] = xcframeworksIn(madeUpXcframeworks([LINKED, BESIDE, PHONE]), "a.zip");
    expect(others).toEqual([]);
    expect(beside).toEqual({
      name: "Beside",
      linkage: "dynamic",
      device: { folder: "Sdk/Beside.xcframework/ios-arm64", library: "Beside.framework" },
      simulator: { folder: "Sdk/Beside.xcframework/ios-arm64_x86_64-simulator", library: "Beside.framework" },
    });
    expect(linked?.linkage).toBe("static");
    expect(phone?.simulator).toBeUndefined();
  });

  test("a ZIP without one, with a link in the part or a name that leads out, is refused", () => {
    const zip = (name: string, mode = 0) =>
      writeZip([{ ...fileEntry(name, new TextEncoder().encode("../../secret"), true), mode }]);
    expect(() => xcframeworksIn(zip("Sdk.framework/Sdk"), "a.zip")).toThrow("a.zip holds no XCFramework");
    const outside = madeUpXcframeworks([{ ...LINKED, name: "..", library: "Linked" }]);
    expect(() => xcframeworksIn(outside, "a.zip")).toThrow('"Sdk/...xcframework" is no name for a framework');
    const slice = { folder: "Sdk.xcframework/ios-arm64", library: "Sdk.framework" };
    const entry = fileEntry("Sdk.xcframework/ios-arm64/Sdk.framework/Sdk", new TextEncoder().encode("../x"), true);
    const linked = writeZip([entry]);
    const end = linked.length - 22;
    const central = new DataView(linked.buffer, linked.byteOffset).getUint32(end + 16, true);
    new DataView(linked.buffer, linked.byteOffset).setUint16(central + 40, 0o120777, true);
    expect(() => filesOf(linked, slice, "a.zip")).toThrow("is a symbolic link");
  });
});

describe("the iOS part of an app's lock", () => {
  test("another computer than a Mac leaves it as it is and says what it lacks", async () => {
    const { lock, need, appDir, write } = app();
    const maps = plugin("maps", {
      swiftPackages: [{ url: "https://git.example/Maps.git", version: "1.0.0", products: ["Maps"] }],
    });
    expect(await lock([maps], { elsewhere: true })).toMatchObject({
      state: "outdated",
      ios: { open: ["https://git.example/Maps 1.0.0 Maps"], packages: [] },
    });
    expect(existsSync(nativeLockPath(appDir))).toBe(false);
    const linked = need("linked", LINKED);
    write({
      packages: {},
      products: {},
      binaries: {
        [linked.url]: { sha256: linked.sha256, size: 1, frameworks: [{ name: "Linked", linkage: "static" }] },
      },
    });
    const known = plugin("linked", { xcframeworks: [linked] });
    expect(await lock([known], { elsewhere: true, check: true })).toMatchObject({
      state: "current",
      ios: { open: [] },
    });
    expect(await lock([known, maps], { elsewhere: true, check: true })).toMatchObject({ state: "outdated" });
  });

  test("counts what the iOS app ships, when that is not what the Android app does", async () => {
    const { lock } = app();
    const maps = plugin("maps", {
      swiftPackages: [{ url: "https://git.example/Maps", version: "1.0.0", products: ["Maps"] }],
    });
    expect(await lock([maps], { elsewhere: true, iosTargets: [[]] })).toMatchObject({ state: "unneeded", ios: null });
    expect(await lock([], { elsewhere: true, iosTargets: [[maps]] })).toMatchObject({
      ios: { open: ["https://git.example/Maps 1.0.0 Maps"] },
    });
  });

  test("refuses a lock without a hash, a commit or a plain name", () => {
    const read = (ios: object) => () =>
      parseNativeLock(JSON.stringify({ format: "akan-native-lock/1", ios }), "the lock");
    const good = { sha256: "a".repeat(64), size: 1, frameworks: [{ name: "Sdk", linkage: "static" }] };
    const url = "https://a.example/x.zip";
    const none = { packages: {}, products: {}, binaries: {} };
    expect(read({ ...none, binaries: { [url]: good } })().ios?.binaries[url]).toEqual(good as never);
    expect(read({ ...none, binaries: { [url]: { ...good, sha256: "x" } } })).toThrow("has no SHA-256");
    expect(read({ ...none, binaries: { "http://a.example/x.zip": good } })).toThrow("no https address");
    const cleared = "https://a.example/\u001b[2Kx.zip";
    expect(read({ ...none, binaries: { [cleared]: good } })).toThrow("no https address");
    expect(read({ ...none, binaries: { [url]: { ...good, frameworks: [{ name: "../x" }] } } })).toThrow(
      "names no framework",
    );
    expect(read({ ...none, packages: { [url]: { version: "1.0.0", revision: "main" } } })).toThrow("has no commit");
    const product = { packages: [], binaries: [url], libraries: ["z -e _evil"] };
    expect(read({ ...none, binaries: { [url]: good }, products: { a: product } })).toThrow("is no system library");
    expect(read({ ...none, products: { a: { ...product, libraries: [] } } })).toThrow("is listed without its file");
    const git = "https://git.example/Sdk";
    const source = { version: "1.0.0", revision: "a".repeat(40), sha256: "b".repeat(64) };
    const built = { packages: [git], binaries: [], sources: [git] };
    expect(read({ ...none, packages: { [git]: source }, products: { a: built } })().ios?.products.a).toEqual(built);
    for (const wrong of [{ sha256: undefined }, { sha256: "x" }, { version: "main" }])
      expect(read({ ...none, packages: { [git]: { ...source, ...wrong } }, products: { a: built } })).toThrow(
        "is built from source and has no",
      );
    expect(read({ binaries: {} })).toThrow("lacks packages, products or binaries");
  });

  const signedBy = (signature: Signature) =>
    standInTools((command) => (command[0]?.endsWith("tar") ? {} : codesign(command, signature)));
  afterEach(() => mock.restore());

  test("pins a binary, and asks before another signer's takes its place", async () => {
    const { lock, need, read } = app();
    const first = plugin("linked", { xcframeworks: [need("linked-1", LINKED)] });
    signedBy({ by: "Apple Distribution: Example (ABCDE12345)", team: "ABCDE12345", isProven: true });
    const report = await lock([first]);
    expect(report).toMatchObject({ state: "written", ios: { open: [], removed: [] } });
    expect(report.ios?.binaries[0]?.frameworks).toEqual([
      { name: "Linked", linkage: "static", signedBy: "Example (ABCDE12345)" },
    ]);
    expect(await lock([first])).toMatchObject({ state: "current" });
    signedBy({ by: "Apple Distribution: Example Ltd. (ABCDE12345)", team: "ABCDE12345", isProven: true });
    const next = plugin("linked", { xcframeworks: [need("linked-2", LINKED)] });
    expect(await lock([next], { check: true })).toMatchObject({ state: "outdated" });
    signedBy({ by: "nobody" });
    const refusal = String(await lock([next]).catch(String));
    expect(refusal).toContain("is not signed, and the locked one was signed by Example (ABCDE12345)");
    expect(refusal).toContain("--accept-signer");
    expect(Object.keys(read().ios?.binaries ?? {})).toEqual(["https://ios.example.com/linked-1.zip"]);
    expect(await lock([next], { acceptSigner: true })).toMatchObject({
      state: "written",
      ios: { added: ["https://ios.example.com/linked-2.zip"], removed: ["https://ios.example.com/linked-1.zip"] },
    });
    expect(await lock([])).toMatchObject({ state: "removed" });
  });

  test("a file that is not the locked one stops, and so do two hashes for one address", async () => {
    const { lock, need } = app();
    signedBy({ by: "nobody" });
    const old = need("linked", LINKED);
    await lock([plugin("linked", { xcframeworks: [old] })]);
    const now = need("linked", LINKED, PHONE);
    expect(String(await lock([plugin("linked", { xcframeworks: [now] })]).catch(String))).toContain(
      "is not the file that was locked",
    );
    const both = [plugin("a", { xcframeworks: [old] }), plugin("b", { xcframeworks: [now] })];
    expect(String(await lock(both).catch(String))).toContain("is asked for with two hashes");
  });

  test("only packages GitHub shows to anybody are named to osv.dev", async () => {
    const fetcher = (async (url: string) =>
      new Response("", { status: url.includes("private") ? 404 : 200 })) as unknown as typeof fetch;
    const locked = { version: "1.0.0", revision: "a".repeat(40) };
    const packages = {
      "https://github.com/a/open.git": locked,
      "https://github.com/a/private": locked,
      "https://git.example/a": locked,
    };
    expect(await publicPackages({ packages, products: {}, binaries: {} }, fetcher)).toEqual([
      {
        library: "https://github.com/a/open 1.0.0",
        ecosystem: "SwiftURL",
        name: "github.com/a/open",
        version: "1.0.0",
      },
    ]);
  });
});

describe("iOS libraries in a build", () => {
  const built = () => {
    const made = app();
    const needs = {
      linked: made.need("linked", LINKED),
      beside: made.need("beside", BESIDE),
      phone: made.need("phone", PHONE),
    };
    const binary = (need: { sha256: string }, name: string, rest: object = {}) => ({
      sha256: need.sha256,
      size: 1,
      frameworks: [{ name, linkage: "static" as const, ...rest }],
    });
    made.write({
      packages: {},
      products: {},
      binaries: {
        [needs.linked.url]: binary(needs.linked, "Linked"),
        [needs.beside.url]: binary(needs.beside, "Beside"),
        [needs.phone.url]: binary(needs.phone, "Phone", { simulator: false }),
      },
    });
    const plugins = Object.entries(needs).map(([id, need]) => plugin(id, { xcframeworks: [need] }));
    const prepare = (device: boolean, chosen = plugins.slice(0, 2)) =>
      prepareIosLibraries(made.appDir, chosen, device, made.cache, made.fetcher);
    return { ...made, needs, plugins, prepare };
  };

  test("the compiler is told where each is, and the app gets what travels beside its program", async () => {
    const { prepare, needs, cache } = built();
    const libraries = await prepare(false);
    const beside = join(cache, "unpacked", needs.beside.sha256, "simulator", "Beside");
    const linked = join(cache, "unpacked", needs.linked.sha256, "simulator", "Linked");
    expect(libraries).toEqual({
      names: ["Beside", "Linked"],
      search: ["-F", beside, "-F", linked],
      link: [
        ...["-framework", "Beside", "-framework", "Linked", "-Xlinker", "-ObjC"],
        ...["-Xlinker", "-rpath", "-Xlinker", "@executable_path/Frameworks"],
      ],
      dynamic: [join(beside, "Beside.framework")],
      bundles: [join(linked, "Linked.framework", "Linked.bundle")],
      privacy: [],
    });
    expect((await prepare(true)).search[1]).toContain("device");
  });

  test("two frameworks that would lie in one place stop the build", async () => {
    const { appDir, cache, fetcher, need, write } = app();
    const both = async (other: MadeUpFramework) => {
      const needs = [need("linked", LINKED), need(`other-${other.name}`, other)];
      const binary = (sha256: string) => ({ sha256, size: 1, frameworks: [] });
      write({
        packages: {},
        products: {},
        binaries: Object.fromEntries(needs.map(({ url, sha256 }) => [url, binary(sha256)])),
      });
      return prepareIosLibraries(appDir, [plugin("both", { xcframeworks: needs })], true, cache, fetcher);
    };
    expect((await both(BESIDE)).names).toEqual(["Linked", "Beside"]);
    const stopped = "two of the app's iOS libraries bring a framework named";
    expect(String(await both({ name: "linked", device: { linked: "!<arch>" } }).catch(String))).toContain(stopped);
    expect(String(await both({ ...LINKED, name: "Other", library: "Linked" }).catch(String))).toContain(stopped);
  });

  test("a file changed in the cache, or one the lock does not name, stops the build with its name", async () => {
    const { prepare, needs, cache, appDir, plugins } = built();
    await prepare(false);
    const file = join(cache, "files", needs.linked.sha256, "linked.zip");
    writeFileSync(file, `${readFileSync(file, "latin1")}x`, "latin1");
    expect(String(await prepare(false).catch(String))).toContain(`${needs.linked.url} changed in the cache`);
    const other = plugin("other", { xcframeworks: [{ ...needs.linked, sha256: "b".repeat(64) }] });
    const refusal = String(await prepareIosLibraries(appDir, [other], false, cache).catch(String));
    expect(refusal).toContain(`not locked: ${needs.linked.url}`);
    expect(refusal).toContain("akan lock-native shop");
    expect(lackingSimulator(appDir, plugins).map(({ manifest }) => manifest.id)).toEqual(["phone"]);
    expect(iosLibraryNames(appDir, plugins.slice(0, 1))).toEqual([
      `${needs.linked.url}:${needs.linked.sha256.slice(0, 12)}`,
    ]);
    expect(readdirSync(join(cache, "files"))).toHaveLength(2);
  });
});

test("the app's privacy manifest takes in those of what is linked into it", () => {
  const app = privacyManifest([{ who: "p", apis: { UserDefaults: ["1C8F.1"] } }], { tracking: false });
  const data = (linked: boolean, purpose: string) => ({
    NSPrivacyCollectedDataType: "Crash",
    NSPrivacyCollectedDataTypeLinked: linked,
    NSPrivacyCollectedDataTypePurposes: [purpose],
  });
  const vendor = privacyManifest([{ who: "v", apis: { UserDefaults: ["CA92.1"], DiskSpace: ["E174.1"] } }], {
    tracking: true,
    trackingDomains: ["ads.example"],
  });
  const merged = withLibraryPrivacy(app, [
    { ...vendor, NSPrivacyCollectedDataTypes: [data(false, "B")] },
    { NSPrivacyCollectedDataTypes: [data(true, "A")] },
  ]);
  expect(merged.NSPrivacyTracking).toBe(true);
  expect(merged.NSPrivacyTrackingDomains).toEqual(["ads.example"]);
  expect(merged.NSPrivacyCollectedDataTypes).toEqual([
    { ...data(true, "A"), NSPrivacyCollectedDataTypePurposes: ["A", "B"] },
  ]);
  expect(JSON.stringify(merged.NSPrivacyAccessedAPITypes)).toContain('["1C8F.1","CA92.1"]');
});

test("a licence is named shortly when it is a common one", () => {
  expect(licenseName("  Apache License\n Version 2.0, January 2004")).toBe("Apache-2.0");
  expect(licenseName("Copyright 2026\n\nPermission is hereby granted, free of charge, to any person")).toBe("MIT");
  expect(licenseName("Copyright © 2018 Example\nAll rights reserved.")).toBe("All rights reserved.");
  expect(licenseName("Terms\u001b[1A\u001b[2K of use")).toBe("Terms[1A[2K of use");
});
