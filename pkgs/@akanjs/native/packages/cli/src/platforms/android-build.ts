import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { assembleApk, assembleBundleModule, buildBundleArguments, isOpenedInPlace } from "../lib/apk.ts";
import { execOrThrow } from "../lib/exec.ts";
import { sha, treeParts } from "../lib/fingerprint.ts";
import { googleServicesXml } from "../lib/googleservices.ts";
import { healthPermissions } from "../lib/health.ts";
import { writeAndroidRes } from "../lib/icons.ts";
import { libraryFiles, type PackagedFile } from "../lib/library-files.ts";
import { librarySymbols } from "../lib/library-r.ts";
import { localNetworkPermissions } from "../lib/local-network.ts";
import { CliError, dim, log } from "../lib/log.ts";
import { mergeLibraryManifests, withoutRemovals } from "../lib/manifestmerge.ts";
import { licenseNotices } from "../lib/maven.ts";
import { androidNameProblems } from "../lib/names.ts";
import {
  androidPermissions,
  androidPlugins,
  kotlinFeatures,
  kotlinRegistry,
  writePluginBindings,
} from "../lib/native-plugins.ts";
import { writePageScripts } from "../lib/page-scripts.ts";
import { writeAppPayload, writeLicenses } from "../lib/payload.ts";
import { androidFeaturesFor, androidPermissionsFor } from "../lib/permissions.ts";
import { type BuildContext, SigningError } from "../lib/prepare.ts";
import { checkRuleFiles, missingClasses } from "../lib/r8.ts";
import { builtShortcuts } from "../lib/shortcuts.ts";
import { symbolsFolder } from "../lib/symbols.ts";
import { resolveBundletool, TOOLCHAIN } from "../lib/toolchains.ts";
import { usesUpdates } from "../lib/updates.ts";
import { kotlinVectorData } from "../lib/vectors.ts";
import { writePluginResources } from "./android-res.ts";
import {
  androidAppId,
  androidManifest,
  androidTools,
  checkApis,
  compiledLibraryRes,
  compileRClasses,
  dexFilesOf,
  dexIndex,
  javaToolchain,
  kotlinSources,
  libraryDex,
  MAVEN_PROGUARD,
  mavenLibraries,
  mergedServices,
  MIN_SDK,
  MIN_WEBVIEW,
  PROGUARD,
  pushResources,
  SHELL_SRC,
  signingKey,
  stdlibDex,
  targetSdk,
} from "./android.ts";

/** R8's record of what it inlined and removed: `retrace` reads a release's stack trace with it. */
const MAPPING_FILE = "mapping.txt";

interface AndroidBuild {
  ctx: BuildContext;
  tools: ReturnType<typeof androidTools>;
  java: Awaited<ReturnType<typeof javaToolchain>>;
  plugins: ReturnType<typeof androidPlugins>;
  libraries: Awaited<ReturnType<typeof mavenLibraries>>;
  libraryJars: string[];
  gen: string;
  obj: string;
  assets: string;
  release: boolean;
}

interface LinkedResources {
  base: string;
  linkArgs: string[];
  manifestKeeps: string;
  rJar: string | null;
}

interface GeneratedSources {
  bindings: string[];
  services: PackagedFile[];
}

interface SignedApk {
  apk: string;
  key: Awaited<ReturnType<typeof signingKey>>;
  dex: Uint8Array[];
}

export async function buildAndroid(ctx: BuildContext): Promise<string> {
  const tools = androidTools();
  const java = await javaToolchain();
  const { project, outDir } = ctx;
  const release = !ctx.dev;
  const plugins = androidPlugins(project.plugins, project.config.native?.values ?? {});
  // O8: the pinned Maven closure of the plugins that ask for one (push's FCM module, iap's Billing).
  const libraries = await mavenLibraries(plugins, project.appDir);

  const gen = join(outDir, "gen");
  const obj = join(outDir, "obj");
  const assets = join(outDir, "assets");
  // Every Kotlin file under gen/kotlin is compiled: a file an earlier build wrote elsewhere must not stay.
  rmSync(join(gen, "kotlin"), { recursive: true, force: true });
  mkdirSync(join(gen, "kotlin", "com", "akanjs", "generated"), { recursive: true });
  mkdirSync(obj, { recursive: true });
  const b: AndroidBuild = {
    ctx,
    tools,
    java,
    plugins,
    libraries,
    libraryJars: libraries.flatMap((l) => l.jars),
    gen,
    obj,
    assets,
    release,
  };
  const { bindings, services } = writeGeneratedSources(b);
  writeAssets(b);
  await writePageScripts(plugins, join(assets, "akan-native"));
  const own = new Set([...new Bun.Glob("**/*").scanSync({ cwd: assets, dot: true })].map((name) => `assets/${name}`));
  const packaged = [...services, ...libraryFiles(libraries, own, release)];
  const linked = await linkResources(b);
  await compileDex(b, bindings, linked);
  const signed = await assembleAndSign(b, packaged, linked);
  if (ctx.android?.bundle) await buildBundle(b, linked.linkArgs, packaged, signed);
  if (release) cpSync(join(obj, MAPPING_FILE), join(symbolsFolder(ctx, outDir), MAPPING_FILE));
  return signed.apk;
}

