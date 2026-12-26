// Builds an Android app with a library akanjs does not know, made up here, and looks into the APK for its parts:
// resources and R class, asset, Java resource, short class name, feature, native code. No library is downloaded.
//
//   bun scripts/outside-library.ts

import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { build } from "../packages/cli/src/api.ts";
import { defineConfig } from "../packages/cli/src/config.ts";
import { fileEntry, readZip, writeZip } from "../packages/cli/src/lib/apk.ts";
import { execOrThrow } from "../packages/cli/src/lib/exec.ts";
import { lockNativeLibraries } from "../packages/cli/src/lib/lock-libraries.ts";
import { projectFromConfig } from "../packages/cli/src/lib/project.ts";
import { resolveJdk } from "../packages/cli/src/lib/toolchains.ts";
import { androidTools } from "../packages/cli/src/platforms/android.ts";
import { elf64 } from "../packages/cli/test/fixtures/elf.ts";
import { madeUpMaven, NO_FRAMEWORK, REPOSITORY } from "../packages/cli/test/fixtures/made-up-maven.ts";

const work = mkdtempSync(join(tmpdir(), "akan-native-outside-library-"));
const appDir = join(work, "app");
const tools = androidTools();
const jdk = resolveJdk();
if (!jdk) throw new Error("no JDK");

