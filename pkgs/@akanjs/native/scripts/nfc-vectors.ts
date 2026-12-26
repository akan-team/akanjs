// Runs plugins/nfc/test/vectors/task.json over the part of the nfc plugin that needs no reader: ios/TagTask.swift and
// android/TagTask.kt. test/tagTask.ts runs the same steps in plugins/nfc/test/task.test.ts. native-vectors.ts calls both.

import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { javaEnv, resolveJdk, resolveKotlin } from "../packages/cli/src/lib/toolchains.ts";
import vectors from "../plugins/nfc/test/vectors/task.json";

type Run = (cmd: string[], env?: Record<string, string>) => boolean;

const PLUGIN = resolve(import.meta.dir, "../plugins/nfc");

/** One task a line, `name|needed`, and under it its steps, `>step|asked|asked`: Kotlin has no JSON reader here. */
const cases = () =>
  vectors.tasks
    .flatMap(({ name, needed, steps }) => [
      `${name}|${needed ?? ""}`,
      ...steps.map(([happens, ...asked]) => [`>${happens}`, ...asked].join("|")),
    ])
    .join("\n");

const SWIFT = `import Foundation

@MainActor
final class Recorder: TagDriver {
    var asked: [String] = []
    let task: TagTask

    init(_ needed: Int?) {
        task = TagTask(needed: needed)
        task.driver = self
    }

    func again() { asked.append("again") }
    func open() { asked.append("open") }
    func read() { asked.append("read") }
    func write() { asked.append("write") }
    func done(_ failure: TagFailure?) { asked.append("done " + (failure.map { "\\($0.code.rawValue) \\($0.reason ?? "-")" } ?? "ok")) }

    func happen(_ step: String) -> [String] {
        asked = []
        let parts = step.split(separator: " ").map(String.init)
        switch parts[0] {
        case "found": task.found(Int(parts[1])!)
        case "opened": task.opened(TagForm(rawValue: parts[1])!, Int(parts[2])!)
        case "moved": task.moved()
        case "lost": task.lost()
        case "refused": task.refused()
        case "closed": task.ended(.closed)
        case "late": task.ended(.late)
        case "off": task.ended(.off)
        default: fatalError("unknown step \\(step)")
        }
        return asked
    }
}

var (passed, failed) = (0, 0)
var name = ""
var recorder = Recorder(nil)
for line in try String(contentsOfFile: CommandLine.arguments[1], encoding: .utf8).components(separatedBy: "\\n") {
    let parts = line.components(separatedBy: "|")
    if !line.hasPrefix(">") { name = parts[0]; recorder = Recorder(Int(parts[1])); continue }
    let got = recorder.happen(String(parts[0].dropFirst()))
    if got == Array(parts.dropFirst()) { passed += 1 } else { print("FAIL nfc \\(name): \\(parts[0]) gives \\(got)"); failed += 1 }
}
print("swift nfc: \\(passed)/\\(passed + failed)")
exit(failed == 0 ? 0 : 1)
`;

const KOTLIN = `package com.akanjs.plugins.nfc

import java.io.File
import kotlin.system.exitProcess

private class Recorder(needed: Int?) : TagDriver {
    private val asked = ArrayList<String>()
    private val task = TagTask(this, needed)

    override fun again() { asked.add("again") }
    override fun open() { asked.add("open") }
    override fun read() { asked.add("read") }
    override fun write() { asked.add("write") }
    override fun done(failure: TagFailure?) { asked.add("done \${failure?.let { "\${it.code.json} \${it.reason ?: "-"}" } ?: "ok"}") }

    fun happen(step: String): List<String> {
        asked.clear()
        val parts = step.split(" ")
        when (parts[0]) {
            "found" -> task.found(parts[1].toInt())
            "opened" -> task.opened(TagForm.entries.first { it.json == parts[1] }, parts[2].toInt())
            "moved" -> task.moved()
            "lost" -> task.lost()
            "refused" -> task.refused()
            "closed" -> task.ended(TagFailure.CLOSED)
            "late" -> task.ended(TagFailure.LATE)
            "off" -> task.ended(TagFailure.OFF)
            else -> error("unknown step $step")
        }
        return asked.toList()
    }
}

fun main(args: Array<String>) {
    var passed = 0
    var failed = 0
    var name = ""
    var recorder = Recorder(null)
    for (line in File(args[0]).readLines()) {
        val parts = line.split("|")
        if (!line.startsWith(">")) { name = parts[0]; recorder = Recorder(parts[1].toIntOrNull()); continue }
        val got = recorder.happen(parts[0].drop(1))
        if (got == parts.drop(1)) passed++ else { println("FAIL nfc $name: \${parts[0]} gives $got"); failed++ }
    }
    println("kotlin nfc: $passed/\${passed + failed}")
    exitProcess(if (failed == 0) 0 else 1)
}
`;

const written = (work: string, name: string, source: string) => {
  const dir = join(work, "nfc");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "cases.txt"), cases());
  writeFileSync(join(dir, name), source);
  return { cases: join(dir, "cases.txt"), main: join(dir, name), out: join(dir, "vectors.jar") };
};

export function swiftNfc(run: Run, work: string): boolean {
  const { cases, main, out } = written(work, "main.swift", SWIFT);
  const source = join(PLUGIN, "ios", "TagTask.swift");
  return run(["xcrun", "swiftc", "-swift-version", "6", source, main, "-o", out]) && run([out, cases]);
}

export async function kotlinNfc(run: Run, work: string): Promise<boolean> {
  const jdk = resolveJdk();
  if (!jdk) return false;
  const env = javaEnv(jdk);
  const { kotlinc, stdlib } = await resolveKotlin({ javaEnv: env });
  const { cases, main, out } = written(work, "NfcMain.kt", KOTLIN);
  return (
    run([kotlinc, "-nowarn", join(PLUGIN, "android", "TagTask.kt"), main, "-d", out], env) &&
    run([join(jdk.home, "bin", "java"), "-cp", `${out}:${stdlib}`, "com.akanjs.plugins.nfc.NfcMainKt", cases], env)
  );
}
