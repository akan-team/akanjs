// Runs the shared vectors (packages/core/vectors: scope, routes, ranges, ids, bridge,
// navigation, updates, ends) against the TypeScript reference (packages/core/test/kernel.test.ts) and the
// Swift and Kotlin kernels (AkanNativeKernel, AkanNativeAcl; runners AkanNativeVectors.*); cargo test
// runs them against the desktop:
//
//   bun scripts/native-vectors.ts            all three
//   bun scripts/native-vectors.ts swift      or one of them: ts, swift, kotlin
//
// Swift builds for the Mac with swiftc (Xcode's command line tools). Kotlin runs on the JVM with the
// JDK and the pinned kotlinc akan-native builds Android apps with; its vectors are Kotlin literals (no JSON
// reader there). The same runners run on the device in debug builds ($host.vectors in the self-test),
// where Android's ICU-backed libraries and iOS's Foundation may behave differently.

import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { shareActivationRule, shareExtensionSources } from "../packages/cli/src/lib/share-extension.ts";
import { androidSdkRoot, javaEnv, resolveJdk, resolveKotlin, TOOLCHAIN } from "../packages/cli/src/lib/toolchains.ts";
import { kotlinVectorData, swiftVectorData } from "../packages/cli/src/lib/vectors.ts";
import { kotlinBluetooth, swiftBluetooth } from "./bluetooth-vectors.ts";
import { kotlinHealth, swiftHealth } from "./health-vectors.ts";
import { kotlinNfc, swiftNfc } from "./nfc-vectors.ts";
import { kotlinSecrets } from "./secret-vectors.ts";

const REPO = resolve(import.meta.dir, "..");
const work = join(tmpdir(), `akan-native-native-vectors-${process.pid}`);
mkdirSync(work, { recursive: true });

function run(cmd: string[], env?: Record<string, string>, cwd?: string): boolean {
  const r = Bun.spawnSync(cmd, { cwd, stdio: ["ignore", "inherit", "inherit"], env: { ...process.env, ...env } });
  return r.exitCode === 0;
}

const typescript = () =>
  run([process.execPath, "test", "--isolate", "packages/core/test/kernel.test.ts"], undefined, REPO);

/** The kernel sources the runners test: contract tables, the kernel, the scope matchers, the runner. */
const SWIFT = [
  "AkanNativeContract.swift",
  "AkanNativeKernel.swift",
  "AkanNativeAcl.swift",
  "AkanNativeEndRules.swift",
  "AkanNativeVectors.swift",
].map((f) => join(REPO, "native/ios/Sources", f));
const KOTLIN = [
  "AkanNativeContract.kt",
  "AkanNativeKernel.kt",
  "AkanNativeAcl.kt",
  "AkanNativeEd25519.kt",
  "AkanNativeEndRules.kt",
  "AkanNativeVectors.kt",
].map((f) => join(REPO, "native/android/src/com/akanjs/runtime", f));

/** The incoming plugin's reading of a shared text (SharedText.kt) over plugins/incoming/test/vectors/shared-text.json. */
async function kotlinSharedText(): Promise<boolean> {
  const jdk = resolveJdk();
  if (!jdk) return false;
  const env = javaEnv(jdk);
  const { kotlinc, stdlib } = await resolveKotlin({ javaEnv: env });
  const { texts, types, opened } = (await Bun.file(
    join(REPO, "plugins/incoming/test/vectors/shared-text.json"),
  ).json()) as {
    texts: { in: string; text: string | null; url: string | null }[];
    types: { accepts: string[]; mime: string; taken: boolean }[];
    opened: { name: string; reported: string; type: string | null }[];
  };
  const k = (v: string | null) => (v === null ? "null" : JSON.stringify(v).replace(/\$/g, "\\$"));
  const main = join(work, "incoming", "SharedTextMain.kt");
  mkdirSync(join(work, "incoming"), { recursive: true });
  writeFileSync(
    main,
    `import com.akanjs.plugins.incoming.SharedText
import kotlin.system.exitProcess

fun main() {
    val texts = listOf<Pair<String, Pair<String?, String?>>>(
${texts.map((c) => `        ${k(c.in)} to (${k(c.text)} to ${k(c.url)}),`).join("\n")}
    )
    val types = listOf<Triple<List<String>, String, Boolean>>(
${types.map((c) => `        Triple(listOf(${c.accepts.map(k).join(", ")}), ${k(c.mime)}, ${c.taken}),`).join("\n")}
    )
    val kinds = listOf("application/vnd.example.board" to listOf("board"), "image/*" to listOf("png", "jpg"))
    val opened = listOf<Triple<String, String, String?>>(
${opened.map((c) => `        Triple(${k(c.name)}, ${k(c.reported)}, ${k(c.type)}),`).join("\n")}
    )
    val wrong = texts.filter { (shared, parts) -> SharedText.split(shared) != parts }.map { "$it, not \${SharedText.split(it.first)}" } +
        types.filter { (accepts, mime, taken) -> SharedText.takesType(accepts, mime) != taken }.map { it.toString() } +
        opened.filter { (name, reported, type) -> SharedText.openedType(kinds, name, reported) != type }.map { it.toString() }
    wrong.forEach { println("FAIL shared text $it") }
    println("kotlin shared text: \${texts.size + types.size + opened.size - wrong.size}/\${texts.size + types.size + opened.size}")
    exitProcess(if (wrong.isEmpty()) 0 else 1)
}
`,
  );
  const jar = join(work, "incoming", "incoming.jar");
  return (
    run([kotlinc, "-nowarn", join(REPO, "plugins/incoming/android/SharedText.kt"), main, "-d", jar], env) &&
    run([join(jdk.home, "bin", "java"), "-cp", `${jar}:${stdlib}`, "SharedTextMainKt"], env)
  );
}