function writeGeneratedSources(b: AndroidBuild): GeneratedSources {
  const { ctx, plugins, libraries, gen } = b;
  const { project } = ctx;
  const { config } = project;
  // 1. generated sources and resources (theme with the splash colors, launcher icon: CLI-8, SH-6)
  const res = join(gen, "res");
  rmSync(res, { recursive: true, force: true });
  const { icon } = writeAndroidRes(res, config);
  const fromPlugins = writePluginResources({
    res,
    kotlin: join(gen, "kotlin"),
    dev: ctx.dev,
    config,
    plugins,
    shortcuts: { entries: builtShortcuts(project), appDir: project.appDir, appId: androidAppId(ctx), icon },
  });
  // O6-2: the Firebase project's values, for the push plugin's FCM module.
  if (config.android?.googleServices) {
    const googleServices = resolve(project.appDir, config.android.googleServices);
    if (!existsSync(googleServices))
      throw new CliError(
        `android.googleServices: ${JSON.stringify(config.android.googleServices)} is not a file in the app folder`,
      );
    mkdirSync(join(res, "values"), { recursive: true });
    writeFileSync(
      join(res, "values", "google_services.xml"),
      googleServicesXml(readFileSync(googleServices, "utf8"), androidAppId(ctx), config.app.id),
    );
  } else if (plugins.some(({ plugin }) => plugin.manifest.id === "push")) {
    log.warn(
      "the push plugin needs android.googleServices (the Firebase project's google-services.json); register() fails without it",
    );
  }
  // N13: the push plugin's channel, status bar icon and color, as Firebase reads them from the manifest.
  const pushXml = plugins.some(({ plugin }) => plugin.manifest.id === "push")
    ? pushResources(res, config, project.appDir)
    : [];
  if (!pushXml.length && config.push?.android && !plugins.some(({ plugin }) => plugin.manifest.id === "push"))
    log.warn("push.android is set, but the push plugin is not in plugins");
  // O5-3: the app's resource files (android/res/<type>/<name>).
  for (const r of config.native?.resources ?? []) {
    if (!r.to.startsWith("android/res/")) continue;
    const target = join(res, r.to.slice("android/res/".length));
    mkdirSync(dirname(target), { recursive: true });
    cpSync(resolve(project.appDir, r.from), target);
  }
  // Plugins' XML first, then the app's own (native.android, O5-1): the app's comes last.
  const appNative = config.native?.android ?? {};
  const appManifest = withoutRemovals("native.android.manifest", appNative.manifest ?? []);
  const appApplication = withoutRemovals("native.android.application", appNative.application ?? []);
  const removed = new Set([...appManifest.removed, ...appApplication.removed]);
  const applicationXml = [
    ...plugins.flatMap(({ native }) => (native.applicationXml ? [native.applicationXml] : [])),
    ...pushXml,
    ...fromPlugins.application,
    ...appApplication.kept,
  ];
  const manifestXml = [
    ...plugins.flatMap(({ native }) => (native.manifestXml ? [native.manifestXml] : [])),
    ...androidFeaturesFor(config.permissions),
    ...appManifest.kept,
  ];
  const isRemoved = (permission: string) => removed.has(`uses-permission ${permission}`);
  const asked = androidPermissions(plugins, [
    ...androidPermissionsFor(config.permissions), // app-level C8 too
    ...localNetworkPermissions(config.localNetwork, targetSdk(ctx)),
    ...healthPermissions(config.health),
  ]);
  const permissions = asked.filter((permission) => !isRemoved(permission));
  // The libraries' manifests merged (O8): their permissions, features, <queries> and components.
  const libraryManifest = mergeLibraryManifests(
    libraries.flatMap((l) => (l.manifest ? { from: l.coordinate, xml: readFileSync(l.manifest, "utf8") } : [])),
    {
      applicationId: androidAppId(ctx),
      values: config.native?.values,
      permissions,
      xml: manifestXml,
      applicationXml,
      removed,
    },
  );
  const found = new Set([...libraryManifest.removed, ...asked.map((permission) => `uses-permission ${permission}`)]);
  for (const name of removed) if (!found.has(name)) log.warn(`native.android takes out ${name}, which nothing brings`);
  const allPermissions = [...new Set([...permissions, ...libraryManifest.permissions])].filter(
    (p) => p !== "android.permission.INTERNET",
  );
  writeFileSync(
    join(gen, "AndroidManifest.xml"),
    androidManifest(
      ctx,
      allPermissions,
      libraryManifest.applicationXml,
      [...manifestXml, ...libraryManifest.manifestXml],
      icon,
      [...fromPlugins.activity, ...(appNative.activity ?? [])],
      libraryManifest.applicationAttrs,
    ),
  );
  writeFileSync(
    join(gen, "kotlin", "com", "akanjs", "generated", "AkanNativeGeneratedPlugins.kt"),
    kotlinRegistry(plugins, MIN_SDK, TOOLCHAIN.android.compileSdk),
  );
  // Debug builds carry the shared vectors for the self-test ($host.vectors); release builds none.
  mkdirSync(join(gen, "kotlin", "com", "akanjs", "runtime"), { recursive: true });
  writeFileSync(join(gen, "kotlin", "com", "akanjs", "runtime", "AkanNativeVectorData.kt"), kotlinVectorData(ctx.dev));
  writeFileSync(
    join(gen, "kotlin", "com", "akanjs", "runtime", "AkanNativeFeatures.kt"),
    kotlinFeatures({
      dev: ctx.dev,
      updates: usesUpdates(config, plugins),
    }),
  );
  const bindings = writePluginBindings(plugins, "android", join(gen, "spec"), project.appDir);
  const clashes = androidNameProblems({
    plugins: plugins.map((p) => ({
      id: p.plugin.manifest.id,
      className: p.native.class,
      sources: p.sources.filter((s) => s.endsWith(".kt")),
    })),
    generated: bindings.filter((s) => s.endsWith(".kt")),
  });
  if (clashes.length) throw new CliError(`names clash in the Android app:\n  - ${clashes.join("\n  - ")}`);
  // R8 does not read the manifest: keep every component class a plugin declares there
  // (a receiver without its constructor crashes release builds: "Unable to instantiate receiver").
  const components = [...applicationXml.join("\n").matchAll(/android:name="([A-Za-z_][\w.$]*)"/g)]
    .map((m) => m[1]!)
    .filter((name) => name.includes(".") && !name.startsWith("android.")); // not intent actions or permissions
  const services = mergedServices(libraries);
  const keep = (names: string[]) => [...new Set(names)].map((name) => `-keep class ${name} { <init>(...); *; }`);
  // ServiceLoader implementations of the libraries (kotlinx-coroutines' main dispatcher) are found by name.
  const serviceKeeps = [...services.values()].flat().map((impl) => `-keep class ${impl} { <init>(); }`);
  const extra = plugins.flatMap(({ native }) => native.proguard ?? []);
  writeFileSync(
    join(gen, "proguard.pro"),
    [PROGUARD, ...keep(components), ...extra, ...(libraries.length ? [MAVEN_PROGUARD] : []), ""].join("\n"),
  );
  writeFileSync(join(gen, "libraries.pro"), [...keep(libraryManifest.components), ...serviceKeeps, ""].join("\n"));
  return {
    bindings,
    services: [...services].map(([name, impls]) => ({
      name: `META-INF/services/${name}`,
      bytes: new TextEncoder().encode(`${impls.join("\n")}\n`),
    })),
  };
}

