import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileEntry, writeZip } from "../src/lib/apk.ts";
import { mergeLibraryManifests } from "../src/lib/manifestmerge.ts";
import { type Library, unpackLibrary } from "../src/lib/maven.ts";
import { checkRuleFiles, otherOption } from "../src/lib/r8.ts";
import { androidSdkRoot, resolveBuildTools, resolveJdk, TOOLCHAIN } from "../src/lib/toolchains.ts";
import { mergedServices } from "../src/platforms/android.ts";

const zip = (files: Record<string, string | Uint8Array>) =>
  writeZip(
    Object.entries(files).map(([name, content]) =>
      fileEntry(name, typeof content === "string" ? new TextEncoder().encode(content) : content, false),
    ),
  );

function library(files: Record<string, string>, jar: Record<string, string> = {}): Library {
  const home = mkdtempSync(join(tmpdir(), "akan-native-library-rules-"));
  const manifest = '<manifest package="org.example.odd"/>';
  const aar = zip({ "AndroidManifest.xml": manifest, "classes.jar": zip({ "a.txt": "a", ...jar }), ...files });
  const file = join(home, "odd.aar");
  writeFileSync(file, aar);
  const sha256 = createHash("sha256").update(aar).digest("hex");
  return unpackLibrary({ coordinate: "org.example:odd:1.0", url: "", sha256, size: 1, packaging: "aar" }, file, home);
}

const sdk = androidSdkRoot();
const buildTools = sdk ? (resolveBuildTools(sdk)?.dir ?? "") : "";
const androidJar = join(sdk ?? "", "platforms", `android-${TOOLCHAIN.android.compileSdk}`, "android.jar");
const java = resolveJdk();
const hasTools = !!buildTools && existsSync(androidJar) && !!java && existsSync(join(java.home, "bin", "javac"));

const run = (command: string[], cwd: string) => {
  const { exitCode, stdout, stderr } = Bun.spawnSync(command, { cwd });
  if (exitCode) throw new Error(`${stdout}${stderr}`);
};

const layout = (onClick: string) =>
  `<Button xmlns:android="http://schemas.android.com/apk/res/android" android:layout_width="1dp" android:layout_height="1dp" android:onClick="${onClick}"/>`;

/** What a release build does with a library's rules, with the aapt2 and the R8 of this machine. */
function release(lib: Library, ownRules = ""): string {
  const dir = mkdtempSync(join(tmpdir(), "akan-native-library-release-"));
  const [own, services, manifest, dex] = ["own.pro", "libraries.pro", "manifest.pro", "dex"].map((name) =>
    join(dir, name),
  ) as [string, string, string, string];
  writeFileSync(join(dir, "other.pro"), "-keep class org.example.Other { *; }\n");
  writeFileSync(own, `-dontobfuscate\n${ownRules}\n`);
  const names = [...mergedServices([lib]).values()].flat();
  writeFileSync(services, names.map((name) => `-keep class ${name} { <init>(); }\n`).join(""));
  writeFileSync(join(dir, "AndroidManifest.xml"), '<manifest package="org.example.app"><application/></manifest>');
  const aapt2 = join(buildTools, "aapt2");
  const flat = join(dir, "res.zip");
  if (lib.res) run([aapt2, "compile", "--dir", lib.res, "-o", flat], dir);
  run(
    [
      ...[aapt2, "link", "-o", join(dir, "base.apk"), "--manifest", "AndroidManifest.xml"],
      ...["-I", androidJar, ...(lib.res ? ["-R", flat] : []), "--auto-add-overlay", "--proguard", manifest],
    ],
    dir,
  );
  for (const name of ["App", "Other"])
    writeFileSync(join(dir, `${name}.java`), `package org.example; public class ${name} { public void a() {} }`);
  const javaHome = java?.home ?? "";
  run([join(javaHome, "bin", "javac"), "--release", "17", "-d", "classes", "App.java", "Other.java"], dir);
  const classes = ["App", "Other"].map((name) => `org/example/${name}.class`);
  const jar = join(dir, "app.jar");
  writeFileSync(
    jar,
    zip(Object.fromEntries(classes.map((name) => [name, new Uint8Array(readFileSync(join(dir, "classes", name)))]))),
  );
  mkdirSync(dex);
  const rules = [own, services, manifest, ...(lib.proguard ? [lib.proguard] : [])];
  const args = [
    ...["--release", "--min-api", "29", "--lib", androidJar, "--output", dex],
    ...rules.flatMap((path) => ["--pg-conf", path]),
    jar,
  ];
  checkRuleFiles(args, own, [lib]);
  const r8 = ["-cp", join(buildTools, "lib", "d8.jar"), "com.android.tools.r8.R8"];
  run([join(javaHome, "bin", "java"), ...r8, ...args], dir);
  const out = join(dex, "classes.dex");
  return existsSync(out) ? readFileSync(out, "latin1") : "";
}