function swift(): boolean {
  writeFileSync(join(work, "AkanNativeVectorData.swift"), swiftVectorData(true));
  const main = join(work, "main.swift");
  writeFileSync(
    main,
    `import Foundation
let result = AkanNativeVectors.run()
for failure in result.failures { print("FAIL \\(failure)") }
print("swift: \\(result.passed)/\\(AkanNativeVectors.expected)")
exit(result.failures.isEmpty && result.passed == AkanNativeVectors.expected ? 0 : 1)
`,
  );
  const exe = join(work, "swift-vectors");
  return (
    run([
      "xcrun",
      "swiftc",
      "-swift-version",
      "6",
      "-D",
      "AKAN_NATIVE_DEV",
      ...SWIFT,
      join(work, "AkanNativeVectorData.swift"),
      main,
      "-o",
      exe,
    ]) && run([exe])
  );
}

async function kotlin(): Promise<boolean> {
  const jdk = resolveJdk();
  const sdk = androidSdkRoot();
  if (!jdk || !sdk) {
    console.error("kotlin: needs a JDK and the Android SDK (akan-native doctor)");
    return false;
  }
  const env = javaEnv(jdk);
  const { kotlinc, stdlib } = await resolveKotlin({ javaEnv: env });
  writeFileSync(join(work, "AkanNativeVectorData.kt"), kotlinVectorData(true));
  const main = join(work, "Main.kt");
  writeFileSync(
    main,
    `import com.akanjs.runtime.AkanNativeVectors
import kotlin.system.exitProcess

fun main() {
    val result = AkanNativeVectors.run()
    for (failure in result.failures) println("FAIL $failure")
    println("kotlin: \${result.passed}/\${AkanNativeVectors.expected}")
    exitProcess(if (result.failures.isEmpty() && result.passed == AkanNativeVectors.expected) 0 else 1)
}
`,
  );
  const jar = join(work, "vectors.jar");
  // android.jar only for compiling AkanNativeAcl.load (org.json); nothing that runs here calls it.
  const androidJar = join(sdk, "platforms", `android-${TOOLCHAIN.android.compileSdk}`, "android.jar");
  return (
    run(
      [kotlinc, "-nowarn", "-cp", androidJar, ...KOTLIN, join(work, "AkanNativeVectorData.kt"), main, "-d", jar],
      env,
    ) && run([join(jdk.home, "bin", "java"), "-cp", `${jar}:${stdlib}`, "MainKt"], env)
  );
}

/**
 * The http plugin's URL canonicalizer (plugins/http/{ios/HttpUrl.swift, android/HttpUrl.kt}) against
 * plugins/http/test/vectors/canonical.json. Plugin code, so not in the shells' device runners.
 */
const httpCases = (
  (await Bun.file(join(REPO, "plugins/http/test/vectors/canonical.json")).json()) as {
    cases: [string, string | null][];
  }
).cases;

function swiftHttp(): boolean {
  const main = join(work, "http", "main.swift");
  mkdirSync(join(work, "http"), { recursive: true });
  const lit = (v: string | null) => (v === null ? "nil" : JSON.stringify(v).replace(/\\u([0-9a-f]{4})/g, "\\u{$1}"));
  writeFileSync(
    main,
    `import Foundation
let cases: [(String, String?)] = [
${httpCases.map(([i, o]) => `    (${lit(i)}, ${lit(o)}),`).join("\n")}
]
var failed = 0
for (input, expected) in cases where HttpUrl.canonical(input) != expected {
    print("FAIL http \\(input): \\(HttpUrl.canonical(input) ?? "nil")"); failed += 1
}
print("swift http: \\(cases.count - failed)/\\(cases.count)")
exit(failed == 0 ? 0 : 1)
`,
  );
  const exe = join(work, "http", "swift-http");
  return (
    run(["xcrun", "swiftc", "-swift-version", "6", join(REPO, "plugins/http/ios/HttpUrl.swift"), main, "-o", exe]) &&
    run([exe])
  );
}