function writeAssets(b: AndroidBuild): void {
  const { ctx, libraries, assets } = b;
  const { project, outDir } = ctx;
  const { config } = project;
  // 2. assets: the web app plus boot data (outside assets/app, so not reachable by URL)
  rmSync(assets, { recursive: true, force: true });
  writeAppPayload(ctx, "android", { root: assets, data: join(assets, "akan-native") });
  // The pinned libraries' licenses and notices, served at /akan-native-licenses.json for the app's
  // open-source licenses screen (and next to the APK for the release notes).
  if (libraries.length) ctx.licenses = writeLicenses(ctx, licenseNotices(libraries), join(assets, "app"), outDir);
  for (const r of config.native?.resources ?? []) {
    if (!r.to.startsWith("android/assets/")) continue; // never app/ or akan-native/ (project.ts checks)
    const target = join(assets, r.to.slice("android/assets/".length));
    mkdirSync(dirname(target), { recursive: true });
    cpSync(resolve(project.appDir, r.from), target, { recursive: true });
  }
  writeFileSync(
    join(assets, "akan-native", "shell.json"),
    JSON.stringify({
      backgroundColor: config.shell.backgroundColor,
      backgroundColorDark: config.shell.backgroundColorDark,
      devtools: ctx.dev || config.shell.devtools,
      splash: { autoHide: config.splash.autoHide, timeout: config.splash.timeout },
      // L0: schemes the app adds to what links and the opener may hand to the OS.
      externalSchemes: config.security?.shell?.externalSchemes ?? [],
      minWebViewVersion: config.android?.minWebViewVersion ?? MIN_WEBVIEW,
      autoplay: config.android?.autoplay === true,
      // Before the page runs (O6-1): the keyboard mode keyboard.setResizeMode() changes later.
      keyboardResize: config.keyboard?.resize ?? "resize",
      // akan-native dev --hmr: pages come from the dev gateway (lib/hmr.ts). Never in release builds.
      ...(ctx.dev && ctx.devServer ? { devServer: ctx.devServer } : {}),
      ...(ctx.dev && ctx.startPath ? { startPath: ctx.startPath } : {}),
    }),
  );
}

