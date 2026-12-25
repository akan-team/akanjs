import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { lockNativeLibraries, type LockOptions } from "../src/lib/lock-libraries.ts";
import { CliError, log, withLogSink } from "../src/lib/log.ts";
import { loadMavenLock, type MavenLock, prepareLibraries } from "../src/lib/maven.ts";
import { lockedLibraries, nativeLockPath, parseNativeLock } from "../src/lib/native-lock.ts";
import { pinnedFile } from "../src/lib/pinned-files.ts";
import type { AndroidManifest, ResolvedPlugin } from "../src/lib/project.ts";
import { type MadeUpLibrary, madeUpMaven, NO_FRAMEWORK, REPOSITORY } from "./fixtures/made-up-maven.ts";

const plugin = (id: string, android: Partial<AndroidManifest>): ResolvedPlugin => ({
  spec: id,
  dir: "",
  manifest: {
    id,
    apiVersion: 1,
    methods: [],
    events: [],
    android: { sources: [], class: "", mavenRepositories: [{ url: REPOSITORY, groups: ["org.example"] }], ...android },
  },
});

const LIBRARIES: Record<string, MadeUpLibrary> = {
  "org.example:login:1.0": {
    dependencies: ["org.example:net:1.0"],
    licenses: ["Apache-2.0"],
    files: {
      "AndroidManifest.xml": `<manifest xmlns:android="a"><uses-sdk android:minSdkVersion="23" /><uses-permission android:name="android.permission.INTERNET" /></manifest>`,
      "jni/arm64-v8a/libx.so": "ELF",
      "jni/x86_64/libx.so": "ELF",
    },
  },
  "org.example:net:1.0": {},
  "org.example:net:2.0": {},
};
const LOGIN = [plugin("login", { maven: ["org.example:login:1.0"] })];

const app = () => {
  const appDir = join(mkdtempSync(join(tmpdir(), "akan-native-lock-")), "shop");
  const cache = join(appDir, "cache");
  const lock = (
    targets: ResolvedPlugin[][],
    libraries: Record<string, MadeUpLibrary> = LIBRARIES,
    options: Partial<LockOptions> = {},
  ) =>
    lockNativeLibraries({
      appDir,
      targets,
      cache,
      framework: NO_FRAMEWORK,
      fetcher: madeUpMaven(libraries).fetcher,
      ...options,
    });
  return { appDir, cache, lock, text: () => readFileSync(nativeLockPath(appDir), "utf8") };
};

