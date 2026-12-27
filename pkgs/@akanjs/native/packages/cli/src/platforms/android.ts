// akan-native build android: an APK built with the SDK tools only, no Gradle (docs/research/android.md §2.3):
//   aapt2 compile (theme, colors, launcher icon) + aapt2 link → kotlinc → d8 (dev, with a cached kotlin-stdlib dex) or R8 (release)
//   → Bun APK assembler (dex + assets, 4-byte alignment) → apksigner (v3, ~/.akan/native/debug.keystore)

import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileEntry, writeZip } from "../lib/apk.ts";
import { type Library, mavenCache, prepareLibraries } from "../lib/maven.ts";
import { lockedLibraries } from "../lib/native-lock.ts";
import {
  androidSdkRoot,
  javaEnv,
  type Jdk,
  type KotlinToolchain,
  resolveBuildTools,
  resolveJdk,
  resolveKotlin,
  sdkHint,
  studioSdkRoot,
  TOOLCHAIN,
} from "../lib/toolchains.ts";

import { apiVersionsFor, checkApiLevels, formatApiProblems, loadApiVersions } from "../lib/apilevel.ts";
import { exec, execOrThrow, type ExecResult } from "../lib/exec.ts";
import { sha } from "../lib/fingerprint.ts";
import { CliError, dim, log, ToolchainError } from "../lib/log.ts";
import {
  kotlinFeatures,
  kotlinRegistry,
  type NativePlugin,
  pluginMinSdk,
  writePluginBindings,
} from "../lib/native-plugins.ts";
import { type AndroidSigning, type BuildContext, nativeAppName, SigningError } from "../lib/prepare.ts";
import type { AndroidManifest, ResolvedConfig } from "../lib/project.ts";
import { CLASS_NAME } from "../lib/r8.ts";
import { PACKAGE_ROOT } from "../lib/root.ts";
import { kotlinVectorData } from "../lib/vectors.ts";

export const SHELL_SRC = join(PACKAGE_ROOT, "native", "android", "src");
/** Android 10. Newer framework APIs live in ApiN classes behind SDK_INT checks (lib/apilevel.ts). */
export const MIN_SDK = 29;
/** Chromium major: akanjs's page code uses iterator helpers (122); under it every call its fetch client makes throws. */
export const MIN_WEBVIEW = 122;
export const targetSdk = (ctx: BuildContext): number =>
  ctx.project.config.android?.targetSdk ?? TOOLCHAIN.android.targetSdks[0];
export const ACTIVITY = "com.akanjs.runtime.AkanNativeActivity";

export interface AndroidTools {
  sdk: string;
  androidJar: string;
  aapt2: string;
  d8: string;
  d8Jar: string;
  apksigner: string;
  adb: string;
  emulator: string;
}

let buildToolsWarned = false;
let runsHere = false;

//? The SDK's Linux downloads are x86-64 whatever the computer is; another CPU runs them only through an emulator.
function assertRuns(aapt2: string): void {
  if (runsHere || process.platform !== "linux" || process.arch === "x64") return;
  try {
    runsHere = Bun.spawnSync([aapt2, "version"], { stdout: "ignore", stderr: "ignore" }).exitCode === 0;
  } catch {
    runsHere = false;
  }
  if (runsHere) return;
  throw new ToolchainError(
    `Google builds the Android SDK's Linux tools for x86-64 only, and ${aapt2} does not run on this ${process.arch} computer. Build the Android app on an x86-64 Linux or a Mac.`,
  );
}

/** SDK tools, pinned build-tools first (CLI-10). No JDK or Kotlin needed: see javaToolchain(). */
export function androidTools(): AndroidTools {
  const sdk = androidSdkRoot();
  if (!sdk)
    throw new ToolchainError(
      `Android SDK not found: install Android Studio, or set ANDROID_HOME to the SDK's folder (without it, ${studioSdkRoot()} is looked in).`,
    );
  const bt = resolveBuildTools(sdk);
  const platform = `android-${TOOLCHAIN.android.compileSdk}`;
  const androidJar = join(sdk, "platforms", platform, "android.jar");
  const missing = [
    ...(bt ? [] : [`build-tools;${TOOLCHAIN.android.buildTools}`]),
    ...(existsSync(androidJar) ? [] : [`platforms;${platform}`]),
  ];
  if (!bt || missing.length)
    throw new ToolchainError(`${sdk} lacks what builds an Android app. ${sdkHint(sdk, missing)}`);
  if (bt.warning && !buildToolsWarned) {
    log.warn(bt.warning);
    buildToolsWarned = true;
  }
  const aapt2 = join(bt.dir, "aapt2");
  assertRuns(aapt2);
  return {
    sdk,
    androidJar,
    aapt2,
    d8: join(bt.dir, "d8"),
    d8Jar: join(bt.dir, "lib", "d8.jar"),
    apksigner: join(bt.dir, "apksigner"),
    adb: join(sdk, "platform-tools", "adb"),
    emulator: join(sdk, "emulator", "emulator"),
  };
}