async function linkResources(b: AndroidBuild): Promise<LinkedResources> {
  const { ctx, tools, java, libraries, gen, obj, release } = b;
  const { config } = ctx.project;
  const res = join(gen, "res");
  // 3. aapt2 compile (skipped when res/ is unchanged) + link. With pinned libraries (O8) their res/ is
  // linked as overlays into the app's package, and R classes are written for their packages: library
  // code reads R fields, and Firebase looks its strings up by name in the app's package.
  const compiled = join(obj, "res.zip");
  const resFingerprint = sha([tools.aapt2, ...treeParts(res)]);
  const resStamp = join(obj, "res.sha256");
  if (!existsSync(compiled) || !existsSync(resStamp) || readFileSync(resStamp, "utf8") !== resFingerprint) {
    log.step("aapt2 compile: theme and icon");
    rmSync(compiled, { force: true });
    await execOrThrow([tools.aapt2, "compile", "--dir", res, "-o", compiled], { echo: false });
    writeFileSync(resStamp, resFingerprint);
  }
  const overlays: string[] = [];
  for (const lib of libraries) {
    const flat = await compiledLibraryRes(tools.aapt2, lib);
    if (flat) overlays.push("-R", flat);
  }
  const symbols = join(obj, "symbols.txt");
  const linkArgs = [
    "--manifest",
    join(gen, "AndroidManifest.xml"),
    "-I",
    tools.androidJar,
    compiled,
    ...overlays,
    ...(overlays.length ? ["--auto-add-overlay"] : []),
    "--min-sdk-version",
    String(MIN_SDK),
    "--target-sdk-version",
    String(targetSdk(ctx)),
    "--version-code",
    String(config.app.build),
    "--version-name",
    config.app.version,
    ...(release ? [] : ["--debug-mode"]),
  ];
  const base = join(obj, "base.apk");
  const rJava = join(obj, "r-java");
  rmSync(rJava, { recursive: true, force: true });
  // aapt2 --proguard: keep rules for every class the merged manifest names (components, and the
  // libraries' appComponentFactory, which nothing else references), for R8.
  const manifestKeeps = join(obj, "manifest-keep.pro");
  await execOrThrow(
    [tools.aapt2, "link", "-o", base, ...linkArgs, "--proguard", manifestKeeps, "--output-text-symbols", symbols],
    { echo: false },
  );
  const withSymbols = libraries.flatMap(({ coordinate, package: name, symbols: path }) =>
    name && path ? { coordinate, package: name, symbols: readFileSync(path, "utf8") } : [],
  );
  for (const [name, source] of librarySymbols(readFileSync(symbols, "utf8"), withSymbols)) {
    const file = join(rJava, ...name.split("."), "R.java");
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, source);
  }
  const rJar = withSymbols.length
    ? await compileRClasses(java, rJava, join(obj, "r-classes"), join(obj, "r.jar"))
    : null;
  return { base, linkArgs, manifestKeeps, rJar };
}