describe("akan lock-native", () => {
  test("pins every file by its hash and says what the app takes on", async () => {
    const { appDir, lock, text } = app();
    const report = await lock([LOGIN]);
    expect(report).toMatchObject({
      state: "written",
      libraries: 2,
      hosts: [{ host: "maven.example.com", libraries: 2 }],
      added: ["org.example:login:1.0", "org.example:net:1.0"],
      permissions: [{ name: "android.permission.INTERNET", libraries: ["org.example:login:1.0"] }],
      licenses: [{ name: "Apache-2.0", libraries: 1 }],
      unlicensed: ["org.example:net:1.0"],
    });
    const { android } = parseNativeLock(text(), "the lock");
    expect(android?.closures).toEqual([
      { roots: ["org.example:login:1.0"], artifacts: ["org.example:login:1.0", "org.example:net:1.0"] },
    ]);
    expect(android?.artifacts["org.example:login:1.0"]).toMatchObject({
      url: `${REPOSITORY}org/example/login/1.0/login-1.0.aar`,
      sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
      permissions: ["android.permission.INTERNET"],
      abis: ["arm64-v8a", "x86_64"],
    });
    expect(lockedLibraries(appDir, ["org.example:login:1.0"], NO_FRAMEWORK).map((a) => a.coordinate)).toEqual(
      report.added,
    );
  });

  test("a second run changes nothing, and a build then needs no network", async () => {
    const { appDir, cache, lock, text } = app();
    await lock([LOGIN]);
    const written = text();
    expect(await lock([LOGIN])).toMatchObject({ state: "current", added: [], permissions: [] });
    expect(text()).toBe(written);
    const offline = (() => Promise.reject(new Error("no network"))) as unknown as typeof fetch;
    const artifacts = lockedLibraries(appDir, ["org.example:login:1.0"], NO_FRAMEWORK);
    expect(await prepareLibraries(artifacts, cache, offline)).toHaveLength(2);
  });

  test("--check says what differs and writes nothing", async () => {
    const { appDir, lock, text } = app();
    expect(await lock([LOGIN], LIBRARIES, { check: true })).toMatchObject({ state: "outdated" });
    expect(existsSync(nativeLockPath(appDir))).toBe(false);
    await lock([LOGIN]);
    const written = text();
    const raised = [plugin("login", { maven: ["org.example:login:1.0", "org.example:net:2.0"] })];
    expect(await lock([raised], LIBRARIES, { check: true })).toMatchObject({
      state: "outdated",
      added: ["org.example:net:2.0"],
      removed: ["org.example:net:1.0"],
    });
    expect(text()).toBe(written);
  });

  test("a server that gives another file for a locked version stops it, from an empty cache too", async () => {
    const { appDir, lock, text } = app();
    await lock([LOGIN]);
    const written = text();
    const swapped = { ...LIBRARIES, "org.example:net:1.0": { files: { "classes.jar": "something else" } } };
    const cache = join(appDir, "another cache");
    const refused = await lock([LOGIN], swapped, { cache }).then(String, String);
    expect(refused).toContain("net-1.0.aar is not the file that was locked for org.example:net:1.0");
    const rewritten = { ...LIBRARIES, "org.example:net:1.0": { licenses: ["Another"] } };
    expect(await lock([LOGIN], rewritten).then(String, String)).toContain(
      "net-1.0.pom is not the file that was locked",
    );
    expect(text()).toBe(written);
  });

  test("a hash somebody changed in the lock is not taken over, though a build put its file into the cache", async () => {
    const { appDir, cache, lock, text } = app();
    await lock([LOGIN]);
    const other = new Uint8Array([1, 2, 3]);
    const sha256 = createHash("sha256").update(other).digest("hex");
    const changed = JSON.parse(text()) as ReturnType<typeof parseNativeLock>;
    const net = changed.android?.artifacts["org.example:net:1.0"];
    for (const url of ["https://elsewhere.example/net-1.0.aar", net?.url ?? ""]) {
      Object.assign(net ?? {}, { url: "https://elsewhere.example/net-1.0.aar", sha256 });
      const served = (async () => new Response(other)) as unknown as typeof fetch;
      const file = { label: "", fileName: "net-1.0.aar", url: net?.url ?? "", sha256, earlier: "none" };
      await pinnedFile(file, cache, served);
      Object.assign(net ?? {}, { url });
      writeFileSync(nativeLockPath(appDir), JSON.stringify(changed));
      for (const check of [true, false])
        expect(await lock([LOGIN], LIBRARIES, { check }).then(String, String)).toContain(
          `net-1.0.aar is not the file that was locked for org.example:net:1.0\n  locked ${sha256}`,
        );
    }
  });

  test("a name in a library's description writes nothing outside the cache, with --check too", async () => {
    const { appDir, lock } = app();
    const libraries = { ...LIBRARIES, "org.example:login:1.0": { dependencies: ["org.example:x:/../../../../tool"] } };
    for (const check of [true, false])
      expect(await lock([LOGIN], libraries, { check }).then(String, String)).toContain(
        'is not "group:artifact:version"',
      );
    expect(existsSync(appDir)).toBe(false);
  });

  test("names what other apps can reach and what a phone must have, once", async () => {
    const { lock, text } = app();
    const manifest = `<manifest xmlns:android="a" package="org.example.login">
<uses-feature android:name="android.hardware.nfc" /><uses-feature android:name="android.hardware.camera" android:required="false" />
<application>
<activity android:name=".Link"><intent-filter /></activity><activity android:name=".Inner" android:exported="false" />
<service android:name="org.example.Sync" android:exported="true" android:permission="android.permission.BIND_JOB_SERVICE" />
<provider android:name=".Files" android:exported="false" android:authorities="\${applicationId}.files;org.example.files" />
</application></manifest>`;
    const libraries = { ...LIBRARIES, "org.example:login:1.0": { files: { "AndroidManifest.xml": manifest } } };
    const exposes = [
      "activity org.example.login.Link",
      "provider org.example.login.Files at org.example.files",
      "service org.example.Sync (android.permission.BIND_JOB_SERVICE)",
    ];
    const by = ["org.example:login:1.0"];
    expect(await lock([LOGIN], libraries)).toMatchObject({
      exposes: exposes.map((name) => ({ name, libraries: by })),
      features: [{ name: "android.hardware.nfc", libraries: by }],
    });
    expect(parseNativeLock(text(), "the lock").android?.artifacts["org.example:login:1.0"]).toMatchObject({ exposes });
    expect(await lock([LOGIN], libraries)).toMatchObject({ state: "current", exposes: [], features: [] });
  });

  test("a library's texts come without control characters, in the lock and in a message", async () => {
    const { lock, text } = app();
    const element = (name: string) =>
      `<manifest package="a.b"><uses-permission android:name="P&#27;[1A" /><uses-feature android:name="F&#155;2K" /><application><${name} android:name=".C&#8238;" android:exported="true" /></application></manifest>`;
    const files = { "AndroidManifest.xml": element("service") };
    const report = await lock([LOGIN], {
      "org.example:login:1.0": { licenses: ["MIT&#27;[1A&#27;[2K", "Apache&#13;-2.0&#7;"], files },
    });
    expect(report).toMatchObject({
      licenses: [{ name: "MIT[1A[2K" }, { name: "Apache-2.0" }],
      permissions: [{ name: "P[1A" }],
      features: [{ name: "F2K" }],
      exposes: [{ name: "service a.b.C" }],
    });
    expect(JSON.parse(text())).toEqual(JSON.parse(text().replace(/\\u00[01]./g, "")));
    expect(new CliError("a\u001b[1A\r b\n\tc").message).toBe("a[1A b\n\tc");
    const said: string[] = [];
    withLogSink(
      ({ message }) => said.push(message),
      () => log.warn("x\u001b]0;title\u0007 \u001b[33my\u001b[0m"),
    );
    expect(said).toEqual(["x]0;title \u001b[33my\u001b[0m"]);
  });

  test("osv.dev is asked after it is said, and not at all when it is not wanted", async () => {
    const fromCentral = [plugin("login", { maven: ["org.example:login:1.0"], mavenRepositories: [] })];
    const central = "https://repo1.maven.org/maven2/";
    const run = async (options: Partial<LockOptions>) => {
      const { lock } = app();
      const { fetcher } = madeUpMaven(LIBRARIES);
      const seen: string[] = [];
      const network = ((url: string, init?: RequestInit) => {
        if (url.startsWith("https://api.osv.dev/")) seen.push("osv.dev");
        return url.startsWith("https://api.osv.dev/")
          ? Promise.resolve(Response.json({ results: [] }))
          : fetcher(url.replace(central, REPOSITORY), init);
      }) as unknown as typeof fetch;
      const { vulnerabilities } = await withLogSink(
        ({ message }) => seen.push(message),
        () => lock([fromCentral], LIBRARIES, { fetcher: network, ...options }),
      );
      return { vulnerabilities, seen };
    };
    expect(await run({})).toEqual({
      vulnerabilities: [],
      seen: [expect.stringContaining("asking osv.dev about known vulnerabilities of 2 libraries"), "osv.dev"],
    });
    expect(await run({ audit: false })).toEqual({ vulnerabilities: undefined, seen: [] });
    expect(await run({ check: true })).toEqual({ vulnerabilities: undefined, seen: [] });
  });

  test("one set for each target, and the file goes when no plugin needs it", async () => {
    const { appDir, lock, text } = app();
    const other = [plugin("net", { maven: ["org.example:net:2.0"] })];
    await lock([LOGIN, other, LOGIN, []]);
    const { closures, artifacts } = parseNativeLock(text(), "the lock").android ?? { closures: [], artifacts: {} };
    expect(closures.map((closure) => closure.roots)).toEqual([["org.example:login:1.0"], ["org.example:net:2.0"]]);
    expect(Object.keys(artifacts)).toHaveLength(3);
    expect(await lock([[]])).toMatchObject({ state: "removed", libraries: 0 });
    expect(existsSync(nativeLockPath(appDir))).toBe(false);
    expect(await lock([[]])).toMatchObject({ state: "unneeded" });
  });

  test("a library for a newer Android than the app's, or than akanjs compiles with, is refused by name", async () => {
    const { appDir, lock } = app();
    const files = {
      "AndroidManifest.xml": `<manifest xmlns:android="a"><uses-sdk android:minSdkVersion="35" /></manifest>`,
    };
    const refused = (library: MadeUpLibrary) =>
      lock([LOGIN], { ...LIBRARIES, "org.example:net:1.0": library }).then(String, String);
    expect(await refused({ files })).toContain("org.example:net:1.0 needs Android API 35");
    const metadata = { "META-INF/com/android/build/gradle/aar-metadata.properties": "minCompileSdk=99\n" };
    expect(await refused({ files: metadata })).toContain("compiled with Android API 99");
    expect(existsSync(nativeLockPath(appDir))).toBe(false);
  });
});

