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
import { closureFor, type Library, loadMavenLock, mavenCache, prepareLibraries } from "../lib/maven.ts";
import {
  androidSdkRoot,
  type Jdk,
  javaEnv,
  type KotlinToolchain,
  resolveBuildTools,
  resolveJdk,
  resolveKotlin,
  TOOLCHAIN,
} from "../lib/toolchains.ts";

/** The license notices of an Android build with pinned Maven libraries, in the web root. */
export const LICENSES_FILE = "akan-native-licenses.json";

import { apiVersionsFor, checkApiLevels, formatApiProblems, loadApiVersions } from "../lib/apilevel.ts";
import { type ExecResult, exec, execOrThrow } from "../lib/exec.ts";
import { sha } from "../lib/fingerprint.ts";
import { type Device, type Launched, type LaunchOptions, pipeLines, printLine } from "../lib/launch.ts";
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
import { PACKAGE_ROOT } from "../lib/root.ts";
import { kotlinVectorData } from "../lib/vectors.ts";

export const SHELL_SRC = join(PACKAGE_ROOT, "native", "android", "src");
/** Android 10. Newer framework APIs live in ApiN classes behind SDK_INT checks (lib/apilevel.ts). */
export const MIN_SDK = 29;
/** Chromium major: akanjs's page code uses iterator helpers (122); under it every call its fetch client makes throws. */
export const MIN_WEBVIEW = 122;
export const TARGET_SDK = TOOLCHAIN.android.compileSdk;
const ACTIVITY = "com.akanjs.runtime.AkanNativeActivity";