async function compileDex(
  b: AndroidBuild,
  bindings: string[],
  { manifestKeeps, rJar }: LinkedResources,
): Promise<void> {
  const { tools, java, plugins, libraries, libraryJars, gen, obj, release } = b;
  const stdlib = java.kotlin.stdlib;
  const [appRules, libraryRules] = [join(gen, "proguard.pro"), join(gen, "libraries.pro")];
  // 4. Kotlin → dex, skipped when no source changed (HTML/env-only rebuilds take about a second)
  const sources = [
    ...kotlinSources(SHELL_SRC),
    ...plugins.flatMap((p) => p.sources),
    ...kotlinSources(join(gen, "kotlin")),
    ...bindings,
  ];
  const fingerprint = sha([
    release ? "release" : "debug",
    java.kotlin.version,
    java.kotlin.home,
    java.jdk.home,
    tools.androidJar,
    ...libraryJars,
    // Release: R8 takes the R classes and the keep rules too, the manifest's and the plugins' own.
    ...(release && rJar ? [readFileSync(rJar)] : []),
    ...(release ? [manifestKeeps, appRules, libraryRules].map((rules) => readFileSync(rules)) : []),
    ...sources.flatMap((s) => [s, readFileSync(s)]),
  ]);
  const stamp = join(obj, "kotlin.sha256");
  const classesDex = join(obj, "dex", "classes.dex");
  if (!existsSync(stamp) || readFileSync(stamp, "utf8") !== fingerprint || !existsSync(classesDex)) {
    log.step(`kotlinc: ${sources.length} files`);
    rmSync(join(obj, "dex"), { recursive: true, force: true });
    mkdirSync(join(obj, "dex"), { recursive: true });
    const jar = join(obj, "classes.jar");
    await execOrThrow(
      [
        java.kotlin.kotlinc,
        ...sources,
        "-d",
        jar,
        "-classpath",
        [tools.androidJar, stdlib, ...libraryJars].join(":"),
        // -no-jdk: compile against android.jar's java.* instead of the JRE kotlinc runs on.
        "-jvm-target",
        "17",
        "-no-jdk",
        "-no-stdlib",
        "-no-reflect",
        ...(release ? ["-Xno-param-assertions", "-Xno-call-assertions", "-Xno-receiver-assertions"] : []),
      ],
      { echo: false, env: java.env },
    );
    checkApis(jar, plugins, tools.androidJar);
    if (release) {
      log.step("dex: R8 (shrinks kotlin-stdlib)");
      const args = [
        "--release",
        "--min-api",
        String(MIN_SDK),
        "--lib",
        tools.androidJar,
        "--pg-conf",
        appRules,
        "--pg-conf",
        libraryRules,
        "--pg-conf",
        manifestKeeps,
        // The libraries' consumer rules (jar-embedded META-INF rules R8 finds itself).
        ...libraries.flatMap((l) => (l.proguard ? ["--pg-conf", l.proguard] : [])),
        "--pg-map-output",
        join(obj, MAPPING_FILE),
        "--output",
        join(obj, "dex"),
        jar,
        stdlib,
        ...libraryJars,
        ...(rJar ? [rJar] : []),
      ];
      checkRuleFiles(args, appRules, libraries);
      await execOrThrow([java.jdk.java, "-cp", tools.d8Jar, "com.android.tools.r8.R8", ...args], {
        echo: false,
        env: java.env,
        explain: missingClasses,
      });
    } else {
      log.step("dex: d8 (app classes)");
      await execOrThrow(
        [
          tools.d8,
          "--debug",
          "--min-api",
          String(MIN_SDK),
          "--lib",
          tools.androidJar,
          ...[stdlib, ...libraryJars].flatMap((cp) => ["--classpath", cp]),
          "--output",
          join(obj, "dex"),
          jar,
        ],
        { echo: false, env: java.env },
      );
    }
    writeFileSync(stamp, fingerprint);
  } else {
    log.info(dim("kotlin: unchanged, reusing dex"));
  }
}