describe("beside akanjs's own lock", () => {
  const framework: MavenLock = {
    format: "akan-native-maven-lock/1",
    closures: [{ name: "net", roots: ["org.example:net:1.0"], artifacts: ["org.example:net:1.0"] }],
    artifacts: {},
  };
  const NET = plugin("net", { maven: ["org.example:net:1.0"] });

  test("its own sets need no lock of the app; above them the app is told what is newer", async () => {
    const { lock } = app();
    expect(await lock([[NET]], LIBRARIES, { framework })).toMatchObject({ state: "unneeded" });
    const manifest = `<manifest xmlns:android="a"><uses-permission android:name="android.permission.INTERNET" /></manifest>`;
    const libraries = { ...LIBRARIES, "org.example:net:2.0": { files: { "AndroidManifest.xml": manifest } } };
    const more = plugin("more", { maven: ["org.example:net:2.0"] });
    const report = await lock([[NET, more, ...LOGIN]], libraries, { framework });
    expect(report.raised).toEqual([{ library: "org.example:net", from: "1.0", to: "2.0" }]);
    expect(report.permissions).toEqual([]);
  });

  test("an app that holds several of akanjs's own sets is measured by the highest of them", async () => {
    const { lock } = app();
    const both = [NET, ...LOGIN, plugin("other", { maven: ["org.example:other:1.0"] })];
    const roots = ["org.example:login:1.0", "org.example:net:1.0"];
    const closures = [...framework.closures, { name: "both", roots, artifacts: ["org.example:net:2.0"] }];
    const libraries = { ...LIBRARIES, "org.example:other:1.0": {} };
    const report = await lock([both], libraries, { framework: { ...framework, closures } });
    expect(report.added).toContain("org.example:net:2.0");
    expect(report.raised).toEqual([]);
  });

  test("a build refuses a set behind akanjs's own, or with another file under the same name", async () => {
    const { appDir, lock } = app();
    const roots = ["org.example:login:1.0", "org.example:net:1.0"];
    await lock([[NET, ...LOGIN]], LIBRARIES, { framework });
    const build = (closureOf: string, artifacts: MavenLock["artifacts"] = {}) => {
      const closures = [{ name: "net", roots: ["org.example:net:1.0"], artifacts: [closureOf] }];
      return () => lockedLibraries(appDir, roots, { ...framework, closures, artifacts });
    };
    expect(build("org.example:net:1.0")()).toHaveLength(2);
    expect(build("org.example:net:1.1")).toThrow(/net:1.0 is older than akanjs's own 1.1[\s\S]*akan lock-native shop/);
    const pinned = { "org.example:net:1.0": { url: "", sha256: "0".repeat(64), size: 1, packaging: "aar" as const } };
    expect(build("org.example:net:1.0", pinned)).toThrow(/net:1.0 is not the file akanjs pins/);
  });

  test("akanjs's shipped sets keep building without a lock", () => {
    const { appDir } = app();
    for (const { roots, artifacts } of loadMavenLock().closures)
      expect(lockedLibraries(appDir, roots)).toHaveLength(artifacts.length);
  });
});

describe("a build", () => {
  test("stops without a lock, or with one for other libraries, and names the command", async () => {
    const { appDir, lock } = app();
    const build =
      (...roots: string[]) =>
      () =>
        lockedLibraries(appDir, roots, NO_FRAMEWORK);
    expect(build("org.example:login:1.0")).toThrow(/not locked: org.example:login:1.0\nRun `akan lock-native shop`/);
    await lock([LOGIN]);
    expect(build("org.example:login:1.0", "org.example:net:2.0")).toThrow(/not locked: org.example:net:2.0/);
    expect(build()()).toEqual([]);
  });

  test("refuses a lock that names no hash, no https address or something that is no library", () => {
    const read = (artifacts: object, format = "akan-native-lock/1") =>
      parseNativeLock(JSON.stringify({ format, android: { closures: [], artifacts } }), "native.lock.json");
    const good = { url: "https://a.example/x.aar", sha256: "a".repeat(64), size: 1, packaging: "aar" };
    expect(read({ "a:b:1": good }).android?.artifacts["a:b:1"]).toEqual(good as never);
    expect(() => read({ "a:b:1": { ...good, sha256: "../../x" } })).toThrow("a:b:1 has no SHA-256");
    expect(() => read({ "a:b:1": { ...good, url: "http://a.example/x.aar" } })).toThrow("no https address");
    expect(() => read({ "a:../b:1": good })).toThrow('is not "group:artifact:version"');
    expect(() => read({}, "akan-native-lock/2")).toThrow("unknown format");
    expect(() => parseNativeLock("<<<<<<< HEAD", "native.lock.json")).toThrow(/After a merge/);
  });

  test("the lock is the only file beside the plugins", async () => {
    const { appDir, lock } = app();
    await lock([LOGIN]);
    expect(readdirSync(join(appDir, "native"))).toEqual(["native.lock.json"]);
  });
});
