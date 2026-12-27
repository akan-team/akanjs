// Runs plugins/bluetooth-background/test/vectors/reports.json over the parts of that plugin that need no radio, with
// real files: ios/{KeptValues,KeptReports}.swift and android/{KeptValues,KeptReports}.kt. native-vectors.ts calls both.

import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { javaEnv, resolveJdk, resolveKotlin } from "../packages/cli/src/lib/toolchains.ts";
import vectors from "../plugins/bluetooth-background/test/vectors/reports.json";

type Run = (cmd: string[], env?: Record<string, string>) => boolean;

const PLUGIN = resolve(import.meta.dir, "../plugins/bluetooth-background");

/** One case a line, `kind|name|option`, and under it its steps, `>step|asked|asked`: Kotlin has no JSON reader here. */
const cases = () =>
  [
    ...vectors.values.flatMap(({ name, most, steps }) => [["values", name, `${most}`], ...steps.map(step)]),
    ...vectors.reports.flatMap(({ name, handler, steps }) => [["reports", name, `${handler}`], ...steps.map(step)]),
  ]
    .map((line) => line.join("|"))
    .join("\n");
const step = ([happens = "", ...asked]: string[]) => [`>${happens}`, ...asked];

const SWIFT = `import Foundation

let folder = URL(fileURLWithPath: CommandLine.arguments[2], isDirectory: true)
let file = folder.appendingPathComponent("swift.values")

func told(_ values: [KeptValue]) -> String { values.isEmpty ? "-" : values.map { "\\($0.at),\\($0.of),\\($0.value)" }.joined(separator: " ") }

@MainActor
func store(_ most: Int) -> (String) -> [String] {
    try? FileManager.default.removeItem(at: file)
    var values = KeptValues(file, most: most)
    return { step in
        let parts = step.components(separatedBy: " ")
        var said: [String] = []
        switch parts[0] {
        case "add": values.add(KeptValue(at: Int(parts[1])!, of: Int(parts[2])!, value: parts[3]))
        case "give": said = [told(values.give(Int(parts[1])!))]
        case "taken": said = ["\\(values.taken())"]
        case "refused": values.refused()
        case "clear": values.clear()
        case "cut":
            let handle = try! FileHandle(forWritingTo: file)
            try! handle.seekToEnd()
            try! handle.write(contentsOf: Data("99,0,A".utf8))
            try! handle.close()
            values = KeptValues(file, most: most)
        case "again": values = KeptValues(file, most: most)
        default: fatalError("unknown step \\(step)")
        }
        return said + ["\\(values.count) lost \\(values.lost)"]
    }
}

@MainActor
final class Recorder: KeptReader {
    var asked: [String] = []
    var now = 0
    var isWatching = false
    let handles: Bool
    private var due = false
    private var answers: [@MainActor (Bool) -> Void] = []

    init(handles: Bool) { self.handles = handles }

    private func say(_ what: String, _ report: KeptReport) {
        asked.append("\\(what) \\(report.connected ? "up" : "down") \\(told(report.values)) lost \\(report.lost)")
    }

    func show(_ report: KeptReport) { say("show", report) }

    func give(_ report: KeptReport, _ answer: @escaping @MainActor (Bool) -> Void) -> Bool {
        if !handles { return false }
        say("give", report)
        answers.append(answer)
        return true
    }

    func wake(_ ms: Int?) {
        if let ms { asked.append("wake \\(ms)") } else if due { asked.append("rest") }
        due = ms != nil
    }

    func answer(_ taken: Bool) { answers.removeFirst()(taken) }
}

@MainActor
func reports(_ handles: Bool) -> (String) -> [String] {
    try? FileManager.default.removeItem(at: file)
    let recorder = Recorder(handles: handles)
    var reports = KeptReports(KeptValues(file), reader: recorder)
    return { step in
        let parts = step.components(separatedBy: " ")
        recorder.asked = []
        recorder.now = Int(parts[0])!
        switch parts[1] {
        case "up", "down": reports.turned(parts[1] == "up")
        case "value": reports.heard(KeptValue(at: recorder.now, of: 0, value: parts[2]))
        case "values":
            for n in 0 ..< Int(parts[2])! { reports.heard(KeptValue(at: recorder.now + n, of: 0, value: "AA==")) }
            recorder.asked = recorder.asked.suffix(1)
        case "look": reports.look()
        case "again":
            reports = KeptReports(KeptValues(file), reader: recorder)
            reports.begin()
        case "took", "failed": recorder.answer(parts[1] == "took")
        case "watch":
            recorder.isWatching = true
            reports.greet()
        case "hide": recorder.isWatching = false
        case "left": reports.tell { recorder.asked.append("left \\($0)") }
        case "forget": reports.forget()
        default: fatalError("unknown step \\(step)")
        }
        return recorder.asked.map { $0.count > 200 ? "\\($0.prefix(20))… \\($0.components(separatedBy: " ").count - 4)" : $0 }
    }
}

var (passed, failed) = (0, 0)
var name = ""
var run: (String) -> [String] = { _ in [] }
for line in try String(contentsOfFile: CommandLine.arguments[1], encoding: .utf8).components(separatedBy: "\\n") {
    let parts = line.components(separatedBy: "|")
    if !line.hasPrefix(">") {
        name = parts[1]
        run = parts[0] == "values" ? store(Int(parts[2])!) : reports(parts[2] == "true")
        continue
    }
    let got = run(String(parts[0].dropFirst()))
    if got == Array(parts.dropFirst()) { passed += 1 } else { print("FAIL kept \\(name): \\(parts[0]) gives \\(got)"); failed += 1 }
}
print("swift bluetooth-background: \\(passed)/\\(passed + failed)")
exit(failed == 0 ? 0 : 1)
`;