/** What starts an app on a device, beside what builds it. */
export function assertAndroidLauncher({ sdk, adb }: AndroidTools): void {
  if (existsSync(adb)) return;
  throw new ToolchainError(`${sdk} has no adb, which starts the app on a device. ${sdkHint(sdk, ["platform-tools"])}`);
}

interface JavaToolchain {
  jdk: Jdk;
  kotlin: KotlinToolchain;
  /** JAVA_HOME + PATH for kotlinc, d8, R8, apksigner and keytool: one JDK for every Java tool. */
  env: Record<string, string>;
}

export function androidJdk(): Jdk {
  const jdk = resolveJdk();
  if (jdk) return jdk;
  throw new ToolchainError(
    `No JDK ${TOOLCHAIN.jdk.minMajor} or newer found: Android Studio brings one, and so does https://adoptium.net or a package such as openjdk-${TOOLCHAIN.jdk.version.split(".")[0]}-jdk-headless. JAVA_HOME names one elsewhere.`,
  );
}

/** The JDK and the pinned kotlinc (installed on first use, CLI-10). */
export async function javaToolchain(): Promise<JavaToolchain> {
  const jdk = androidJdk();
  const env = javaEnv(jdk);
  const kotlin = await resolveKotlin({ javaEnv: env });
  if (kotlin.warning) log.warn(kotlin.warning);
  log.info(dim(`kotlinc ${kotlin.version} (${kotlin.source}), JDK ${jdk.version} (${jdk.source})`));
  return { jdk, kotlin, env };
}

function xml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// Every config change the activity handles itself; recreating it would reload the WebView.
const CONFIG_CHANGES =
  "orientation|screenSize|screenLayout|smallestScreenSize|density|keyboard|keyboardHidden|navigation|uiMode|locale|layoutDirection|fontScale|fontWeightAdjustment|colorMode|touchscreen|mcc|mnc|grammaticalGender";

/**
 * The applicationId: app.id, plus android.debugAppIdSuffix in debug builds so they install next to
 * the release app (and match, say, a server's assetlinks entry for "<id>.debug").
 */
export function androidAppId(ctx: BuildContext): string {
  const { app, android } = ctx.project.config;
  return app.id + (ctx.dev ? (android?.debugAppIdSuffix ?? "") : "");
}