interface AndroidTools {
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

/** SDK tools, pinned build-tools first (CLI-10). No JDK or Kotlin needed: see javaToolchain(). */
export function androidTools(): AndroidTools {
  const sdk = androidSdkRoot();
  if (!sdk) throw new ToolchainError("Android SDK not found (set ANDROID_HOME). Run `akan-native doctor android`.");
  const bt = resolveBuildTools(sdk);
  if (!bt)
    throw new ToolchainError(
      `Android build-tools ${TOOLCHAIN.android.buildTools} not found. Run \`akan-native doctor android\`.`,
    );
  if (bt.warning && !buildToolsWarned) {
    log.warn(bt.warning);
    buildToolsWarned = true;
  }
  const androidJar = join(sdk, "platforms", `android-${TARGET_SDK}`, "android.jar");
  if (!existsSync(androidJar))
    throw new ToolchainError(`${androidJar} missing: sdkmanager "platforms;android-${TARGET_SDK}"`);
  return {
    sdk,
    androidJar,
    aapt2: join(bt.dir, "aapt2"),
    d8: join(bt.dir, "d8"),
    d8Jar: join(bt.dir, "lib", "d8.jar"),
    apksigner: join(bt.dir, "apksigner"),
    adb: join(sdk, "platform-tools", "adb"),
    emulator: join(sdk, "emulator", "emulator"),
  };
}

interface JavaToolchain {
  jdk: Jdk;
  kotlin: KotlinToolchain;
  /** JAVA_HOME + PATH for kotlinc, d8, R8, apksigner and keytool: one JDK for every Java tool. */
  env: Record<string, string>;
}

/** The JDK and the pinned kotlinc (installed on first use, CLI-10). */
export async function javaToolchain(): Promise<JavaToolchain> {
  const jdk = resolveJdk();
  if (!jdk) {
    throw new ToolchainError(
      `no JDK ${TOOLCHAIN.jdk.minMajor}+ found (JAVA_HOME, Android Studio, java_home, PATH). ` +
        "Install Android Studio, or run `akan-native toolchain install jdk`, or set JAVA_HOME.",
    );
  }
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

    <uses-sdk android:minSdkVersion="${MIN_SDK}" android:targetSdkVersion="${TARGET_SDK}" />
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

/** The closure the plugins' android.maven roots name, downloaded and unpacked; none without roots. */
export async function mavenLibraries(plugins: NativePlugin<AndroidManifest>[]): Promise<Library[]> {
  const roots = plugins.flatMap(({ native }) => native.maven ?? []);
  if (!roots.length) return [];
  const closure = closureFor(loadMavenLock(), roots)!;
  const libraries = await prepareLibraries(closure.artifacts);
  log.info(dim(`maven: ${closure.name} closure, ${libraries.length} pinned libraries`));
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
      "release build signed with ~/.akan/native/debug.keystore: fine for testing, not for Google Play (pass signing to release(), or set AKAN_NATIVE_ANDROID_KEYSTORE, AKAN_NATIVE_ANDROID_KEY_ALIAS and AKAN_NATIVE_ANDROID_KEYSTORE_PASSWORD for akan-native)",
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
  return out;
}

/** A connected serial as a Device: an emulator's AVD name or the model, and the Android version. */
async function describeSerial(adb: string, serial: string, state: Device["state"]): Promise<Device> {
  const emulator = serial.startsWith("emulator-");
  const online = state === "booted" || state === "connected";
  const run = async (args: string[]) =>
    online ? ((await exec([adb, "-s", serial, ...args], { echo: false })).stdout.split(/\r?\n/)[0]?.trim() ?? "") : "";
  const [avd, release, sdk, model] = await Promise.all([
    emulator ? run(["emu", "avd", "name"]) : "",
    run(["shell", "getprop", "ro.build.version.release"]),
    run(["shell", "getprop", "ro.build.version.sdk"]),
    run(["shell", "getprop", "ro.product.model"]),
  ]);
  return {
    platform: "android",
    id: serial,
    name: avd || model || serial,
    kind: emulator ? "emulator" : "device",
    os: sdk ? `Android ${release} (API ${sdk})` : "",
    state,
  };
}

/** "API 37" from an AVD's ini (target=android-37.0), or "". */
function avdApi(name: string): string {
  const ini = join(process.env.ANDROID_AVD_HOME ?? join(homedir(), ".android", "avd"), `${name}.ini`);
  const target = existsSync(ini) ? /^target=android-(\d+)/m.exec(readFileSync(ini, "utf8"))?.[1] : undefined;
  return target ? `API ${target}` : "";
}

/** Connected devices and emulators, then AVDs that are not running (docs/api.md devices). */
export async function androidDevices(): Promise<Device[]> {
  const tools = androidTools();
  const rows = (await exec([tools.adb, "devices"], { echo: false })).stdout
    .split("\n")
    .slice(1)
    .map((l) => l.trim().split(/\s+/))
    .filter((c) => c[0]);
  const running = await Promise.all(
    rows.map(([serial = "", state]) =>
      describeSerial(
        tools.adb,
        serial,
        state === "device"
          ? serial.startsWith("emulator-")
            ? "booted"
            : "connected"
          : state === "unauthorized"
            ? "unauthorized"
            : "offline",
      ),
    ),
  );
  const runningAvds = new Set(running.filter((d) => d.kind === "emulator").map((d) => d.name));
  const avds = (await exec([tools.emulator, "-list-avds"], { echo: false })).stdout
    .split("\n")
    .map((s) => s.trim())
    .filter((s) => s && !s.startsWith("INFO"));
  const stopped = avds
    .filter((name) => !runningAvds.has(name))
    .map(
      (name): Device => ({
        platform: "android",
        id: name,
        name,
        kind: "emulator",
        os: avdApi(name),
        state: "shutdown",
      }),
    );
  return [...running, ...stopped];
}

async function onlineDevices(adb: string): Promise<string[]> {
  const out = (await exec([adb, "devices"], { echo: false })).stdout;
  return out
    .split("\n")
    .slice(1)
    .map((l) => l.trim().split(/\s+/))
    .filter((c) => c[1] === "device")
    .map((c) => c[0]!);
}

/**
 * `akan-native test` starts emulators with -no-window, and run/dev reuse whatever is connected, so the app
 * can end up on an emulator nobody can see. Found by the AVD name (`adb emu avd name`) in the
 * emulator's command line; the window-less build is also a separate `qemu-system-*-headless` binary.
 */
export async function warnIfWindowless(adb: string, serial: string): Promise<void> {
  if (!serial.startsWith("emulator-")) return;
  const avd = (await exec([adb, "-s", serial, "emu", "avd", "name"], { echo: false })).stdout.split(/\r?\n/)[0]?.trim();
  if (!avd) return;
  const ps = (await exec(["ps", "-axo", "command"], { echo: false })).stdout.split("\n");
  const line = ps.find(
    (l) => /qemu-system-\S+/.test(l) && l.split(/\s+/).some((arg, i, all) => arg === avd && all[i - 1] === "-avd"),
  );
  if (!line || !(line.includes(" -no-window") || /qemu-system-\S+-headless /.test(line))) return;
  log.warn(
    `${serial} (${avd}) is running without a window (started by \`akan-native test\` or --headless), so the app will not be visible.`,
  );
  log.info(dim(`To see it: ${adb} -s ${serial} emu kill, then run this again.`));
}

/**
 * The device to use (O4-4): `wanted` is a connected device's serial (`adb devices`: a phone over USB
 * or Wi-Fi, a running emulator) or an AVD name; without it the first connected device, else the
 * first AVD is started.
 */
async function ensureDevice(tools: AndroidTools, wanted: string | undefined, headless: boolean): Promise<string> {
  let devices = await onlineDevices(tools.adb);
  if (wanted && devices.includes(wanted)) devices = [wanted];
  else if (wanted) {
    // An AVD by name: its emulator may already run under another serial.
    const running = [];
    for (const serial of devices.filter((s) => s.startsWith("emulator-"))) {
      const name = (await exec([tools.adb, "-s", serial, "emu", "avd", "name"], { echo: false })).stdout
        .split(/\r?\n/)[0]
        ?.trim();
      if (name === wanted) running.push(serial);
    }
    devices = running;
  }
  if (devices.length === 0) {
    const avds = (await exec([tools.emulator, "-list-avds"], { echo: false })).stdout
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);
    if (wanted && !avds.includes(wanted))
      throw new CliError(
        `no connected Android device with serial ${wanted} and no AVD of that name (adb devices; emulator -list-avds: ${avds.join(", ") || "none"})`,
      );
    const avd = wanted ?? avds[0];
    if (!avd) throw new CliError("no Android device or AVD found. Create one in Android Studio (Device Manager).");
    log.step(`starting emulator ${avd}`);
    const emulatorArgs = [
      "-avd",
      avd,
      "-no-snapshot-save",
      "-no-boot-anim",
      ...(headless ? ["-no-window", "-no-audio"] : []),
    ];
    const before = new Set(
      await exec([tools.adb, "devices"], { echo: false }).then((r) =>
        [...r.stdout.matchAll(/^(emulator-\d+)\s/gm)].map((m) => m[1]!),
      ),
    );
    Bun.spawn([tools.emulator, ...emulatorArgs], { stdio: ["ignore", "ignore", "ignore"] }).unref();
    // Other devices may be online already (adb wait-for-device returns at once): wait for the new
    // emulator's serial, the one whose AVD name is ours.
    const deadline = Date.now() + 180_000;
    for (;;) {
      const serials = [...(await exec([tools.adb, "devices"], { echo: false })).stdout.matchAll(/^(emulator-\d+)\s/gm)]
        .map((m) => m[1]!)
        .filter((s) => !before.has(s));
      let found: string | undefined;
      for (const serial of serials) {
        const name = (await exec([tools.adb, "-s", serial, "emu", "avd", "name"], { echo: false })).stdout
          .split(/\r?\n/)[0]
          ?.trim();
        if (name === avd) found = serial;
      }
      if (found) {
        await execOrThrow([tools.adb, "-s", found, "wait-for-device"], { echo: false });
        devices = [found];
        break;
      }
      if (Date.now() > deadline) throw new CliError(`the emulator ${avd} did not come up in adb devices`);
      await Bun.sleep(1000);
    }
  }
  const serial = devices[0]!;
  if (!headless) await warnIfWindowless(tools.adb, serial);
  const deadline = Date.now() + 180_000;
  while (
    (await exec([tools.adb, "-s", serial, "shell", "getprop", "sys.boot_completed"], { echo: false })).stdout.trim() !==
    "1"
  ) {
    if (Date.now() > deadline) throw new CliError(`${serial} did not finish booting`);
    await Bun.sleep(1000);
  }
  return serial;
}

function shellQuote(text: string): string {
  return `'${text.replace(/'/g, `'\\''`)}'`;
}

export async function launchAndroid(
  ctx: BuildContext,
  apk: string,
  opts: LaunchOptions & { avd?: string; device?: string; reverse?: number[] },
): Promise<Launched> {
  const tools = androidTools();
  const serial = await ensureDevice(tools, opts.device ?? opts.avd, opts.headless);
  const adb = [tools.adb, "-s", serial];
  const appId = androidAppId(ctx);
  // akan-native dev --hmr: the device's 127.0.0.1:<port> reaches the Mac's (the dev gateway, lib/hmr.ts).
  // 10.0.2.2 would not do: the page on https://app.localhost may open ws://localhost, not ws://10.0.2.2.
  const reverse = opts.reverse ?? [];
  for (const port of reverse) await execOrThrow([...adb, "reverse", `tcp:${port}`, `tcp:${port}`], { echo: false });
  log.step(`install on ${serial}`);
  await execOrThrow([...adb, "install", "-r", apk], { echo: false });
  await exec([...adb, "logcat", "-c"], { echo: false });

  // AKAN_NATIVE_PUBLIC_X → PUBLIC_X in the akanNativeEnv extra, read by dev builds.
  const overrides: Record<string, string> = {};
  for (const [key, value] of Object.entries(opts.env)) overrides[key.replace(/^AKAN_NATIVE_/, "")] = value;
  const extra = Object.keys(overrides).length ? ` --es akanNativeEnv ${shellQuote(JSON.stringify(overrides))}` : "";
  // -S: stop a running instance first so every launch starts clean.
  await execOrThrow([...adb, "shell", `am start -S -W -n ${appId}/${ACTIVITY}${extra}`], { echo: false });
  let pid = "";
  for (let i = 0; i < 20 && !pid; i++) {
    pid = (await exec([...adb, "shell", "pidof", appId], { echo: false })).stdout.trim();
    if (!pid) await Bun.sleep(250);
  }
  // WV-3: native (AkanNative) and page console (AkanNativeConsole) logs of our process in one stream.
  const logcat = Bun.spawn(
    [
      ...adb,
      "logcat",
      "-v",
      "brief",
      ...(pid ? [`--pid=${pid}`] : []),
      "AkanNative:V",
      "AkanNativeConsole:V",
      "AndroidRuntime:E",
      "*:S",
    ],
    { stdin: "ignore", stdout: "pipe", stderr: "pipe" },
  );
  const onLine = opts.onLine ?? printLine;
  const logs = Promise.all([pipeLines(logcat.stdout, onLine), pipeLines(logcat.stderr, onLine)]);
  return {
    exited: logcat.exited.then(async (code) => {
      await logs;
      for (const port of reverse) await exec([...adb, "reverse", "--remove", `tcp:${port}`], { echo: false });
      return code;
    }),
    stop: () => logcat.kill("SIGTERM"),
    device: await describeSerial(tools.adb, serial, serial.startsWith("emulator-") ? "booted" : "connected"),
  };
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
    const libraries = await mavenLibraries(plugins);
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
