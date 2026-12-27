// Runs plugins/bluetooth/test/vectors/link.json over the parts of the bluetooth plugin that need no radio:
// ios/{BluetoothLink,BluetoothHub}.swift and android/{BluetoothLink,BluetoothHub}.kt. src/link.ts runs the same lives in
// plugins/bluetooth/test/link.test.ts. native-vectors.ts calls both.

import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { javaEnv, resolveJdk, resolveKotlin } from "../packages/cli/src/lib/toolchains.ts";
import vectors from "../plugins/bluetooth/test/vectors/link.json";

type Run = (cmd: string[], env?: Record<string, string>) => boolean;

const PLUGIN = resolve(import.meta.dir, "../plugins/bluetooth");

/** One case a line, `kind|name|option`, and under it its steps, `>step|asked|asked`: Kotlin has no JSON reader here. */
const cases = () =>
  [
    ...vectors.links.flatMap(({ name, reconnect, steps }) => [["link", name, `${reconnect}`], ...steps.map(step)]),
    ["pieces", "where a long value is cut", ""],
    ...vectors.pieces.map(([length, size, cuts]) => step([`${length} ${size}`, `${cuts}`])),
    ...vectors.found.flatMap(({ name, steps }) => [["found", name, ""], ...steps.map(step)]),
    ...vectors.hub.flatMap(({ name, steps }) => [["hub", name, ""], ...steps.map(step)]),
  ]
    .map((line) => line.join("|"))
    .join("\n");
const step = ([happens = "", ...asked]: string[]) => [`>${happens}`, ...asked];

const SWIFT = `import Foundation

@MainActor
final class Recorder: BluetoothLinkDriver, BluetoothScanner {
    static var asked: [String] = []
    let link: BluetoothLink
    let before: String

    init(_ before: String, reconnect: Bool) {
        self.before = before
        link = BluetoothLink(reconnect: reconnect)
        link.driver = self
    }

    private func ask(_ what: String) { Self.asked.append(before + what) }
    func open(again: Bool) { ask("open \\(again ? "again" : "first")") }
    func prepare() { ask("prepare") }
    func notify(_ key: String) { ask("notify \\(key)") }
    func waitFor(_ ms: Int) { ask("wait \\(ms)") }
    func shut() { ask("shut") }
    func answer(_ failure: BluetoothFailure?) { ask("answer " + (failure.map { "\\($0.code.rawValue) \\($0.message)" } ?? "ok")) }
    func tell(_ state: BluetoothLinkState) { ask("tell \\(state.rawValue)") }
    func startScan(_ services: [String]) { ask("scan " + (services.isEmpty ? "-" : services.joined(separator: ","))) }
    func stopScan() { ask("still") }
}

func words(_ text: String, _ count: Int) -> [String] {
    let found = text.split(separator: " ", maxSplits: count - 1).map(String.init)
    return found + Array(repeating: "", count: count - found.count)
}
func list(_ text: String) -> [String] { text == "-" ? [] : text.components(separatedBy: ",") }

@MainActor
func happen(_ link: BluetoothLink, _ step: String) {
    let parts = words(step, 2)
    switch parts[0] {
    case "start": link.start()
    case "resume": link.resume(radio: parts[1] == "on")
    case "keep": link.keep()
    case "opened": link.opened()
    case "prepared": link.prepared()
    case "notified": link.notified()
    case "changed": link.changed()
    case "waited": link.waited()
    case "late": link.late()
    case "close": link.close()
    case "subscribed": link.subscribed(parts[1])
    case "unsubscribed": link.unsubscribed(parts[1])
    case "on", "off": link.radio(parts[0] == "on")
    case "lost": link.lost(BluetoothFailure(code: .notFound, message: parts[1]))
    case "refused": link.refused(BluetoothFailure(code: .permissionDenied, message: parts[1]))
    default: fatalError("unknown step \\(step)")
    }
}

@MainActor
func happen(_ hub: BluetoothHub<Recorder>, _ step: String) {
    let parts = words(step, 2)
    switch parts[0] {
    case "scan": hub.scan(list(parts[1]))
    case "still": hub.still()
    case "connect": hub.open(parts[1], Recorder(parts[1] + " ", reconnect: false))
    case "disconnect": hub.disconnect(parts[1])
    case "leave": hub.leave()
    case "on", "off": hub.radio(parts[0] == "on")
    default: happen(hub.session(parts[0])!.link, parts[1])
    }
    let ended = Recorder.asked.contains { $0.contains(" tell disconnected") }
    if ended { hub.ended(parts[0]) }
}

@MainActor
func runner(_ kind: String, _ option: String) -> (String) -> [String] {
    switch kind {
    case "link":
        let recorder = Recorder("", reconnect: option == "true")
        return { step in Recorder.asked = []; happen(recorder.link, step); return Recorder.asked }
    case "pieces":
        return { step in
            let sizes = words(step, 2).map { Int($0)! }
            return [BluetoothPieces.cut(sizes[0], sizes[1]).map { "\\($0.lowerBound)-\\($0.upperBound)" }.joined(separator: " ")]
        }
    case "found":
        var finds = BluetoothFinds()
        return { step in
            let parts = words(step, 6), now = Double(parts[0])!
            if parts[1] == "heard" {
                finds.heard(parts[2], name: parts[3] == "-" ? nil : parts[3], rssi: Double(parts[4]), services: list(parts[5]), at: now)
            } else { _ = finds.forget(at: now) }
            return finds.list.map { "\\($0.id) \\($0.name ?? "-") \\($0.rssi.map { "\\(Int($0))" } ?? "-") \\($0.services.isEmpty ? "-" : $0.services.joined(separator: ","))" }
        }
    default:
        let hub = BluetoothHub<Recorder>(), radio = Recorder("radio ", reconnect: false)
        hub.scanner = radio
        return { step in _ = radio; Recorder.asked = []; happen(hub, step); return Recorder.asked }
    }
}

var (passed, failed) = (0, 0)
var name = ""
var run: (String) -> [String] = { _ in [] }
for line in try String(contentsOfFile: CommandLine.arguments[1], encoding: .utf8).components(separatedBy: "\\n") {
    let parts = line.components(separatedBy: "|")
    if !line.hasPrefix(">") { name = parts[1]; run = runner(parts[0], parts[2]); continue }
    let got = run(String(parts[0].dropFirst()))
    if got == Array(parts.dropFirst()) { passed += 1 } else { print("FAIL bluetooth \\(name): \\(parts[0]) gives \\(got)"); failed += 1 }
}
print("swift bluetooth: \\(passed)/\\(passed + failed)")
exit(failed == 0 ? 0 : 1)
`;