export function androidManifest(
  ctx: BuildContext,
  permissions: string[],
  applicationXml: string[],
  manifestXml: string[] = [],
  icon = false,
  activityXml: string[] = [],
  applicationAttrs: [string, string][] = [],
): string {
  const { config } = ctx.project;
  const { app } = config;
  const appId = androidAppId(ctx);
  return `<?xml version="1.0" encoding="utf-8"?>
<!-- Generated by akan-native build. Do not edit. -->
<manifest xmlns:android="http://schemas.android.com/apk/res/android"
    package="${appId}"
    android:versionCode="${app.build}"
    android:versionName="${xml(app.version)}">

    <uses-sdk android:minSdkVersion="${MIN_SDK}" android:targetSdkVersion="${targetSdk(ctx)}" />
    <uses-permission android:name="android.permission.INTERNET" />
${permissions.map((p) => `    <uses-permission android:name="${xml(p)}" />`).join("\n")}
${manifestXml.map((x) => `    ${x.replaceAll(`\${applicationId}`, appId)}`).join("\n")}

    <application
        android:name="com.akanjs.runtime.AkanNativeApplication"
        android:label="${xml(nativeAppName(ctx, "android"))}"
${icon ? `        android:icon="@mipmap/ic_launcher"\n` : ""}${ctx.dev ? `        android:networkSecurityConfig="@xml/akan_native_network_security"\n` : ""}        android:theme="@style/AkanNativeTheme"
        android:allowBackup="false"
        android:supportsRtl="true"
${applicationAttrs.map(([n, v]) => `        ${n}="${xml(v)}"\n`).join("")}        android:enableOnBackInvokedCallback="true">

        <activity
            android:name="${ACTIVITY}"
            android:exported="true"
            android:launchMode="singleTask"
            android:windowSoftInputMode="adjustResize"
            android:configChanges="${CONFIG_CHANGES}">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
${config.deepLinks.schemes
  .map(
    (scheme) => `            <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="${xml(scheme)}" />
            </intent-filter>`,
  )
  .join("\n")}
${config.deepLinks.domains
  .map(
    ({
      host,
      pathPrefixes,
    }) => `            <!-- App link (O5-2): verified against https://${xml(host)}/.well-known/assetlinks.json -->
            <intent-filter android:autoVerify="true">
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="https" />
                <data android:host="${xml(host)}" />
${pathPrefixes.map((prefix) => `                <data android:pathPrefix="${xml(prefix)}" />\n`).join("")}            </intent-filter>`,
  )
  .join("\n")}
${activityXml.map((x) => `            ${x.replaceAll(`\${applicationId}`, appId)}`).join("\n")}
        </activity>

        <!-- Framework-only replacement for androidx FileProvider (camera EXTRA_OUTPUT, plugins.md C4) -->
        <provider
            android:name="com.akanjs.runtime.AkanNativeFileProvider"
            android:authorities="${appId}.akan-native.files"
            android:exported="false"
            android:grantUriPermissions="true" />
${applicationXml.map((x) => `        ${x.replaceAll(`\${applicationId}`, appId)}`).join("\n")}
    </application>
</manifest>
`;
}

export const PROGUARD = `# Generated by akan-native build.
# The R8 command line does not read the manifest: keep its entry points explicitly.
-keep class com.akanjs.runtime.AkanNativeActivity { *; }
-keep class com.akanjs.runtime.AkanNativeApplication { *; }
-keep class com.akanjs.runtime.AkanNativeFileProvider { *; }
-keepattributes *Annotation*,SourceFile,LineNumberTable
-dontobfuscate
# kotlin-stdlib is compiled against the compile-only annotations-13.0.jar
-dontwarn org.jetbrains.annotations.**
`;

export function kotlinSources(dir: string): string[] {
  return [...new Bun.Glob("**/*.kt").scanSync({ cwd: dir, absolute: true })].sort();
}

/** kotlin-stdlib dexed once per Kotlin version (dev builds put it in classes2.dex). */
export async function stdlibDex(tools: AndroidTools, java: JavaToolchain): Promise<Uint8Array> {
  const stdlib = java.kotlin.stdlib;
  const key = sha([stdlib, String(statSync(stdlib).size), String(MIN_SDK)]).slice(0, 16);
  const dir = join(homedir(), ".akan", "native", "cache", `kotlin-stdlib-dex-${key}`);
  const dex = join(dir, "classes.dex");
  if (!existsSync(dex)) {
    log.step("dex: kotlin-stdlib (once per Kotlin version)");
    mkdirSync(dir, { recursive: true });
    await execOrThrow(
      [tools.d8, "--debug", "--min-api", String(MIN_SDK), "--lib", tools.androidJar, "--output", dir, stdlib],
      { env: java.env },
    );
  }
  return new Uint8Array(readFileSync(dex));
}

async function debugKeystore(java: JavaToolchain): Promise<string> {
  const path = join(homedir(), ".akan", "native", "debug.keystore");
  if (!existsSync(path)) {
    log.step("sign: creating ~/.akan/native/debug.keystore");
    mkdirSync(join(homedir(), ".akan", "native"), { recursive: true });
    // JDK keytool defaults to PKCS12, where store and key passwords must match.
    await execOrThrow(
      [
        join(java.jdk.home, "bin", "keytool"),
        "-genkeypair",
        "-keystore",
        path,
        "-storepass",
        "android",
        "-keypass",
        "android",
        "-alias",
        "androiddebugkey",
        "-keyalg",
        "RSA",
        "-keysize",
        "2048",
        "-validity",
        "10000",
        "-dname",
        "CN=Android Debug,O=Android,C=US",
        "-noprompt",
      ],
      { echo: false, env: java.env },
    );
  }
  return path;
}