/** The same shared texts in Swift, and all of the share extension but its screen, of which the Mac's is compiled. */
function swiftIncoming(): boolean {
  const exe = join(work, "swift-incoming");
  const sources = shareExtensionSources().filter((file) => !file.endsWith("AkanShareController.swift"));
  const test = join(REPO, "plugins/incoming/test");
  const rules = (os: "ios" | "macos") => [
    shareActivationRule({ text: true, links: true, files: ["image/*", "application/pdf"] }, os),
    shareActivationRule({ links: true }, os),
    shareActivationRule({ files: ["image/*"] }, os),
  ];
  const swiftc = ["xcrun", "swiftc", "-swift-version", "6"];
  return (
    run([...swiftc, "-typecheck", "-application-extension", "-parse-as-library", ...shareExtensionSources("macos")]) &&
    run([...swiftc, ...sources, join(test, "ios/main.swift"), "-o", exe]) &&
    run([exe, join(test, "vectors/shared-text.json"), ...rules("ios"), ...rules("macos")])
  );
}

/** The documents plugin's store and saves over real files. */
function swiftDocuments(): boolean {
  const exe = join(work, "swift-documents");
  const plugin = join(REPO, "plugins/documents");
  const sources = [
    join(REPO, "native/ios/Sources/AkanNativeKeptFiles.swift"),
    join(plugin, "ios/DocumentFile.swift"),
    join(plugin, "ios/KeptDocuments.swift"),
    join(plugin, "test/ios/main.swift"),
  ];
  return run(["xcrun", "swiftc", "-swift-version", "6", ...sources, "-o", exe]) && run([exe]);
}

async function kotlinHttp(): Promise<boolean> {
  const jdk = resolveJdk();
  if (!jdk) return false;
  const env = javaEnv(jdk);
  const { kotlinc, stdlib } = await resolveKotlin({ javaEnv: env });
  const main = join(work, "http", "HttpMain.kt");
  mkdirSync(join(work, "http"), { recursive: true });
  const k = (v: string | null) => (v === null ? "null" : JSON.stringify(v).replace(/\$/g, "\\$"));
  writeFileSync(
    main,
    `import com.akanjs.plugins.http.HttpUrl
import kotlin.system.exitProcess

fun main() {
    val cases = listOf<Pair<String, String?>>(
${httpCases.map(([i, o]) => `        ${k(i)} to ${k(o)},`).join("\n")}
    )
    var failed = 0
    for ((input, expected) in cases) if (HttpUrl.canonical(input) != expected) { println("FAIL http $input: \${HttpUrl.canonical(input)}"); failed++ }
    println("kotlin http: \${cases.size - failed}/\${cases.size}")
    exitProcess(if (failed == 0) 0 else 1)
}
`,
  );
  const jar = join(work, "http", "http.jar");
  return (
    run([kotlinc, "-nowarn", join(REPO, "plugins/http/android/HttpUrl.kt"), main, "-d", jar], env) &&
    run([join(jdk.home, "bin", "java"), "-cp", `${jar}:${stdlib}`, "HttpMainKt"], env)
  );
}

/** The local-notifications plugin's repeats (ReminderSeries.kt) over plugins/local-notifications/test/vectors/series.json. */
async function kotlinSeries(): Promise<boolean> {
  const jdk = resolveJdk();
  if (!jdk) return false;
  const env = javaEnv(jdk);
  const { kotlinc, stdlib } = await resolveKotlin({ javaEnv: env });
  const { cases } = (await Bun.file(join(REPO, "plugins/local-notifications/test/vectors/series.json")).json()) as {
    cases: { name: string; every: string; zone: string; at: string; steps: string[][] }[];
  };
  const main = join(work, "series", "SeriesMain.kt");
  mkdirSync(join(work, "series"), { recursive: true });
  const k = (v: string) => JSON.stringify(v).replace(/\$/g, "\\$");
  writeFileSync(
    main,
    `package com.akanjs.plugins.localnotifications

import java.time.Instant
import java.util.TimeZone
import kotlin.system.exitProcess

private class Case(val name: String, val every: String, val zone: String, val at: String, val steps: List<List<String>>)

fun main() {
    val cases = listOf(
${cases
  .map(
    (c) =>
      `        Case(${k(c.name)}, ${k(c.every)}, ${k(c.zone)}, ${k(c.at)}, listOf(${c.steps.map((s) => `listOf(${s.map(k).join(", ")})`).join(", ")})),`,
  )
  .join("\n")}
    )
    var failed = 0
    for (case in cases) {
        TimeZone.setDefault(TimeZone.getTimeZone(case.zone))
        var at = Instant.parse(case.at).toEpochMilli()
        val clock = ReminderSeries.clockFor(at, case.every)
        for (step in case.steps) {
            if (step[0] == "zone") { TimeZone.setDefault(TimeZone.getTimeZone(step[1])); continue }
            val now = Instant.parse(step[1]).toEpochMilli()
            val series = ReminderSeries(at, case.every, clock)
            at = if (step[0] == "delivered") series.afterDelivery(now) else series.stillDue(now)
            if (at != Instant.parse(step[2]).toEpochMilli()) { println("FAIL series \${case.name}: \${step[0]} \${step[1]} gives \${Instant.ofEpochMilli(at)}, not \${step[2]}"); failed++; break }
        }
    }
    println("kotlin reminder series: \${cases.size - failed}/\${cases.size}")
    exitProcess(if (failed == 0) 0 else 1)
}
`,
  );
  const jar = join(work, "series", "series.jar");
  return (
    run(
      [kotlinc, "-nowarn", join(REPO, "plugins/local-notifications/android/ReminderSeries.kt"), main, "-d", jar],
      env,
    ) &&
    run(
      [join(jdk.home, "bin", "java"), "-cp", `${jar}:${stdlib}`, "com.akanjs.plugins.localnotifications.SeriesMainKt"],
      env,
    )
  );
}