const KOTLIN = `package com.akanjs.plugins.bluetooth

import java.io.File
import kotlin.system.exitProcess

private val asked = ArrayList<String>()

private class Recorder(private val before: String, reconnect: Boolean) : BluetoothLinkDriver, BluetoothScanner {
    override val link = BluetoothLink(this, reconnect)
    private fun ask(what: String) { asked.add(before + what) }
    override fun open(again: Boolean) = ask("open \${if (again) "again" else "first"}")
    override fun prepare() = ask("prepare")
    override fun notify(key: String) = ask("notify $key")
    override fun waitFor(ms: Long) = ask("wait $ms")
    override fun shut() = ask("shut")
    override fun answer(failure: BluetoothFailure?) = ask("answer \${failure?.let { "\${it.code.json} \${it.message}" } ?: "ok"}")
    override fun tell(state: BluetoothLinkState) = ask("tell \${state.json}")
    override fun startScan(services: List<String>) = ask("scan \${services.joinToString(",").ifEmpty { "-" }}")
    override fun stopScan() = ask("still")
}

private fun words(text: String, count: Int) = text.split(" ", limit = count).let { it + List(count - it.size) { "" } }
private fun list(text: String) = if (text == "-") emptyList() else text.split(",")

private fun happen(link: BluetoothLink, step: String) {
    val (what, text) = words(step, 2)
    when (what) {
        "start" -> link.start()
        "resume" -> link.resume(text == "on")
        "keep" -> link.keep()
        "opened" -> link.opened()
        "prepared" -> link.prepared()
        "notified" -> link.notified()
        "changed" -> link.changed()
        "waited" -> link.waited()
        "late" -> link.late()
        "close" -> link.close()
        "subscribed" -> link.subscribed(text)
        "unsubscribed" -> link.unsubscribed(text)
        "on", "off" -> link.radio(what == "on")
        "lost" -> link.lost(BluetoothFailure(BluetoothFailure.Code.NOT_FOUND, text))
        "refused" -> link.refused(BluetoothFailure(BluetoothFailure.Code.PERMISSION_DENIED, text))
        else -> error("unknown step $step")
    }
}

private fun happen(hub: BluetoothHub<Recorder>, step: String) {
    val (what, text) = words(step, 2)
    when (what) {
        "scan" -> hub.scan(list(text))
        "still" -> hub.still()
        "connect" -> hub.open(text, Recorder("$text ", reconnect = false))
        "disconnect" -> hub.disconnect(text)
        "leave" -> hub.leave()
        "on", "off" -> hub.radio(what == "on")
        else -> happen(hub.session(what)!!.link, text)
    }
    if (asked.any { " tell disconnected" in it }) hub.ended(what)
}

private fun runner(kind: String, option: String): (String) -> List<String> = when (kind) {
    "link" -> Recorder("", option == "true").let { recorder -> { step -> asked.clear(); happen(recorder.link, step); asked.toList() } }
    "pieces" -> { step ->
        val (length, size) = step.split(" ").map(String::toInt)
        listOf(BluetoothPieces.cut(length, size).joinToString(" ") { (from, to) -> "$from-$to" })
    }
    "found" -> BluetoothFinds().let { finds -> { step ->
        val parts = words(step, 6)
        val now = parts[0].toLong()
        if (parts[1] == "heard") finds.heard(parts[2], parts[3].takeIf { it != "-" }, parts[4].toDoubleOrNull(), list(parts[5]), now)
        else finds.forget(now)
        finds.list.map { "\${it.id} \${it.name ?: "-"} \${it.rssi?.toInt() ?: "-"} \${it.services.joinToString(",").ifEmpty { "-" }}" }
    } }
    else -> BluetoothHub<Recorder>(Recorder("radio ", false)).let { hub -> { step -> asked.clear(); happen(hub, step); asked.toList() } }
}

fun main(args: Array<String>) {
    var passed = 0
    var failed = 0
    var name = ""
    var run: (String) -> List<String> = { emptyList() }
    for (line in File(args[0]).readLines()) {
        val parts = line.split("|")
        if (!line.startsWith(">")) { name = parts[1]; run = runner(parts[0], parts[2]); continue }
        val got = run(parts[0].drop(1))
        if (got == parts.drop(1)) passed++ else { println("FAIL bluetooth $name: \${parts[0]} gives $got"); failed++ }
    }
    println("kotlin bluetooth: $passed/\${passed + failed}")
    exitProcess(if (failed == 0) 0 else 1)
}
`;