function write(root: string, files: Record<string, string>): string[] {
  return Object.entries(files).map(([name, text]) => {
    const path = join(root, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
    return path;
  });
}

const java = write(join(work, "library"), {
  "org/example/login/R.java": `package org.example.login;
public final class R { public static final class string { public static int login_title; } }`,
  "org/example/login/LoginActivity.java": `package org.example.login;
public class LoginActivity extends android.app.Activity {}`,
  "org/example/login/ByName.java": `package org.example.login;
public final class ByName {}`,
  "org/example/login/Login.java": `package org.example.login;
public final class Login {
  public static String greeting(android.content.Context context) throws java.io.IOException {
    try (java.io.InputStream words = Login.class.getResourceAsStream("words.txt")) {
      return context.getString(R.string.login_title) + words.read();
    }
  }
}`,
});
const classes = join(work, "classes");
await execOrThrow(
  [join(jdk.home, "bin", "javac"), "--release", "17", "-classpath", tools.androidJar, "-d", classes, ...java],
  { echo: false },
);
const jar = writeZip([
  ...["Login", "LoginActivity", "ByName"].map((name) => {
    const path = `org/example/login/${name}.class`;
    return fileEntry(path, new Uint8Array(readFileSync(join(classes, path))), false);
  }),
  fileEntry("org/example/login/words.txt", new TextEncoder().encode("words"), false),
]);

const aar = (align: number) => ({
  "classes.jar": jar,
  "AndroidManifest.xml": `<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="org.example.login">
  <uses-permission android:name="android.permission.NFC" /><uses-feature android:name="android.hardware.nfc" android:required="false" />
  <application><activity android:name=".LoginActivity" android:exported="false" /></application>
</manifest>`,
  "R.txt": "int string login_title 0x0\n",
  "res/values/strings.xml": `<resources><string name="login_title">Sign in</string></resources>`,
  "assets/login/model.tflite": "model".repeat(100),
  "jni/arm64-v8a/liblogin.so": elf64(align),
});
const { fetcher } = madeUpMaven({
  "org.example:login:1.0": { licenses: ["MIT"], files: aar(16384) },
  "org.example:login:0.9": { licenses: ["MIT"], files: aar(4096) },
});

write(appDir, {
  "web/index.html": "<!doctype html><title>outside</title>",
  "native/login/android/LoginPlugin.kt": `package org.example.plugin
import com.akanjs.runtime.AkanNativeCall
import com.akanjs.runtime.AkanNativePlugin
import com.akanjs.runtime.AkanNativePluginContext
import org.example.login.Login
class LoginPlugin(private val context: AkanNativePluginContext) : AkanNativePlugin {
    override fun handle(call: AkanNativeCall) = call.resolve(Login.greeting(context.activity))
}`,
});
const config = defineConfig({
  app: { id: "org.example.outside", name: "Outside", version: "1.0.0" },
  web: { dir: "web" },
  plugins: ["./native/login"],
  native: {
    android: {
      manifest: [`<uses-permission android:name="android.permission.NFC" tools:node="remove" />`],
      application: [
        `<activity android:name="org.example.login.LoginActivity" android:exported="true">
  <intent-filter>
    <action android:name="android.intent.action.VIEW" /><category android:name="android.intent.category.DEFAULT" />
    <category android:name="android.intent.category.BROWSABLE" /><data android:scheme="login1" />
  </intent-filter>
</activity>`,
      ],
    },
  },
});

async function buildWith(version: string, profile: "debug" | "release", proguard: string[] = []) {
  write(appDir, {
    "native/login/native-plugin.json": JSON.stringify({
      id: "login",
      apiVersion: 1,
      methods: ["greeting"],
      events: [],
      android: {
        sources: ["android/*.kt"],
        class: "org.example.plugin.LoginPlugin",
        maven: [`org.example:login:${version}`],
        proguard,
        mavenRepositories: [{ url: REPOSITORY, groups: ["org.example"] }],
      },
    }),
  });
  const targets = [projectFromConfig(config, appDir).plugins];
  await lockNativeLibraries({ appDir, targets, framework: NO_FRAMEWORK, fetcher });
  const outDir = join(work, profile);
  const result = await build({ appDir, config, platform: "android", profile, outDir, envFiles: false });
  return { apk: result.artifacts.find(({ kind }) => kind === "apk")?.path ?? "", outDir };
}

const problems: string[] = [];
const expected = (what: string, holds: boolean) => {
  console.info(`${holds ? "ok  " : "FAIL"} ${what}`);
  if (!holds) problems.push(what);
};

const refused = await buildWith("0.9", "release").then(() => "", String);
expected("a release with 4 KB native code stops", /16 KB memory pages.*org\.example:login:0\.9/.test(refused));

for (const profile of ["debug", "release"] as const) {
  const { apk, outDir } = await buildWith("1.0", profile);
  const entries = new Map(readZip(new Uint8Array(readFileSync(apk))).map((entry) => [entry.name, entry]));
  const { stdout } = await execOrThrow([tools.aapt2, "dump", "xmltree", "--file", "AndroidManifest.xml", apk], {
    echo: false,
  });
  expected(`${profile}: the asset, uncompressed`, entries.get("assets/login/model.tflite")?.method === 0);
  expected(`${profile}: the Java resource`, entries.has("org/example/login/words.txt"));
  expected(`${profile}: the native code`, entries.has("lib/arm64-v8a/liblogin.so"));
  const activities = stdout.split("E: activity ").filter((text) => text.includes("org.example.login.LoginActivity"));
  const [activity = ""] = activities;
  expected(`${profile}: the activity by its full name, once`, activities.length === 1);
  expected(
    `${profile}: the app's scheme on it`,
    activity.includes("login1") && /exported\([^)]*\)=true/.test(activity),
  );
  expected(`${profile}: the feature`, stdout.includes("android.hardware.nfc"));
  expected(`${profile}: no permission the app took out`, !stdout.includes("android.permission.NFC"));
  const r = readFileSync(join(outDir, "obj", "r-java", "org", "example", "login", "R.java"), "utf8");
  expected(`${profile}: an R class with its own entry only`, (r.match(/ int \w+ = 0x7f/g) ?? []).length === 1);
}

const holdsByName = async (proguard: string[]) => {
  const { outDir } = await buildWith("1.0", "release", proguard);
  return readFileSync(join(outDir, "obj", "dex", "classes.dex")).includes("Lorg/example/login/ByName;");
};
expected("release: a class nothing calls is left out", !(await holdsByName([])));
expected("release: a rule added later keeps it", await holdsByName(["-keep class org.example.login.ByName"]));
if (problems.length) process.exit(1);