const KOTLIN = `package com.akanjs.plugins.bluetoothbackground

import java.io.File
import kotlin.system.exitProcess

private lateinit var file: File

private fun told(values: List<KeptValue>) = values.joinToString(" ") { "\${it.at},\${it.of},\${it.value}" }.ifEmpty { "-" }

private fun store(most: Int): (String) -> List<String> {
    file.delete()
    var values = KeptValues(file, most)
    return { step ->
        val parts = step.split(" ")
        val said = ArrayList<String>()
        when (parts[0]) {
            "add" -> values.add(KeptValue(parts[1].toLong(), parts[2].toInt(), parts[3]))
            "give" -> said.add(told(values.give(parts[1].toInt())))
            "taken" -> said.add("\${values.taken()}")
            "refused" -> values.refused()
            "clear" -> values.clear()
            "cut" -> { file.appendText("99,0,A"); values = KeptValues(file, most) }
            "again" -> values = KeptValues(file, most)
            else -> error("unknown step $step")
        }
        said + "\${values.count} lost \${values.lost}"
    }
}

private class Recorder(private val handles: Boolean) : KeptReader {
    val asked = ArrayList<String>()
    override var now = 0L
    override var isWatching = false
    private var due = false
    private val answers = ArrayDeque<(Boolean) -> Unit>()

    private fun say(what: String, report: KeptReport) {
        asked.add("$what \${if (report.connected) "up" else "down"} \${told(report.values)} lost \${report.lost}")
    }

    override fun show(report: KeptReport) = say("show", report)

    override fun give(report: KeptReport, answer: (Boolean) -> Unit): Boolean {
        if (!handles) return false
        say("give", report)
        answers.addLast(answer)
        return true
    }

    override fun wake(ms: Long?) {
        if (ms != null) asked.add("wake $ms") else if (due) asked.add("rest")
        due = ms != null
    }

    fun answer(taken: Boolean) = answers.removeFirst()(taken)
}

private fun reports(handles: Boolean): (String) -> List<String> {
    file.delete()
    val recorder = Recorder(handles)
    var reports = KeptReports(KeptValues(file), recorder)
    return { step ->
        val parts = step.split(" ")
        recorder.asked.clear()
        recorder.now = parts[0].toLong()
        when (parts[1]) {
            "up", "down" -> reports.turned(parts[1] == "up")
            "value" -> reports.heard(KeptValue(recorder.now, 0, parts[2]))
            "values" -> {
                for (n in 0 until parts[2].toInt()) reports.heard(KeptValue(recorder.now + n, 0, "AA=="))
                recorder.asked.subList(0, recorder.asked.size - 1).clear()
            }
            "look" -> reports.look()
            "again" -> { reports = KeptReports(KeptValues(file), recorder); reports.begin() }
            "took", "failed" -> recorder.answer(parts[1] == "took")
            "watch" -> { recorder.isWatching = true; reports.greet() }
            "hide" -> recorder.isWatching = false
            "left" -> reports.tell { recorder.asked.add("left $it") }
            "forget" -> reports.forget()
            else -> error("unknown step $step")
        }
        recorder.asked.map { if (it.length > 200) "\${it.take(20)}… \${it.split(" ").size - 4}" else it }
    }
}

fun main(args: Array<String>) {
    file = File(args[1], "kotlin.values")
    var passed = 0
    var failed = 0
    var name = ""
    var run: (String) -> List<String> = { emptyList() }
    for (line in File(args[0]).readLines()) {
        val parts = line.split("|")
        if (!line.startsWith(">")) {
            name = parts[1]
            run = if (parts[0] == "values") store(parts[2].toInt()) else reports(parts[2] == "true")
            continue
        }
        val got = run(parts[0].drop(1))
        if (got == parts.drop(1)) passed++ else { println("FAIL kept $name: \${parts[0]} gives $got"); failed++ }
    }
    println("kotlin bluetooth-background: $passed/\${passed + failed}")
    exitProcess(if (failed == 0) 0 else 1)
}
`;

const written = (work: string, name: string, source: string) => {
  const dir = join(work, "bluetooth-background");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "cases.txt"), cases());
  writeFileSync(join(dir, name), source);
  return { dir, cases: join(dir, "cases.txt"), main: join(dir, name), out: join(dir, "vectors.jar") };
};

export function swiftBluetoothBackground(run: Run, work: string): boolean {
  const { dir, cases, main, out } = written(work, "main.swift", SWIFT);
  const sources = ["KeptValues.swift", "KeptReports.swift"].map((file) => join(PLUGIN, "ios", file));
  return run(["xcrun", "swiftc", "-swift-version", "6", ...sources, main, "-o", out]) && run([out, cases, dir]);
}

export async function kotlinBluetoothBackground(run: Run, work: string): Promise<boolean> {
  const jdk = resolveJdk();
  if (!jdk) return false;
  const env = javaEnv(jdk);
  const { kotlinc, stdlib } = await resolveKotlin({ javaEnv: env });
  const { dir, cases, main, out } = written(work, "KeptMain.kt", KOTLIN);
  const sources = ["KeptValues.kt", "KeptReports.kt"].map((file) => join(PLUGIN, "android", file));
  const java = join(jdk.home, "bin", "java");
  return (
    run([kotlinc, "-nowarn", ...sources, main, "-d", out], env) &&
    run([java, "-cp", `${out}:${stdlib}`, "com.akanjs.plugins.bluetoothbackground.KeptMainKt", cases, dir], env)
  );
}