// ------------------------------------------------------------------ pinned Maven libraries (O8)

/** Rules for code the pinned libraries reference but do not ship (optional dependencies Gradle apps also leave out). */
export const MAVEN_PROGUARD = `# Pinned Maven libraries (native/android/maven.lock.json): optional dependencies they never load here.
-dontwarn com.google.errorprone.annotations.**
-dontwarn javax.annotation.**
-dontwarn org.checkerframework.**
-dontwarn com.google.j2objc.annotations.**
-dontwarn org.codehaus.mojo.animal_sniffer.**`;

/** The locked libraries the plugins' android.maven roots bring, downloaded and unpacked; none without roots. */
export async function mavenLibraries(plugins: NativePlugin<AndroidManifest>[], appDir: string): Promise<Library[]> {
  const roots = plugins.flatMap(({ native }) => native.maven ?? []);
  const libraries = await prepareLibraries(lockedLibraries(appDir, roots));
  if (libraries.length) log.info(dim(`maven: ${libraries.length} pinned libraries`));
  return libraries;
}

/** META-INF/services files of all libraries, one list of implementations per service. */
export function mergedServices(libraries: Library[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const lib of libraries) {
    for (const service of lib.services) {
      const impls = readFileSync(service.path, "utf8")
        .split("\n")
        .map((l) => l.replace(/#.*/, "").trim())
        .filter(Boolean);
      // kxml2 and xpp3 write two names on one line, with a comma.
      const other = impls.find((impl) => !impl.split(",").every((name) => CLASS_NAME.test(name.trim())));
      if (other)
        throw new CliError(
          `${lib.coordinate}: META-INF/services/${service.name} holds ${JSON.stringify(other)}, which is no class name`,
        );
      const list = out.get(service.name) ?? [];
      for (const impl of impls) if (!list.includes(impl)) list.push(impl);
      out.set(service.name, list);
    }
  }
  return out;
}

/** An AAR's res/ compiled once per aapt2 (flat files for `aapt2 link -R`). */
export async function compiledLibraryRes(aapt2: string, lib: Library): Promise<string | null> {
  if (!lib.res) return null;
  const out = join(mavenCache(), "compiled", `${sha([aapt2, lib.res]).slice(0, 32)}.zip`);
  if (existsSync(out)) return out;
  mkdirSync(dirname(out), { recursive: true });
  const tmp = `${out}.${process.pid}.tmp`;
  await execOrThrow([aapt2, "compile", "--dir", lib.res, "-o", tmp], { echo: false });
  renameSync(tmp, out);
  return out;
}

/** The R.java files aapt2 wrote, compiled with the JDK's javac and packed as a jar. */
export async function compileRClasses(
  java: JavaToolchain,
  sources: string,
  classes: string,
  jar: string,
): Promise<string> {
  const files = walkFiles(sources).filter((f) => f.endsWith(".java"));
  rmSync(classes, { recursive: true, force: true });
  mkdirSync(classes, { recursive: true });
  await execOrThrow(
    [join(java.jdk.home, "bin", "javac"), "-nowarn", "-encoding", "UTF-8", "--release", "17", "-d", classes, ...files],
    { echo: false, env: java.env },
  );
  writeFileSync(
    jar,
    writeZip(
      walkFiles(classes).map((f) =>
        fileEntry(relative(classes, f).split("\\").join("/"), new Uint8Array(readFileSync(f)), false),
      ),
    ),
  );
  return jar;
}

function walkFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walkFiles(path) : [path];
  });
}

/** Debug builds: the libraries' dex, made once per closure and cached like kotlin-stdlib's. */
export async function libraryDex(tools: AndroidTools, java: JavaToolchain, jars: string[]): Promise<Uint8Array[]> {
  const key = sha([tools.d8, String(MIN_SDK), java.kotlin.stdlib, ...jars]).slice(0, 16);
  const dir = join(homedir(), ".akan", "native", "cache", `maven-dex-${key}`);
  if (!existsSync(join(dir, "classes.dex"))) {
    log.step(`dex: ${jars.length} pinned libraries (once per closure)`);
    const tmp = `${dir}.${process.pid}.tmp`;
    rmSync(tmp, { recursive: true, force: true });
    mkdirSync(tmp, { recursive: true });
    await execOrThrow(
      [
        tools.d8,
        "--debug",
        "--min-api",
        String(MIN_SDK),
        "--lib",
        tools.androidJar,
        "--classpath",
        java.kotlin.stdlib,
        "--output",
        tmp,
        ...jars,
      ],
      { echo: false, env: java.env },
    );
    rmSync(dir, { recursive: true, force: true });
    renameSync(tmp, dir);
  }
  return dexIn(dir);
}

