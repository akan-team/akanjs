import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileEntry, writeZip } from "../src/lib/apk.ts";
import {
  closureFor,
  embeddedNotices,
  fetchArtifact,
  licenseNotices,
  loadMavenLock,
  type MavenArtifact,
  unpackLibrary,
} from "../src/lib/maven.ts";
import { pinFile, pinnedFile } from "../src/lib/pinned-files.ts";

// akanjs readiness O8: the pinned closures and what a build does with them.

const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const enc = (s: string) => new TextEncoder().encode(s);

describe("maven lock", () => {
  const lock = loadMavenLock();

  test("one closure per root set: FCM, Billing, both, FCM with the document scanner; the kotlin-stdlib family is left out", () => {
    expect(closureFor(lock, [])).toBeNull();
    const fcm = closureFor(lock, ["com.google.firebase:firebase-messaging:25.1.3", "androidx.core:core:1.10.0"])!;
    const both = closureFor(lock, [
      "com.android.billingclient:billing:9.1.0",
      "com.google.firebase:firebase-messaging:25.1.3",
      "androidx.core:core:1.10.0",
    ])!;
    const scanner = closureFor(lock, [
      "com.google.android.gms:play-services-mlkit-document-scanner:16.0.0",
      "com.google.firebase:firebase-messaging:25.1.3",
      "androidx.core:core:1.10.0",
    ])!;
    expect([fcm.name, both.name, scanner.name]).toEqual(["fcm", "union", "fcm-document-scanner"]);
    //? play-services-basement 18.9.0 calls androidx.core's PendingIntentCompat, added in core 1.10.0; R8 stops without it.
    expect(
      fcm.artifacts.filter((a) => a.coordinate.startsWith("androidx.core:core:")).map((a) => a.coordinate),
    ).toEqual(["androidx.core:core:1.10.0"]);
    expect(both.artifacts.some((a) => a.coordinate.startsWith("org.jetbrains.kotlin:kotlin-stdlib"))).toBe(false);
    expect(both.artifacts.every((a) => /^[0-9a-f]{64}$/.test(a.sha256) && a.url.startsWith("https://"))).toBe(true);
    expect(() => closureFor(lock, ["com.example:other:1.0"])).toThrow(/no locked Maven closure/);
  });

  //? kotlinx-coroutines-core's Gradle metadata pulls in kotlinx-coroutines-bom, which an Android build applies; a resolver without the JVM ecosystem skips it and pairs core 1.9.0 with android 1.6.x.
  test("each closure holds one kotlinx-coroutines version, as the coroutines BOM aligns them", () => {
    for (const closure of lock.closures) {
      const versions = new Set(
        closure.artifacts
          .filter((c) => c.startsWith("org.jetbrains.kotlinx:kotlinx-coroutines-"))
          .map((c) => c.split(":")[2]),
      );
      expect([closure.name, versions.size]).toEqual([closure.name, 1]);
    }
  });

  test("every locked artifact has its POM pinned and the licenses it declares (scripts/maven-licenses.ts)", () => {
    for (const [coord, a] of Object.entries(lock.artifacts)) {
      expect([coord, /^[0-9a-f]{64}$/.test(a.pom?.sha256 ?? "")]).toEqual([coord, true]);
      expect([coord, (a.licenses ?? []).length > 0]).toEqual([coord, true]);
    }
  });
});