/** What a system dialog answered after the app was ended (AkanNativeRestored.kt): handed out once, to its own mark. */
async function kotlinRestored(): Promise<boolean> {
  const jdk = resolveJdk();
  const sdk = androidSdkRoot();
  if (!jdk || !sdk) return false;
  const env = javaEnv(jdk);
  const { kotlinc, stdlib } = await resolveKotlin({ javaEnv: env });
  const main = join(work, "restored", "RestoredMain.kt");
  mkdirSync(join(work, "restored"), { recursive: true });
  writeFileSync(
    main,
    `package com.akanjs.runtime

import kotlin.system.exitProcess

fun main() {
    var now = 0L
    var answers = ArrayList<String?>()
    val restored = AkanNativeRestored<String> { now }
    val steps = listOf<Triple<String, () -> Unit, List<String?>>>(
        Triple("nothing was kept", { restored.take("anna", answers::add) }, listOf(null)),
        Triple("another mark", { restored.expect("anna"); restored.arrived("photo"); restored.take("ben", answers::add) }, listOf(null)),
        Triple("its mark, once", { restored.take("anna", answers::add); restored.take("anna", answers::add) }, listOf("photo", null)),
        Triple("asked before it was read", { restored.expect("anna"); restored.take("anna", answers::add); restored.arrived("late") }, listOf("late")),
        Triple("and not again", { restored.take("anna", answers::add) }, listOf(null)),
        Triple("asked twice before it was read", { restored.expect("anna"); restored.take("anna", answers::add); restored.take("anna", answers::add); restored.arrived("late") }, listOf(null, "late")),
        Triple("it could not be read", { restored.expect("anna"); restored.arrived(null); restored.take("anna", answers::add) }, listOf(null)),
        Triple("a newer result", { restored.expect("anna"); restored.arrived("old"); restored.expect("anna"); restored.arrived("new"); restored.take("anna", answers::add) }, listOf("new")),
        Triple("after an hour", { restored.expect("anna"); restored.arrived("photo"); now += 3_600_001; restored.take("anna", answers::add) }, listOf(null)),
    )
    var failed = 0
    for ((name, step, wanted) in steps) {
        answers = ArrayList()
        step()
        if (answers != wanted) { println("FAIL restored: $name: $answers, not $wanted"); failed++ }
    }
    println("kotlin restored results: \${steps.size - failed}/\${steps.size}")
    exitProcess(if (failed == 0) 0 else 1)
}
`,
  );
  const jar = join(work, "restored", "restored.jar");
  const androidJar = join(sdk, "platforms", `android-${TOOLCHAIN.android.compileSdk}`, "android.jar");
  const source = join(REPO, "native/android/src/com/akanjs/runtime/AkanNativeRestored.kt");
  return (
    run([kotlinc, "-nowarn", "-cp", androidJar, source, main, "-d", jar], env) &&
    run([join(jdk.home, "bin", "java"), "-cp", `${jar}:${stdlib}`, "com.akanjs.runtime.RestoredMainKt"], env)
  );
}

/** Whether a tap's intent counts as a pressed button of a push (PushPress.kt). */
async function kotlinPress(): Promise<boolean> {
  const jdk = resolveJdk();
  if (!jdk) return false;
  const env = javaEnv(jdk);
  const { kotlinc, stdlib } = await resolveKotlin({ javaEnv: env });
  const main = join(work, "press", "PressMain.kt");
  mkdirSync(join(work, "press"), { recursive: true });
  writeFileSync(
    main,
    `package com.akanjs.plugins.push

import kotlin.system.exitProcess

fun main() {
    fun told(shown: String?, button: String?, text: String? = null) =
        PushPress.of("ours", shown, button, text, "chat-1")?.let { listOf(it.button, it.text, it.slot) }
    val cases = listOf<Triple<String, List<String?>?, List<String?>?>>(
        Triple("a button of ours", told("ours", "mute"), listOf("mute", null, "chat-1")),
        Triple("and what was typed", told("ours", "reply", "On my way"), listOf("reply", "On my way", "chat-1")),
        Triple("a tap on the notification", told(null, null), null),
        Triple("a button without a mark", told(null, "reply", "On my way"), null),
        Triple("with an empty one", told("", "reply", "On my way"), null),
        Triple("with another one", told("theirs", "reply", "On my way"), null),
        Triple("a text and no button", told("ours", null, "On my way"), null),
    )
    val wrong = cases.filter { (_, got, wanted) -> got != wanted }
    for ((name, got, wanted) in wrong) println("FAIL press: $name: $got, not $wanted")
    println("kotlin pressed buttons: \${cases.size - wrong.size}/\${cases.size}")
    exitProcess(if (wrong.isEmpty()) 0 else 1)
}
`,
  );
  const jar = join(work, "press", "press.jar");
  return (
    run([kotlinc, "-nowarn", join(REPO, "plugins/push/android/PushPress.kt"), main, "-d", jar], env) &&
    run([join(jdk.home, "bin", "java"), "-cp", `${jar}:${stdlib}`, "com.akanjs.plugins.push.PressMainKt"], env)
  );
}