/** A jar dexed into `out` (the R classes of a debug build). */
export async function dexFilesOf(
  tools: AndroidTools,
  java: JavaToolchain,
  jar: string,
  out: string,
): Promise<Uint8Array[]> {
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  await execOrThrow(
    [tools.d8, "--debug", "--min-api", String(MIN_SDK), "--lib", tools.androidJar, "--output", out, jar],
    { echo: false, env: java.env },
  );
  return dexIn(out);
}

function dexIn(dir: string): Uint8Array[] {
  return readdirSync(dir)
    .filter((f) => /^classes\d*\.dex$/.test(f))
    .sort((a, b) => dexIndex(a) - dexIndex(b))
    .map((f) => new Uint8Array(readFileSync(join(dir, f))));
}

export const dexIndex = (name: string) => Number(/^classes(\d*)\.dex$/.exec(name)?.[1] || 1);

/**
 * The key a build signs with, and the child env that carries its passwords (apksigner and jarsigner
 * read env:NAME, so they appear on no command line). Release builds use the app's key from the
 * build options; without one they fall back to ~/.akan/native/debug.keystore with a warning.
 */
export async function signingKey(
  ctx: BuildContext,
  java: JavaToolchain,
): Promise<{ keystore: string; alias: string; env: Record<string, string>; release: boolean }> {
  const configured = ctx.dev ? undefined : ctx.android?.signing;
  if (configured) {
    const keystore = resolve(ctx.project.appDir, configured.keystore);
    if (!existsSync(keystore)) throw new SigningError(`keystore ${keystore} not found`);
    if (!configured.alias || !configured.storePassword)
      throw new SigningError("the release key needs an alias and a store password");
    return {
      keystore,
      alias: configured.alias,
      env: {
        AKAN_NATIVE_KS_PASS: configured.storePassword,
        AKAN_NATIVE_KEY_PASS: configured.keyPassword ?? configured.storePassword,
      },
      release: true,
    };
  }
  if (!ctx.dev) {
    log.warn(
      "release build signed with ~/.akan/native/debug.keystore: fine for testing, not for Google Play (`akan release-android` signs with the upload key its environment names)",
    );
  }
  return {
    keystore: await debugKeystore(java),
    alias: "androiddebugkey",
    env: { AKAN_NATIVE_KS_PASS: "android", AKAN_NATIVE_KEY_PASS: "android" },
    release: false,
  };
}

export function androidSigningFromEnv(
  env: Record<string, string | undefined> = process.env,
): AndroidSigning | undefined {
  const keystore = env.AKAN_NATIVE_ANDROID_KEYSTORE;
  if (!keystore) return undefined;
  return {
    keystore,
    alias: env.AKAN_NATIVE_ANDROID_KEY_ALIAS ?? "",
    storePassword: env.AKAN_NATIVE_ANDROID_KEYSTORE_PASSWORD ?? "",
    keyPassword: env.AKAN_NATIVE_ANDROID_KEY_PASSWORD,
  };
}

// ------------------------------------------------------------------ run

/**
 * push.android (N13) → resources and <application> meta-data: Firebase's default channel, icon and
 * color for the notifications it shows itself (the app not in front), and the channel's name and
 * importance for the plugin, which creates the channel at startup so Firebase finds it later.
 */