describe("a library's rules may use only options that name no file", () => {
  test("what libraries publish passes", () => {
    for (const rules of [
      "-dontwarn module-info\n-dontwarn a.b.**,c.d.*",
      "-keep interface androidx.webkit.ProfileStore$-CC {\n  *;\n}",
      "-keepclassmembers class * extends com.google.android.gms.internal.firebase-auth-api.zzaot { <fields>; }",
      "-keepclassmembers class a.Dp { ** box-impl(...); }",
      "-keep @androidx.annotation.Keep class * {*;}\n-keepclasseswithmembers class * { @a.Keep @a.Other <init>(...); }",
      "-keep @interface a.Keep\n-keep public final class * implements @a.Keep a.B",
      "-if class **$$serializer\n-keep,allowobfuscation class <1>",
      "-adaptresourcefilenames okhttp3/internal/publicsuffix/PublicSuffixDatabase.gz",
      "-assumevalues class a.B { static boolean ON return false; static int LEVEL return -1..5; }",
      "-optimizations !code/simplification/arithmetic,!class/unboxing/enum\n-repackageclasses ''\n-ignorewarnings",
      "# Don't write -include other.pro here, or @other.pro\n-keepattributes Signature,*Annotation*",
    ])
      expect(otherOption(rules)).toBeNull();
  });

  test("anything else is found, wherever it stands", () => {
    for (const [rules, option] of [
      ["-include other.pro", "-include"],
      ["-keep class a.B { *; }-include other.pro", "-include"],
      ["-dontobfuscate-include other.pro", "-include"],
      ["-optimizations !code/a-include other.pro", "-include"],
      ["-repackageclasses 'a'-include other.pro", "-include"],
      ["# a comment\r\n-libraryjars a.jar", "-libraryjars"],
      ["@other.pro", "@other.pro"],
      ["-keep class * @other -dontwarn a", "@other"],
      ["-dontwarn a.b @'other.pro'", "@other.pro"],
      ["-applymapping", "-applymapping"],
    ] as const)
      expect([rules, otherOption(rules)]).toEqual([rules, option]);
  });

  test("a rule file of a library, or of a JAR in it, that names another file", () => {
    const rules = "-keep class a.B\n-include assets/other.pro";
    const says =
      "org.example:odd:1.0: proguard.txt has -include; a library's rules may use only R8 options that name no";
    expect(() => library({ "proguard.txt": rules, "assets/other.pro": "" })).toThrow(says);
    expect(() => library({}, { "META-INF/com.android.tools/r8/a.pro": rules })).toThrow("r8/a.pro has -include");
    expect(() => library({}, { "META-INF/proguard/a.pro": rules })).toThrow("META-INF/proguard/a.pro has -include");
  });

  test("a rule file of a library that names another file after @", () => {
    expect(() => library({ "proguard.txt": "@assets/other.pro", "assets/other.pro": "" })).toThrow(
      "org.example:odd:1.0: proguard.txt has @assets/other.pro",
    );
  });

  test("a name in META-INF/services is a class name", () => {
    const services = (text: string) => mergedServices([library({}, { "META-INF/services/a.S": text })]).get("a.S");
    expect(services("# a comment\norg.example.App # one more\n\norg.example.Other$B")).toEqual([
      "org.example.App",
      "org.example.Other$B",
    ]);
    expect(services("org.kxml2.io.KXmlParser,org.kxml2.io.KXmlSerializer")).toHaveLength(1);
    expect(() => services("org.example.App { *; } -include other.pro")).toThrow(
      'org.example:odd:1.0: META-INF/services/a.S holds "org.example.App { *; } -include other.pro", which is no class name',
    );
  });

  test("a component's name is a class name", () => {
    const xml = `<manifest package="a.b"><application><activity-alias android:name="a.B { *; }"/></application></manifest>`;
    expect(() =>
      mergeLibraryManifests([{ from: "org.example:odd:1.0", xml }], { applicationId: "org.example.app" }),
    ).toThrow('org.example:odd:1.0: <activity-alias> is named "a.B { *; }", which is no class name');
  });

  test.skipIf(!hasTools)(
    "with this machine's R8: a library's rules, services and layouts",
    () => {
      const asset = { "assets/other.pro": "-keep class org.example.Other { *; }" };
      const usual = library(
        { "proguard.txt": "-keepnames class org.example.Other", "res/layout/sheet.xml": layout("tap") },
        { "META-INF/services/org.example.S": "org.example.App" },
      );
      const dex = release(usual);
      expect(dex).toContain("Lorg/example/App;");
      expect(dex).not.toContain("Lorg/example/Other;");
      const outcomes = (
        [
          [{ "proguard.txt": "-include assets/other.pro", ...asset }, {}],
          [{ "proguard.txt": "@assets/other.pro", ...asset }, {}],
          [{}, { "META-INF/services/a.S": "org.example.App { *; } -include other.pro -keep class a.B" }],
          [{ "res/layout/sheet.xml": layout("a(); } -include other.pro -keepclassmembers class * { *** b") }, {}],
        ] as [Record<string, string>, Record<string, string>][]
      ).map(([files, jar]) => {
        try {
          return `built${release(library(files, jar)).includes("Lorg/example/Other;") ? " with the other file" : ""}`;
        } catch (error) {
          return String(error).replace(/[;,] .*/s, "");
        }
      });
      expect(outcomes).toEqual([
        "CliError: org.example:odd:1.0: proguard.txt has -include",
        "CliError: org.example:odd:1.0: proguard.txt has @assets/other.pro",
        'CliError: org.example:odd:1.0: META-INF/services/a.S holds "org.example.App { *',
        "CliError: org.example:odd:1.0: manifest.pro has -include",
      ]);
    },
    120_000,
  );

  test.skipIf(!hasTools)(
    "the app's own rules may name a file",
    () => {
      const dex = release(library({ "proguard.txt": "-keep class org.example.App" }), "-include other.pro");
      expect(dex).toContain("Lorg/example/Other;");
    },
    60_000,
  );
});