async function assembleAndSign(
  b: AndroidBuild,
  packaged: PackagedFile[],
  { base, rJar }: LinkedResources,
): Promise<SignedApk> {
  const { ctx, tools, java, libraries, libraryJars, obj, assets, release } = b;
  const { project, outDir } = ctx;
  const { config } = project;
  // 5. assemble + sign. R8 or d8 may write several dex files (classes.dex, classes2.dex, …).
  const dexFiles = readdirSync(join(obj, "dex"))
    .filter((f) => /^classes\d*\.dex$/.test(f))
    .sort((a, b) => dexIndex(a) - dexIndex(b));
  const dex: Uint8Array[] = dexFiles.map((f) => new Uint8Array(readFileSync(join(obj, "dex", f))));
  if (!release) {
    dex.push(await stdlibDex(tools, java));
    // Debug (O8): the libraries dexed once per closure, the R classes per build.
    if (libraries.length) dex.push(...(await libraryDex(tools, java, libraryJars)));
    if (rJar) dex.push(...(await dexFilesOf(tools, java, rJar, join(obj, "r-dex"))));
  }
  const key = await signingKey(ctx, java);
  const unsigned = join(obj, "unsigned.apk");
  writeFileSync(
    unsigned,
    assembleApk({ base: new Uint8Array(readFileSync(base)), dex, assetsDir: assets, extra: packaged }),
  );
  const apk = join(outDir, `${basename(config.app.id)}${release ? "" : "-debug"}.apk`);
  try {
    await execOrThrow(
      [
        tools.apksigner,
        "sign",
        "--ks",
        key.keystore,
        "--ks-key-alias",
        key.alias,
        "--ks-pass",
        "env:AKAN_NATIVE_KS_PASS",
        "--key-pass",
        "env:AKAN_NATIVE_KEY_PASS",
        "--v1-signing-enabled",
        "false",
        "--out",
        apk,
        unsigned,
      ],
      { echo: false, env: { ...java.env, ...key.env } },
    );
  } catch (error) {
    if (key.release)
      throw new SigningError(
        `signing with ${key.keystore} (alias ${key.alias}) failed: ${(error as Error).message.split("\n").slice(1).join(" ").trim()}`,
      );
    throw error;
  }
  log.info(
    dim(
      `size ${(statSync(apk).size / 1024).toFixed(0)} KiB${key.release ? `, signed with ${basename(key.keystore)} (${key.alias})` : ""}`,
    ),
  );
  ctx.signedAs = key.release ? "distribution" : "debug";
  return { apk, key, dex };
}

async function buildBundle(
  b: AndroidBuild,
  linkArgs: string[],
  packaged: PackagedFile[],
  { key, dex }: SignedApk,
): Promise<void> {
  const { ctx, tools, java, obj, assets, release } = b;
  const { project, outDir } = ctx;
  const { config } = project;
  // 6. App Bundle (O1-5): the same resources in proto format, the same dex and assets, then bundletool
  // and jarsigner (a bundle is signed like a jar; Play re-signs the APKs it serves).
  const proto = join(obj, "base-proto.zip");
  await execOrThrow([tools.aapt2, "link", "--proto-format", "-o", proto, ...linkArgs], { echo: false });
  const module = join(obj, "base-module.zip");
  writeFileSync(
    module,
    assembleBundleModule({ base: new Uint8Array(readFileSync(proto)), dex, assetsDir: assets, extra: packaged }),
  );
  const aab = join(outDir, `${basename(config.app.id)}${release ? "" : "-debug"}.aab`);
  const inPlace = packaged.flatMap(({ name }) => (isOpenedInPlace(name) ? name : []));
  const bundleConfig = join(obj, "BundleConfig.json");
  if (inPlace.length) writeFileSync(bundleConfig, JSON.stringify({ compression: { uncompressedGlob: inPlace } }));
  log.step("bundle: bundletool build-bundle");
  await execOrThrow(
    [
      java.jdk.java,
      "-jar",
      await resolveBundletool(),
      ...buildBundleArguments(module, aab, release ? join(obj, MAPPING_FILE) : null),
      ...(inPlace.length ? [`--config=${bundleConfig}`] : []),
    ],
    { echo: false, env: java.env },
  );
  try {
    await execOrThrow(
      [
        join(java.jdk.home, "bin", "jarsigner"),
        "-keystore",
        key.keystore,
        "-storepass:env",
        "AKAN_NATIVE_KS_PASS",
        "-keypass:env",
        "AKAN_NATIVE_KEY_PASS",
        aab,
        key.alias,
      ],
      {
        echo: false,
        env: { ...java.env, ...key.env },
      },
    );
  } catch (error) {
    if (key.release)
      throw new SigningError(
        `signing the bundle with ${key.keystore} (alias ${key.alias}) failed: ${(error as Error).message.split("\n").slice(1).join(" ").trim()}`,
      );
    throw error;
  }
  log.info(dim(`bundle ${(statSync(aab).size / 1024).toFixed(0)} KiB: ${basename(aab)}`));
  ctx.artifacts.push({ kind: "aab", path: aab });
}