const written = (work: string, name: string, source: string) => {
  const dir = join(work, "bluetooth");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "cases.txt"), cases());
  writeFileSync(join(dir, name), source);
  return { cases: join(dir, "cases.txt"), main: join(dir, name), out: join(dir, "vectors.jar") };
};

export function swiftBluetooth(run: Run, work: string): boolean {
  const { cases, main, out } = written(work, "main.swift", SWIFT);
  const sources = ["BluetoothLink.swift", "BluetoothHub.swift"].map((file) => join(PLUGIN, "ios", file));
  return run(["xcrun", "swiftc", "-swift-version", "6", ...sources, main, "-o", out]) && run([out, cases]);
}

export async function kotlinBluetooth(run: Run, work: string): Promise<boolean> {
  const jdk = resolveJdk();
  if (!jdk) return false;
  const env = javaEnv(jdk);
  const { kotlinc, stdlib } = await resolveKotlin({ javaEnv: env });
  const { cases, main, out } = written(work, "BluetoothMain.kt", KOTLIN);
  const sources = ["BluetoothLink.kt", "BluetoothHub.kt"].map((file) => join(PLUGIN, "android", file));
  return (
    run([kotlinc, "-nowarn", ...sources, main, "-d", out], env) &&
    run(
      [join(jdk.home, "bin", "java"), "-cp", `${out}:${stdlib}`, "com.akanjs.plugins.bluetooth.BluetoothMainKt", cases],
      env,
    )
  );
}
