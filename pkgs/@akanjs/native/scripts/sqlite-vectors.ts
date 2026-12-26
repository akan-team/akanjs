// Runs plugins/sqlite/test/vectors/statements.json on the connected Android device or emulator, over the
// engines its version has (SqlRawEngineApi35 and SqlCursorEngine from Android 15, the cursor alone before),
// without an app: app_process starts the dexed runner in test/android as the shell user.
//
//   bun scripts/sqlite-vectors.ts                  the only device
//   bun scripts/sqlite-vectors.ts emulator-5554    this one
//
// The desktop answers the same vectors in plugins/sqlite/test/vectors.test.ts.

import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  androidTools,
  javaToolchain,
  kotlinSources,
  MIN_SDK,
  SHELL_SRC,
  stdlibDex,
} from "../packages/cli/src/platforms/android.ts";

const PLUGIN = resolve(import.meta.dir, "../plugins/sqlite");
const DEVICE_DIR = "/data/local/tmp/akan-native-sqlite-vectors";
const work = mkdtempSync(join(tmpdir(), "akan-native-sqlite-vectors-"));

const run = (cmd: string[], env?: Record<string, string>) => {
  const { exitCode } = Bun.spawnSync(cmd, {
    stdio: ["ignore", "inherit", "inherit"],
    env: { ...process.env, ...env },
  });
  if (exitCode !== 0) process.exit(exitCode);
};

const tools = androidTools();
const java = await javaToolchain();
const runtime = join(SHELL_SRC, "com/akanjs/runtime");
//? The codes sit beside AkanNativePlugin, whose file needs the whole shell to compile.
const codes = readFileSync(join(runtime, "AkanNativePlugin.kt"), "utf8").match(
  /^object AkanNativeErrorCode \{[\s\S]*?^\}/m,
)?.[0];
if (!codes) throw new Error("AkanNativePlugin.kt holds no AkanNativeErrorCode");
const codesFile = join(work, "AkanNativeErrorCode.kt");
writeFileSync(codesFile, `package com.akanjs.runtime\n\n${codes}\n`);

const jar = join(work, "vectors.jar");
run(
  [
    java.kotlin.kotlinc,
    "-nowarn",
    "-cp",
    tools.androidJar,
    ...kotlinSources(join(PLUGIN, "android")).filter((path) => !path.endsWith("SqlitePlugin.kt")),
    ...kotlinSources(join(PLUGIN, "test/android")),
    join(runtime, "AkanNativeContract.kt"),
    join(runtime, "AkanNativeKernel.kt"),
    join(runtime, "AkanNativeAcl.kt"),
    codesFile,
    "-d",
    jar,
  ],
  java.env,
);
run(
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
    work,
    jar,
  ],
  java.env,
);
const stdlib = join(work, "kotlin-stdlib.dex");
writeFileSync(stdlib, await stdlibDex(tools, java));

const adb = [tools.adb, ...(process.argv[2] ? ["-s", process.argv[2]] : [])];
run([...adb, "shell", "mkdir", "-p", DEVICE_DIR]);
run([...adb, "push", join(work, "classes.dex"), stdlib, join(PLUGIN, "test/vectors/statements.json"), DEVICE_DIR]);
run([
  ...adb,
  "shell",
  `CLASSPATH=${DEVICE_DIR}/classes.dex:${DEVICE_DIR}/kotlin-stdlib.dex app_process /system/bin com.akanjs.plugins.sqlite.SqliteVectorsKt ${DEVICE_DIR}`,
]);