describe("fetching and unpacking", () => {
  const cache = mkdtempSync(join(tmpdir(), "akan-native-maven-"));
  const manifest = `<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="com.example.lib"><application /></manifest>`;
  const classes = writeZip([
    fileEntry("com/example/Lib.class", enc("cafebabe"), false),
    fileEntry("META-INF/services/com.example.Service", enc("com.example.Impl\n"), false),
  ]);
  const aar = writeZip([
    fileEntry("AndroidManifest.xml", enc(manifest), false),
    fileEntry("classes.jar", classes, true),
    fileEntry("R.txt", enc("int string lib_name 0x7f010001\n"), false),
    fileEntry("res/values/values.xml", enc("<resources />"), false),
    fileEntry("proguard.txt", enc("-keep class com.example.Lib"), false),
    fileEntry("jni/arm64-v8a/libx.so", enc("ELF"), true),
    fileEntry(
      "libs/repackaged.jar",
      writeZip([fileEntry("com/example/inner/Table.class", enc("cafebabe"), false)]),
      true,
    ),
  ]);
  const artifact: MavenArtifact = {
    coordinate: "com.example:lib:1.0",
    url: "https://example.invalid/lib-1.0.aar",
    sha256: sha(aar),
    size: aar.length,
    packaging: "aar",
  };

  test("a download is checked against its SHA-256 before it is cached", async () => {
    const bad = { ...artifact, sha256: "0".repeat(64) };
    await expect(fetchArtifact(bad, cache, (async () => new Response(Buffer.from(aar))) as never)).rejects.toThrow(
      /checksum mismatch/,
    );
    const file = await fetchArtifact(artifact, cache, (async () => new Response(Buffer.from(aar))) as never);
    expect(sha(new Uint8Array(readFileSync(file)))).toBe(artifact.sha256);
    // cached: no second download
    expect(
      await fetchArtifact(artifact, cache, (async () => {
        throw new Error("no network needed");
      }) as never),
    ).toBe(file);
  });

  test("a cached file that changed stops the build with its name, and nothing is downloaded over it", async () => {
    const home = mkdtempSync(join(tmpdir(), "akan-native-maven-"));
    const file = await fetchArtifact(artifact, home, (async () => new Response(Buffer.from(aar))) as never);
    writeFileSync(file, enc("something else"));
    const changed = await fetchArtifact(artifact, home, (async () => {
      throw new Error("no network needed");
    }) as never).then(String, String);
    expect(changed).toContain("com.example:lib:1.0");
    expect(changed).toContain(file);
    expect(readFileSync(file, "utf8")).toBe("something else");
  });

  test("a file that 4.0.0 kept is taken without network, and only when its hash is the pinned one", async () => {
    const home = mkdtempSync(join(tmpdir(), "akan-native-maven-"));
    const earlier = join(home, "files", "com", "example", "lib", "1.0", "lib-1.0.aar");
    mkdirSync(dirname(earlier), { recursive: true });
    writeFileSync(earlier, aar);
    const offline = (async () => {
      throw new Error("Unable to connect");
    }) as never;
    const file = await fetchArtifact(artifact, home, offline);
    expect(file).not.toBe(earlier);
    expect(sha(new Uint8Array(readFileSync(file)))).toBe(artifact.sha256);
    expect(existsSync(earlier)).toBe(true);
    const other = { ...artifact, sha256: "0".repeat(64) };
    await expect(fetchArtifact(other, home, offline)).rejects.toThrow(/could not be downloaded/);
  });

  test("two locks that pin one coordinate to different files each get their own", async () => {
    const home = mkdtempSync(join(tmpdir(), "akan-native-maven-"));
    const other = writeZip([fileEntry("classes.jar", classes, true)]);
    const twin = { ...artifact, sha256: sha(other), size: other.length };
    const first = await fetchArtifact(artifact, home, (async () => new Response(Buffer.from(aar))) as never);
    const second = await fetchArtifact(twin, home, (async () => new Response(Buffer.from(other))) as never);
    expect([first, second].map((file) => sha(new Uint8Array(readFileSync(file))))).toEqual([
      artifact.sha256,
      twin.sha256,
    ]);
  });

  test("an address on the way that is not https stops a download", async () => {
    const home = mkdtempSync(join(tmpdir(), "akan-native-maven-"));
    const route: Record<string, string> = {
      [artifact.url]: "http://example.invalid/b",
      "http://example.invalid/b": "https://example.invalid/c",
    };
    const through = (steps: Record<string, string>) =>
      (async (url: string) => {
        const to = steps[url];
        return to ? new Response(null, { status: 302, headers: { location: to } }) : new Response(Buffer.from(aar));
      }) as never;
    await expect(fetchArtifact(artifact, home, through(route))).rejects.toThrow(
      "it leads to http://example.invalid/b, which is not https",
    );
    await expect(fetchArtifact(artifact, home, through({ [artifact.url]: artifact.url }))).rejects.toThrow("an end");
    expect(existsSync(await fetchArtifact(artifact, home, through({ [artifact.url]: "/moved.aar" })))).toBe(true);
  });

  test("a file is kept only under its hash, by a name that is no path", async () => {
    const cache = join(mkdtempSync(join(tmpdir(), "akan-cache-")), "maven");
    const served = (async () => new Response("a library")) as unknown as typeof fetch;
    const file = { label: "a library", url: "https://maven.example.com/x", fileName: "x.jar" };
    for (const fileName of ["../../../x.jar", "a/x.jar", "a\\x.jar", "..", ""])
      await expect(pinFile({ ...file, fileName }, cache, served)).rejects.toThrow("cannot be kept");
    await expect(pinnedFile({ ...file, sha256: "../../..", earlier: "x" }, cache, served)).rejects.toThrow(
      "cannot be kept",
    );
    expect(readdirSync(dirname(cache), { recursive: true })).toEqual([]);
  });

  test("a file that cannot be downloaded is named with its address", async () => {
    const home = mkdtempSync(join(tmpdir(), "akan-native-maven-"));
    const offline = await fetchArtifact(artifact, home, (async () => {
      throw new Error("Unable to connect");
    }) as never).then(String, String);
    expect(offline).toContain("com.example:lib:1.0");
    expect(offline).toContain(artifact.url);
    expect(offline).toContain("Unable to connect");
  });

  test("an unpacked copy that no longer matches its archive is made again", async () => {
    const home = mkdtempSync(join(tmpdir(), "akan-native-maven-"));
    const file = await fetchArtifact(artifact, home, (async () => new Response(Buffer.from(aar))) as never);
    const lib = unpackLibrary(artifact, file, home);
    const so = join(home, "unpacked", artifact.sha256, "jni", "arm64-v8a", "libx.so");
    const planted = join(home, "unpacked", artifact.sha256, "res", "values", "planted.xml");
    expect(lib.nativeLibs.map((n) => n.path)).toEqual([so]);
    writeFileSync(so, enc("another ELF"));
    writeFileSync(planted, enc("<resources />"));
    writeFileSync(join(so, "..", "libplanted.so"), enc("ELF"));
    const again = unpackLibrary(artifact, file, home);
    expect(readFileSync(so, "utf8")).toBe("ELF");
    expect(again.nativeLibs.map((n) => n.name)).toEqual(["libx.so"]);
    expect(existsSync(planted)).toBe(false);
  });

  test("notices built into an AAR, merged by name with the POM licenses", () => {
    const text = enc("\n\nLib A:\nMIT text\n\nLib B:\nApache text\n");
    const index = enc(JSON.stringify({ "Lib A": { start: 9, length: 8 }, "Lib B": { start: 26, length: 11 } }));
    const withNotices = writeZip([
      fileEntry("third_party_licenses.json", index, false),
      fileEntry("third_party_licenses.txt", text, true),
    ]);
    expect(embeddedNotices(withNotices)).toEqual([
      { name: "Lib A", text: "MIT text" },
      { name: "Lib B", text: "Apache text" },
    ]);
    expect(embeddedNotices(writeZip([fileEntry("classes.jar", enc("x"), false)]))).toEqual([]);
    const lib = (coordinate: string, notices: { name: string; text: string }[]) =>
      ({
        coordinate,
        licenses: [{ name: "Apache 2.0", url: "http://www.apache.org/licenses/LICENSE-2.0.txt" }],
        notices,
      }) as never;
    const out = licenseNotices([
      lib("com.b:y:2.0", [{ name: "Lib A", text: "first" }]),
      lib("com.a:x:1.0", [
        { name: "Lib A", text: "second" },
        { name: "Kotlin", text: "k" },
      ]),
    ]);
    expect(out.libraries.map((l) => `${l.name} ${l.version}`)).toEqual(["com.a:x 1.0", "com.b:y 2.0"]);
    expect(out.notices).toEqual([
      { name: "Kotlin", text: "k" },
      { name: "Lib A", text: "first" },
    ]);
  });

  test("an AAR unpacks into classes, its own jars, manifest, resources, rules, native libraries and service files", async () => {
    const file = await fetchArtifact(artifact, cache, (async () => new Response(Buffer.from(aar))) as never);
    const lib = unpackLibrary(artifact, file, cache);
    expect(lib.package).toBe("com.example.lib");
    expect(lib.hasResources).toBe(true);
    expect(lib.jars.map((jar) => basename(jar))).toEqual(["classes.jar", "repackaged.jar"]);
    expect(lib.jars.every((jar) => existsSync(jar)) && existsSync(lib.res!) && existsSync(lib.proguard!)).toBe(true);
    expect(lib.nativeLibs.map((n) => `${n.abi}/${n.name}`)).toEqual(["arm64-v8a/libx.so"]);
    expect(lib.services.map((s) => s.name)).toEqual(["com.example.Service"]);
    expect(readFileSync(lib.services[0]!.path, "utf8")).toBe("com.example.Impl\n");
  });
});