export function pushResources(res: string, config: Pick<ResolvedConfig, "push">, appDir: string): string[] {
  const settings = config.push?.android;
  if (!settings) return [];
  const meta = (name: string, attr: "value" | "resource", value: string) =>
    `<meta-data android:name="${name}" android:${attr}="${xml(value)}" />`;
  const out: string[] = [];
  if (settings.channel) {
    const { id, name, importance = "default", description } = settings.channel;
    out.push(meta("com.google.firebase.messaging.default_notification_channel_id", "value", id));
    out.push(
      meta("com.akanjs.push.channel_name", "value", name),
      meta("com.akanjs.push.channel_importance", "value", importance),
    );
    if (description) out.push(meta("com.akanjs.push.channel_description", "value", description));
  }
  if (settings.smallIcon) {
    mkdirSync(join(res, "drawable-xxxhdpi"), { recursive: true });
    cpSync(resolve(appDir, settings.smallIcon), join(res, "drawable-xxxhdpi", "akan_native_push_icon.png"));
    out.push(
      meta("com.google.firebase.messaging.default_notification_icon", "resource", "@drawable/akan_native_push_icon"),
    );
  }
  if (settings.color) {
    mkdirSync(join(res, "values"), { recursive: true });
    writeFileSync(
      join(res, "values", "akan_native_push.xml"),
      `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="akan_native_push_color">${settings.color}</color>\n</resources>\n`,
    );
    out.push(
      meta("com.google.firebase.messaging.default_notification_color", "resource", "@color/akan_native_push_color"),
    );
  }
  if (settings.senderPhoto) out.push(meta("com.akanjs.push.sender_photo", "value", "true"));
  return out;
}

/** Fails the build when compiled code reaches a framework API above minSdk outside an ApiN class (lib/apilevel.ts). */
export function checkApis(jar: string, plugins: NativePlugin<AndroidManifest>[], androidJar: string): void {
  const xml = apiVersionsFor(androidJar);
  if (!xml) {
    log.warn(`no data/api-versions.xml next to ${androidJar}: API levels are not checked`);
    return;
  }
  const packageLevels = plugins.map(({ plugin, native }): [string, number] => [
    native.class.slice(0, native.class.lastIndexOf(".") + 1).replace(/\./g, "/"),
    pluginMinSdk(plugin.manifest.id, native, MIN_SDK, TOOLCHAIN.android.compileSdk),
  ]);
  const problems = checkApiLevels(new Uint8Array(readFileSync(jar)), loadApiVersions(xml), MIN_SDK, packageLevels);
  if (problems.length) throw new CliError(formatApiProblems(problems, MIN_SDK));
}

/**
 * `akan-native plugin compile android`: compiles the shell, these plugins and their generated bindings
 * with a registry of just them, in a fresh temporary folder (so several checks can run at once).
 */
export async function compileAndroidPlugins(
  plugins: NativePlugin<AndroidManifest>[],
  appDir: string,
): Promise<ExecResult> {
  const tools = androidTools();
  const java = await javaToolchain();
  const dir = mkdtempSync(join(tmpdir(), "akan-native-compile-android-"));
  try {
    const registry = join(dir, "kotlin", "com", "akanjs", "generated", "AkanNativeGeneratedPlugins.kt");
    mkdirSync(dirname(registry), { recursive: true });
    writeFileSync(registry, kotlinRegistry(plugins, MIN_SDK, TOOLCHAIN.android.compileSdk));
    const vectorData = join(dir, "kotlin", "com", "akanjs", "runtime", "AkanNativeVectorData.kt");
    mkdirSync(dirname(vectorData), { recursive: true });
    writeFileSync(vectorData, kotlinVectorData(false));
    // Every optional part compiled, so a plugin check sees all of the shell.
    const features = join(dir, "kotlin", "com", "akanjs", "runtime", "AkanNativeFeatures.kt");
    writeFileSync(features, kotlinFeatures({ dev: true, updates: true }));
    const bindings = writePluginBindings(plugins, "android", join(dir, "spec"), appDir);
    const sources = [
      ...kotlinSources(SHELL_SRC),
      ...plugins.flatMap((p) => p.sources),
      registry,
      vectorData,
      features,
      ...bindings,
    ];
    const jar = join(dir, "classes.jar");
    const libraries = await mavenLibraries(plugins, appDir);
    const classpath = [tools.androidJar, java.kotlin.stdlib, ...libraries.flatMap((l) => l.jars)].join(":");
    const result = await exec(
      [
        java.kotlin.kotlinc,
        ...sources,
        "-d",
        jar,
        "-classpath",
        classpath,
        "-jvm-target",
        "17",
        "-no-jdk",
        "-no-stdlib",
        "-no-reflect",
      ],
      { echo: false, env: java.env },
    );
    if (result.code === 0) checkApis(jar, plugins, tools.androidJar);
    return result;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