/** Answers to a push on their way to the server, several in one job service (PushAnswerTries.kt). */
async function kotlinAnswers(): Promise<boolean> {
  const jdk = resolveJdk();
  if (!jdk) return false;
  const env = javaEnv(jdk);
  const { kotlinc, stdlib } = await resolveKotlin({ javaEnv: env });
  const main = join(work, "answers", "AnswersMain.kt");
  mkdirSync(join(work, "answers"), { recursive: true });
  writeFileSync(
    main,
    `package com.akanjs.plugins.push

import kotlin.system.exitProcess

fun main() {
    val running = PushAnswerTries.Running()
    val waits = longArrayOf(0, 0, 0)
    fun tells(vararg statuses: Int): Pair<Boolean, Int> {
        var posts = 0
        return PushAnswerTries(waits) { statuses[posts++] }.isTaken() to posts
    }
    fun begin(job: Int, post: () -> Int = { 200 }) = running.begin(job, PushAnswerTries(waits, post))
    val cases = listOf<Triple<String, Any, Any>>(
        Triple("taken at once", tells(200), true to 1),
        Triple("not reached, then still at it", tells(0, 425, 204), true to 3),
        Triple("refused", tells(409), false to 1),
        Triple("never reached", tells(0, 503, 404), false to 3),
        Triple("one that is stopped leaves the others", run {
            val (first, second) = listOf(begin(1), begin(2))
            running.stop(1)
            listOf(first.isTaken(), running.end(1, first), second.isTaken(), running.end(2, second))
        }, listOf(false, false, true, true)),
        Triple("one that is begun again", run {
            begin(1)
            running.stop(1)
            begin(1).let { listOf(it.isTaken(), running.end(1, it)) }
        }, listOf(true, true)),
        Triple("one that is stopped between two tries", run {
            begin(1) { running.stop(1); 0 }.let { listOf(it.isTaken(), running.end(1, it)) }
        }, listOf(false, false)),
        Triple("the end of an old one leaves the new one of its number", run {
            val old = begin(1)
            val new = begin(1)
            running.end(1, old)
            running.stop(1)
            running.end(1, new)
        }, false),
        Triple("two that come back to one chat, and one of them once more", run {
            val first = PushAnswerTries.slotBack("chat-1", "m1")
            listOf(PushAnswerTries.slotBack("chat-1", "m2"), PushAnswerTries.slotBack(first, "m1")).map { it == first }
        }, listOf(false, true)),
    )
    val wrong = cases.filter { (_, got, wanted) -> got != wanted }
    for ((name, got, wanted) in wrong) println("FAIL answers: $name: $got, not $wanted")
    println("kotlin push answers: \${cases.size - wrong.size}/\${cases.size}")
    exitProcess(if (wrong.isEmpty()) 0 else 1)
}
`,
  );
  const jar = join(work, "answers", "answers.jar");
  return (
    run([kotlinc, "-nowarn", join(REPO, "plugins/push/android/PushAnswerTries.kt"), main, "-d", jar], env) &&
    run([join(jdk.home, "bin", "java"), "-cp", `${jar}:${stdlib}`, "com.akanjs.plugins.push.AnswersMainKt"], env)
  );
}

/** The sqlite plugin's refusals (SqlStatements.swift, SqlStatements.kt) over plugins/sqlite/test/vectors/refused.json. */
const sqliteCases = (
  (await Bun.file(join(REPO, "plugins/sqlite/test/vectors/refused.json")).json()) as {
    cases: [string, string | null][];
  }
).cases;
const escaped = (v: string, unit: (hex: string) => string) =>
  `"${v.replace(/[^ !#%-[\]-~]/g, (c) => unit(c.charCodeAt(0).toString(16).padStart(4, "0")))}"`;

