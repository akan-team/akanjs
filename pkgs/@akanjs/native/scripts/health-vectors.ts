// Runs plugins/health/test/vectors over the parts of the health plugin that need no health store: the days
// (HealthDays), what it takes (HealthLimits) and the names (HealthNames). native-vectors.ts calls both.

import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { androidSdkRoot, javaEnv, resolveJdk, resolveKotlin, TOOLCHAIN } from "../packages/cli/src/lib/toolchains.ts";
import days from "../plugins/health/test/vectors/days.json";
import limits from "../plugins/health/test/vectors/limits.json";
import names from "../plugins/health/test/vectors/names.json";

type Run = (cmd: string[], env?: Record<string, string>) => boolean;

const PLUGIN = resolve(import.meta.dir, "../plugins/health");

const run = ({ start, hours, days: named }: { start: string; hours: number; days: string[] }) =>
  `${Date.parse(start)}/${hours * 3600}/${named.join(",")}`;

/** `what|given|expected`, one a line: Kotlin has no JSON reader here. */
const cases = (system: "ios" | "android") =>
  [
    ...days.runs.map(({ zone, from, to, runs }) => `days|${zone} ${from} ${to}|${runs?.map(run).join(";") ?? "none"}`),
    ...names.activities.flatMap(({ name, [system]: numbers }) => [
      ...numbers.map((number) => `activity|${number}|${name}`),
      `written|${name}|${numbers[0]}`,
    ]),
    ...names.stages.flatMap(({ name, [system]: numbers }) => numbers.map((number) => `stage|${number}|${name}`)),
    ...limits.reads.map(({ from, to, limit, fine }) => `reads|${from} ${to} ${limit}|${fine}`),
    ...limits.writes.map(
      ({ type, start, end, kg, meters, fine }) =>
        `writes|${start} ${end} ${kg ?? "-"} ${meters ?? "-"} ${type === "workouts"}|${fine}`,
    ),
  ].join("\n");

const SWIFT = `import Foundation
import HealthKit

func runs(_ given: [String]) -> String {
    guard let runs = HealthDays.runs(from: given[1], to: given[2], zone: TimeZone(identifier: given[0])!) else { return "none" }
    return runs.map { run in
        let found = run.days.indices.map { run.day(at: run.start.addingTimeInterval(run.length * Double($0))) ?? "-" }
        return "\\(Int(run.start.timeIntervalSince1970 * 1000))/\\(Int(run.length))/\\(found.joined(separator: ","))"
    }.joined(separator: ";")
}

func fine(_ what: String, _ given: [String]) -> Bool {
    let n = given.map(Double.init)
    if what == "reads" { return HealthLimits.reads(from: n[0]!, to: n[1]!, limit: n[2]!) }
    return HealthLimits.writes(start: n[0]!, end: n[1]!, kg: n[2], meters: n[3], workout: given[4] == "true")
}

var (passed, failed) = (0, 0)
for line in try String(contentsOfFile: CommandLine.arguments[1], encoding: .utf8).components(separatedBy: "\\n") {
    let parts = line.components(separatedBy: "|")
    let got = switch parts[0] {
    case "days": runs(parts[1].components(separatedBy: " "))
    case "activity": HealthNames.activity(HKWorkoutActivityType(rawValue: UInt(parts[1])!)!)
    case "written": "\\(HealthNames.kind(parts[1]).rawValue)"
    case "reads", "writes": "\\(fine(parts[0], parts[1].components(separatedBy: " ")))"
    default: HealthNames.stage(Int(parts[1])!)
    }
    if got == parts[2] { passed += 1 } else { print("FAIL health \\(line) gives \\(got)"); failed += 1 }
}
print("swift health: \\(passed)/\\(passed + failed)")
exit(failed == 0 ? 0 : 1)
`;

const KOTLIN = `package com.akanjs.plugins.health

import java.io.File
import java.time.ZoneId
import kotlin.system.exitProcess

private fun runs(given: List<String>): String =
    HealthDays.runs(given[1], given[2], ZoneId.of(given[0]))?.joinToString(";") { run ->
        val found = run.days.indices.map { run.day(run.start.plus(run.length.multipliedBy(it.toLong()))) }
        "\${run.start.toEpochMilli()}/\${run.length.seconds}/\${found.joinToString(",")}"
    } ?: "none"

private fun fine(what: String, given: List<String>): Boolean {
    val n = given.map { it.toDoubleOrNull() }
    if (what == "reads") return HealthLimits.reads(n[0]!!, n[1]!!, n[2]!!)
    return HealthLimits.writes(n[0]!!, n[1]!!, n[2], n[3], given[4] == "true")
}

fun main(args: Array<String>) {
    var passed = 0
    var failed = 0
    for (line in File(args[0]).readLines()) {
        val (what, given, expected) = line.split("|")
        val got = when (what) {
            "days" -> runs(given.split(" "))
            "activity" -> HealthNames.activity(given.toInt())
            "written" -> HealthNames.type(given).toString()
            "reads", "writes" -> fine(what, given.split(" ")).toString()
            else -> HealthNames.stage(given.toInt())
        }
        if (got == expected) passed++ else { println("FAIL health $line gives $got"); failed++ }
    }
    println("kotlin health: $passed/\${passed + failed}")
    exitProcess(if (failed == 0) 0 else 1)
}
`;

const written = (work: string, system: "ios" | "android", name: string, source: string) => {
  const dir = join(work, `health-${system}`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "cases.txt"), cases(system));
  writeFileSync(join(dir, name), source);
  return { cases: join(dir, "cases.txt"), main: join(dir, name), out: join(dir, "vectors.jar") };
};

export function swiftHealth(run: Run, work: string): boolean {
  const { cases, main, out } = written(work, "ios", "main.swift", SWIFT);
  const sources = ["HealthDays.swift", "HealthLimits.swift", "HealthNames.swift"].map((name) =>
    join(PLUGIN, "ios", name),
  );
  return run(["xcrun", "swiftc", "-swift-version", "6", ...sources, main, "-o", out]) && run([out, cases]);
}

export async function kotlinHealth(run: Run, work: string): Promise<boolean> {
  const jdk = resolveJdk();
  const sdk = androidSdkRoot();
  if (!jdk || !sdk) return false;
  const env = javaEnv(jdk);
  const { kotlinc, stdlib } = await resolveKotlin({ javaEnv: env });
  const { cases, main, out } = written(work, "android", "HealthMain.kt", KOTLIN);
  const androidJar = join(sdk, "platforms", `android-${TOOLCHAIN.android.compileSdk}`, "android.jar");
  const sources = ["HealthDays.kt", "HealthLimits.kt", "HealthNames.kt"].map((name) => join(PLUGIN, "android", name));
  return (
    run([kotlinc, "-nowarn", "-cp", androidJar, ...sources, main, "-d", out], env) &&
    run(
      [join(jdk.home, "bin", "java"), "-cp", `${out}:${stdlib}`, "com.akanjs.plugins.health.HealthMainKt", cases],
      env,
    )
  );
}
