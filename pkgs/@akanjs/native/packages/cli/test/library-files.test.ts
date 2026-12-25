import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assembleApk, assembleBundleModule, fileEntry, readZip, writeZip } from "../src/lib/apk.ts";
import { libraryFiles } from "../src/lib/library-files.ts";
import { librarySymbols } from "../src/lib/library-r.ts";
import { withLogSink } from "../src/lib/log.ts";
import { type Library, unpackLibrary } from "../src/lib/maven.ts";
import { missingClasses } from "../src/lib/r8.ts";
import { elf64 } from "./fixtures/elf.ts";

const home = mkdtempSync(join(tmpdir(), "akan-native-library-files-"));
const bytes = (content: string | Uint8Array) =>
  typeof content === "string" ? new TextEncoder().encode(content) : content;
const zip = (files: Record<string, string | Uint8Array>) =>
  writeZip(Object.entries(files).map(([name, content]) => fileEntry(name, bytes(content), false)));

function library(name: string, files: Record<string, string | Uint8Array>, jar: Record<string, string> = {}): Library {
  const aar = zip({ "classes.jar": zip({ "a/B.class": name, ...jar }), ...files });
  const sha256 = createHash("sha256").update(aar).digest("hex");
  const file = join(home, `${name}.aar`);
  writeFileSync(file, aar);
  const coordinate = `org.example:${name}:1.0`;
  return unpackLibrary({ coordinate, url: "", sha256, size: aar.length, packaging: "aar" }, file, home);
}

const warnings = (fn: () => unknown) => {
  const out: string[] = [];
  withLogSink(({ level, message }) => level === "warn" && out.push(message), fn);
  return out;
};
const names = (libraries: Library[], own: string[] = [], release = true) =>
  libraryFiles(libraries, new Set(own), release).map(({ name }) => name);