function swiftSqlite(): boolean {
  const main = join(work, "sqlite", "main.swift");
  mkdirSync(join(work, "sqlite"), { recursive: true });
  const lit = (v: string | null) => (v === null ? "nil" : escaped(v, (hex) => `\\u{${hex}}`));
  writeFileSync(
    main,
    `import Foundation
import SQLite3
let cases: [(String, String?)] = [
${sqliteCases.map(([sql, why]) => `    (${lit(sql)}, ${lit(why)}),`).join("\n")}
]
var failed = 0
for (sql, expected) in cases {
    let refused = SqlStatements.refused(sql)
    if expected.map({ refused?.hasPrefix($0) ?? false }) ?? (refused == nil) { continue }
    print("FAIL sqlite \\(sql.debugDescription): \\(refused ?? "nil")"); failed += 1
}
// SQLite's own lock, for a text the rule above would have let through.
let folder = ${lit(join(work, "sqlite"))}
var db: OpaquePointer?
sqlite3_open(folder + "/own.db", &db)
SqlStatements.keepToItsFile(db!)
let locked: [(String, Bool)] = [
    ("CREATE TABLE t (a)", true), ("VACUUM", true), ("VACUUM main", true), ("CREATE VIRTUAL TABLE f USING fts5(a)", true),
    ("ATTACH '\\(folder)/a.db' AS a", false), ("ATTACH '\\(folder)/' || 'b.db' AS b", false), ("VACUUM INTO '\\(folder)/c.db'", false),
    ("VACUUM INTO '\\(folder)/' || 'd.db'", false),
]
for (sql, runs) in locked where (sqlite3_exec(db, sql, nil, nil, nil) == SQLITE_OK) != runs {
    print("FAIL sqlite lock \\(sql): \\(String(cString: sqlite3_errmsg(db)))"); failed += 1
}
sqlite3_close(db)
let files = try FileManager.default.contentsOfDirectory(atPath: folder).filter { $0.hasSuffix(".db") }
if files != ["own.db"] { print("FAIL sqlite lock left \\(files)"); failed += 1 }
print("swift sqlite: \\(cases.count + locked.count + 1 - failed)/\\(cases.count + locked.count + 1)")
exit(failed == 0 ? 0 : 1)
`,
  );
  const exe = join(work, "sqlite", "swift-sqlite");
  return (
    run([
      "xcrun",
      "swiftc",
      "-swift-version",
      "6",
      join(REPO, "plugins/sqlite/ios/SqlStatements.swift"),
      main,
      "-o",
      exe,
    ]) && run([exe])
  );
}

async function kotlinSqlite(): Promise<boolean> {
  const jdk = resolveJdk();
  if (!jdk) return false;
  const env = javaEnv(jdk);
  const { kotlinc, stdlib } = await resolveKotlin({ javaEnv: env });
  const main = join(work, "sqlite", "SqliteMain.kt");
  mkdirSync(join(work, "sqlite"), { recursive: true });
  const lit = (v: string | null) => (v === null ? "null" : escaped(v, (hex) => `\\u${hex}`));
  writeFileSync(
    main,
    `import com.akanjs.plugins.sqlite.SqlStatements
import kotlin.system.exitProcess

fun main() {
    val cases = listOf<Pair<String, String?>>(
${sqliteCases.map(([sql, why]) => `        ${lit(sql)} to ${lit(why)},`).join("\n")}
    )
    var failed = 0
    for ((sql, expected) in cases) {
        val refused = SqlStatements.refused(sql)
        if (if (expected == null) refused == null else refused?.startsWith(expected) == true) continue
        println("FAIL sqlite $sql: $refused"); failed++
    }
    println("kotlin sqlite: \${cases.size - failed}/\${cases.size}")
    exitProcess(if (failed == 0) 0 else 1)
}
`,
  );
  const jar = join(work, "sqlite", "sqlite.jar");
  return (
    run([kotlinc, "-nowarn", join(REPO, "plugins/sqlite/android/SqlStatements.kt"), main, "-d", jar], env) &&
    run([join(jdk.home, "bin", "java"), "-cp", `${jar}:${stdlib}`, "SqliteMainKt"], env)
  );
}