describe("files a library brings", () => {
  test("assets and Java resources come along, build files do not", () => {
    const login = library(
      "login",
      { "assets/models/a.tflite": "model", "libs/inner.jar": zip({ "inner.properties": "v=1" }) },
      {
        "okhttp3/internal/publicsuffix/publicsuffixes.gz": "list",
        "META-INF/mailcap": "text/plain",
        "META-INF/MANIFEST.MF": "Manifest-Version: 1.0",
        "META-INF/androidx.core_core.version": "1.0",
        "META-INF/core_release.kotlin_module": "x",
        "META-INF/maven/org.example/login/pom.xml": "<project/>",
        "LICENSE.txt": "Apache",
      },
    );
    expect(names([login]).sort()).toEqual([
      "META-INF/mailcap",
      "assets/models/a.tflite",
      "inner.properties",
      "okhttp3/internal/publicsuffix/publicsuffixes.gz",
    ]);
  });

  test("a name that leads out of the archive, or an R8 rule that writes a file, stops with the library's name", () => {
    const refused = (files: Record<string, string>, jar?: Record<string, string>) => {
      try {
        return String(library("odd", files, jar));
      } catch (error) {
        return String(error);
      }
    };
    expect(refused({ "res/raw/A.txt": "1", "res/raw/a.txt": "2" })).toContain(
      "org.example:odd:1.0 holds res/raw/A.txt and res/raw/a.txt, which are one file on a Mac",
    );
    const map = "-keep class a.B\n-printmapping /tmp/map.txt";
    expect(refused({ "jni/../libx.so": "ELF" })).toContain('org.example:odd:1.0 holds "jni/../libx.so"');
    expect(refused({ "assets/x/../app/index.html": "x" })).toContain("leads out of it");
    expect(refused({}, { "../x.properties": "x" })).toContain('holds "../x.properties"');
    expect(refused({ "proguard.txt": map })).toContain("org.example:odd:1.0: proguard.txt has -printmapping");
    expect(refused({}, { "META-INF/com.android.tools/r8/a.pro": map })).toContain("has -printmapping");
    expect(refused({ "proguard.txt": "# no -printmapping here\n-keep class a.B" })).toBe("[object Object]");
  });

  test("one name with two contents stops, and the app's own file settles it", () => {
    const [one, two, same] = ["one", "two", "one"].map((content, i) =>
      library(`clash${i}`, { "assets/config.json": content }),
    ) as [Library, Library, Library];
    expect(names([one, same])).toEqual(["assets/config.json"]);
    expect(() => names([one, two])).toThrow(
      /org\.example:clash0:1\.0 and org\.example:clash1:1\.0 bring different files as assets\/config\.json.*android\/assets\/config\.json/,
    );
    expect(names([one, two], ["assets/config.json"])).toEqual([]);
  });

  test("a library cannot bring pages of the app or its dex files", () => {
    expect(() => names([library("page", { "assets/app/index.html": "<html>" })])).toThrow(/the app's own pages/);
    expect(() => library("dex", {}, { "classes2.dex": "dex" })).toThrow(/org\.example:dex:1\.0 holds classes2\.dex/);
    const base = zip({ "AndroidManifest.xml": "x", "resources.arsc": "y" });
    const extra = [{ name: "resources.arsc", bytes: bytes("other") }];
    const assetsDir = mkdtempSync(join(tmpdir(), "akan-native-no-assets-"));
    expect(() => assembleApk({ base, dex: [], assetsDir, extra })).toThrow(/would hold resources\.arsc twice/);
  });

  test("a model is stored as it is, since it is opened in place", () => {
    const assetsDir = mkdtempSync(join(tmpdir(), "akan-native-no-assets-"));
    const extra = ["assets/m.tflite", "assets/m.txt", "m.properties"].map((name) => ({
      name,
      bytes: bytes("a".repeat(400)),
    }));
    const input = { base: zip({ "AndroidManifest.xml": "x" }), dex: [], assetsDir, extra };
    const stored = (apk: Uint8Array) => readZip(apk).flatMap(({ name, method }) => (method ? [] : name));
    expect(stored(assembleApk(input))).toContain("assets/m.tflite");
    expect(stored(assembleApk(input))).not.toContain("assets/m.txt");
    expect(readZip(assembleBundleModule(input)).map(({ name }) => name)).toEqual([
      "manifest/AndroidManifest.xml",
      "assets/m.tflite",
      "assets/m.txt",
      "root/m.properties",
    ]);
  });
});

describe("native code of libraries", () => {
  const so = (...abis: string[]) => Object.fromEntries(abis.map((abi) => [`jni/${abi}/libx.so`, elf64(16384)]));
  const other = (...abis: string[]) => Object.fromEntries(abis.map((abi) => [`jni/${abi}/liby.so`, elf64(65536)]));

  test("an ABI that one library lacks is left out for all, and said", () => {
    const libraries = [library("x", so("arm64-v8a", "x86_64", "x86")), library("y", other("arm64-v8a", "x86_64"))];
    expect(names(libraries)).toEqual([
      "lib/arm64-v8a/libx.so",
      "lib/x86_64/libx.so",
      "lib/arm64-v8a/liby.so",
      "lib/x86_64/liby.so",
    ]);
    expect(warnings(() => names(libraries))).toEqual([
      "the app has no native code for x86: org.example:y:1.0 brings none",
    ]);
    expect(() => names([library("old", so("armeabi-v7a"))])).toThrow(/for armeabi-v7a only, not for arm64-v8a/);
  });

  test("4 KB pages are a warning in a debug build and stop a release", () => {
    const small = library("small", { "jni/arm64-v8a/libz.so": elf64(4096), "jni/armeabi-v7a/libz.so": "32-bit" });
    expect(warnings(() => names([small], [], false))[0]).toContain("lib/arm64-v8a/libz.so of org.example:small:1.0");
    expect(() => names([small])).toThrow(/16 KB memory pages.*org\.example:small:1\.0/);
  });

  test("the same library file from two libraries is one, another file stops", () => {
    const shared = library("shared", so("arm64-v8a"));
    const twin = library("twin", { ...so("arm64-v8a"), "assets/a": "a" });
    expect(names([shared, twin])).toEqual(["lib/arm64-v8a/libx.so", "assets/a"]);
    const newer = library("newer", { "jni/arm64-v8a/libx.so": elf64(32768) });
    expect(() => names([shared, newer])).toThrow(/different files as lib\/arm64-v8a\/libx\.so/);
  });
});

describe("R classes", () => {
  const app = `int string app_name 0x7f0b0001
int string login 0x7f0b0002
int[] styleable Button { 0x7f010002, 0x0 }
int styleable Button_android_text 1`;

  test("a library's R holds its own entries with the app's ids", () => {
    const one = { coordinate: "a:a:1", package: "org.a", symbols: "int string login 0x0\nint string gone 0x0\n" };
    const styles = "int[] styleable Button { 0x0, 0x0 }\nint styleable Button_android_text 1\n";
    const sources = librarySymbols(app, [one, { coordinate: "b:b:1", package: "org.a", symbols: styles }]);
    expect([...sources.keys()]).toEqual(["org.a"]);
    const source = sources.get("org.a") ?? "";
    expect(source).toContain("int login = 0x7f0b0002;");
    expect(source).toContain("int[] Button = { 0x7f010002, 0x0 };");
    expect(source).not.toMatch(/app_name|gone/);
  });

  test("a package that is no package name does not become a path", () => {
    const planted = { coordinate: "a:a:1", package: "../../x", symbols: "int string login 0x0" };
    expect(() => librarySymbols(app, [planted])).toThrow(/a:a:1.*no package name/);
  });
});

test("classes R8 misses become lines to paste", () => {
  const output = `Warning: something
Missing class org.conscrypt.Conscrypt$Version (referenced from: boolean okhttp3.internal.platform.ConscryptPlatform$Companion.atLeastVersion(int, int, int))
Missing class org.conscrypt.Conscrypt (referenced from: okhttp3.internal.platform.ConscryptPlatform okhttp3.internal.platform.ConscryptPlatform$Companion.buildIfSupported() and 4 other contexts)
Error: Missing classes detected while running R8.`;
  const text = missingClasses(output) ?? "";
  expect(text).toContain('  "-dontwarn org.conscrypt.Conscrypt",\n  "-dontwarn org.conscrypt.Conscrypt$Version"');
  expect(text).toContain("android.proguard");
  expect(missingClasses("Error: something else")).toBeNull();
});