/** The local-network plugin's lookups before Android 14 (LookupQueue.kt), against a system that does one at a time. */
async function kotlinLookups(): Promise<boolean> {
  const jdk = resolveJdk();
  if (!jdk) return false;
  const env = javaEnv(jdk);
  const { kotlinc, stdlib } = await resolveKotlin({ javaEnv: env });
  const main = join(work, "lookups", "LookupsMain.kt");
  mkdirSync(join(work, "lookups"), { recursive: true });
  writeFileSync(
    main,
    `package com.akanjs.plugins.localnetwork

import kotlin.system.exitProcess

private class System {
    val later = ArrayList<Pair<Long, () -> Unit>>()
    val found = ArrayList<String>()
    var refused = 0
    private var busy = false
    private var now = 0L

    fun at(ms: Long, block: () -> Unit) { later.add(now + ms to block) }

    fun run() {
        while (later.isNotEmpty()) later.minBy { it.first }.let { next -> later.remove(next); now = next.first; next.second() }
    }

    val queue = LookupQueue<String>(
        resolve = { name, answered ->
            if (busy) { refused++; at(1) { answered(null) } } else {
                busy = true
                if (name != "switched off") at(200) { busy = false; answered(name) }
            }
        },
        later = ::at,
        renew = { busy = false },
    )
}

fun main() {
    val steps = listOf<Triple<String, System.() -> Unit, List<String>>>(
        Triple("two searches at once", { queue.add("ipp", "laser", found::add); queue.add("raw", "receipt", found::add) }, listOf("laser", "receipt")),
        Triple("one that has left, before two others", { for (name in listOf("switched off", "laser", "receipt")) queue.add("ipp", name, found::add) }, listOf("laser", "receipt")),
        Triple("a search that ended", { queue.add("old", "laser", found::add); queue.add("old", "receipt", found::add); queue.remove("old") { true }; queue.add("new", "receipt", found::add) }, listOf("laser", "receipt")),
        Triple("one that left while it waited", { queue.add("ipp", "laser", found::add); queue.add("ipp", "receipt", found::add); queue.remove("ipp") { it == "receipt" } }, listOf("laser")),
    )
    var failed = 0
    for ((name, step, wanted) in steps) {
        val system = System().apply(step).apply(System::run)
        if (system.found != wanted || system.refused != 0) { println("FAIL lookups: $name: \${system.found}, \${system.refused} refused, not $wanted"); failed++ }
    }
    println("kotlin lookups: \${steps.size - failed}/\${steps.size}")
    exitProcess(if (failed == 0) 0 else 1)
}
`,
  );
  const jar = join(work, "lookups", "lookups.jar");
  return (
    run([kotlinc, "-nowarn", join(REPO, "plugins/local-network/android/LookupQueue.kt"), main, "-d", jar], env) &&
    run(
      [join(jdk.home, "bin", "java"), "-cp", `${jar}:${stdlib}`, "com.akanjs.plugins.localnetwork.LookupsMainKt"],
      env,
    )
  );
}

/** What each phone shell keeps of a crash report (AkanNativeEndTraces) over scripts/vectors/traces.json. */
interface Traces {
  anr: { trace: string; frames: string }[];
  tombstones: {
    tid: number;
    signal: string;
    threads: {
      id: number;
      frames: { pc: number; function?: string; offset?: number; file: string; build?: string }[];
    }[];
    frames: string;
  }[];
  callStacks: { tree: object; frames: string }[];
  names: [number | null, number | null, string][];
  reasons: [string | null, string | null][];
}
const traces = (await Bun.file(join(REPO, "scripts/vectors/traces.json")).json()) as Traces;

/** A tombstone.proto message: field numbers of AOSP's system/core/debuggerd/proto/tombstone.proto. */
function tombstoneBytes({ tid, signal, threads }: Traces["tombstones"][number]): Buffer {
  const varint = (value: number): number[] =>
    value < 128 ? [value] : [(value % 128) + 128, ...varint(Math.floor(value / 128))];
  const field = (number: number, value: number | string | number[] | undefined): number[] => {
    if (value === undefined) return [];
    if (typeof value === "number") return [...varint(number * 8), ...varint(value)];
    const bytes = typeof value === "string" ? [...Buffer.from(value)] : value;
    return [...varint(number * 8 + 2), ...varint(bytes.length), ...bytes];
  };
  return Buffer.from([
    ...field(2, "a fingerprint this reader skips"),
    ...field(6, tid),
    ...field(10, [...field(1, 11), ...field(2, signal)]),
    ...threads.flatMap(({ id, frames }) =>
      field(16, [
        ...field(1, id),
        ...field(2, [
          ...field(1, id),
          ...frames.flatMap((f) =>
            field(4, [
              ...field(1, f.pc),
              ...field(4, f.function),
              ...field(5, f.offset),
              ...field(6, f.file),
              ...field(8, f.build),
            ]),
          ),
        ]),
      ]),
    ),
  ]);
}

async function kotlinTraces(): Promise<boolean> {
  const jdk = resolveJdk();
  if (!jdk) return false;
  const env = javaEnv(jdk);
  const { kotlinc, stdlib } = await resolveKotlin({ javaEnv: env });
  const main = join(work, "traces", "TracesMain.kt");
  mkdirSync(join(work, "traces"), { recursive: true });
  const k = (v: string) => JSON.stringify(v).replace(/\$/g, "\\$");
  const tombstones = traces.tombstones.map((t) => ({ ...t, base64: tombstoneBytes(t).toString("base64") }));
  writeFileSync(
    main,
    `import com.akanjs.runtime.AkanNativeEndTraces
import java.util.Base64
import kotlin.system.exitProcess

fun main() {
    var passed = 0
    var failed = 0
    fun check(what: String, got: Any?, expected: Any?) { if (got == expected) passed++ else { println("FAIL $what: $got, not $expected"); failed++ } }
${traces.anr.map((c, i) => `    check("anr ${i}", AkanNativeEndTraces.anr(${k(c.trace)}), ${k(c.frames)})`).join("\n")}
${tombstones.map((c, i) => `    check("tombstone ${i}", AkanNativeEndTraces.tombstone(Base64.getDecoder().decode(${k(c.base64)})), ${k(c.signal)} to ${k(c.frames)})`).join("\n")}
    val whole = Base64.getDecoder().decode(${k(tombstones[0]?.base64 ?? "")})
    for (size in whole.indices) AkanNativeEndTraces.tombstone(whole.copyOf(size))
    check("no tombstone", AkanNativeEndTraces.tombstone(ByteArray(0)), null)
    val error = IllegalStateException("card 4111 1111", java.io.IOException("someone@example.com"))
    val told = AkanNativeEndTraces.exception(error).lines()
    check("an exception's frames", told.first().startsWith("at TracesMainKt.main(TracesMain.kt:"), true)
    check("its cause", told.count { it == "Caused by: java.io.IOException" }, 1)
    check("neither message", told.none { "4111" in it || "example" in it }, true)
    println("kotlin traces: $passed/\${passed + failed}")
    exitProcess(if (failed == 0) 0 else 1)
}
`,
  );
  const jar = join(work, "traces", "traces.jar");
  const source = join(REPO, "native/android/src/com/akanjs/runtime/AkanNativeEndRules.kt");
  return (
    run([kotlinc, "-nowarn", source, main, "-d", jar], env) &&
    run([join(jdk.home, "bin", "java"), "-cp", `${jar}:${stdlib}`, "TracesMainKt"], env)
  );
}

function swiftTraces(): boolean {
  const main = join(work, "traces", "main.swift");
  mkdirSync(join(work, "traces"), { recursive: true });
  const lit = (v: unknown) => (v === null ? "nil" : JSON.stringify(v));
  writeFileSync(
    main,
    `import Foundation
var passed = 0
var failed = 0
@MainActor func check(_ what: String, _ got: String?, _ expected: String?) { if got == expected { passed += 1 } else { print("FAIL \\(what): \\(got ?? "nil")"); failed += 1 } }
${traces.callStacks.map((c, i) => `check("call stack ${i}", AkanNativeEndTraces.callStack(Data(${lit(JSON.stringify(c.tree))}.utf8)), ${lit(c.frames)})`).join("\n")}
${traces.names.map(([e, s, n]) => `check("name ${e} ${s}", AkanNativeEndTraces.name(exception: ${lit(e)}, signal: ${lit(s)}), ${lit(n)})`).join("\n")}
${traces.reasons.map(([t, r], i) => `check("reason ${i}", AkanNativeEndTraces.reason(${lit(t)}), ${lit(r)})`).join("\n")}
print("swift traces: \\(passed)/\\(passed + failed)")
exit(failed == 0 ? 0 : 1)
`,
  );
  const exe = join(work, "traces", "swift-traces");
  const source = join(REPO, "native/ios/Sources/AkanNativeEndRules.swift");
  return run(["xcrun", "swiftc", "-swift-version", "6", source, main, "-o", exe]) && run([exe]);
}

/** The documents plugin's saves that do not end (InPlace.kt) over a file that fails halfway. */
async function kotlinDocuments(): Promise<boolean> {
  const jdk = resolveJdk();
  if (!jdk) return false;
  const env = javaEnv(jdk);
  const { kotlinc, stdlib } = await resolveKotlin({ javaEnv: env });
  const jar = join(work, "documents.jar");
  const sources = ["android/InPlace.kt", "test/android/InPlaceMain.kt"].map((f) => join(REPO, "plugins/documents", f));
  return (
    run([kotlinc, "-nowarn", ...sources, "-d", jar], env) &&
    run([join(jdk.home, "bin", "java"), "-cp", `${jar}:${stdlib}`, "InPlaceMainKt"], env)
  );
}

const which = process.argv[2];
let ok = true;
try {
  if (!which || which === "kotlin") ok = (await kotlinSharedText()) && ok;
  if (!which || which === "ts") ok = typescript() && ok;
  if (!which || which === "swift")
    ok =
      swift() &&
      swiftHttp() &&
      swiftSqlite() &&
      swiftTraces() &&
      swiftIncoming() &&
      swiftDocuments() &&
      swiftBluetooth(run, work) &&
      swiftNfc(run, work) &&
      swiftHealth(run, work) &&
      ok;
  if (!which || which === "kotlin")
    ok =
      (await kotlin()) &&
      (await kotlinHttp()) &&
      (await kotlinSeries()) &&
      (await kotlinRestored()) &&
      (await kotlinPress()) &&
      (await kotlinAnswers()) &&
      (await kotlinSqlite()) &&
      (await kotlinTraces()) &&
      (await kotlinDocuments()) &&
      (await kotlinBluetooth(run, work)) &&
      (await kotlinNfc(run, work)) &&
      (await kotlinHealth(run, work)) &&
      (await kotlinSecrets(run, work)) &&
      (await kotlinLookups()) &&
      ok;
} finally {
  rmSync(work, { recursive: true, force: true });
}
process.exit(ok ? 0 : 1);
