// Runs of this app that ended badly, kept until a page has sent them ($host.ends, packages/core/src/ends.ts).
//
// Application Support/akan-native-ends.json: { run: { version, build, bundle }, ends: [AkanNativeEnd.json] }.
// A crash is MetricKit's to tell: the system hands the app its crash reports at the start after it, on a device and never
// in the simulator (developer.apple.com/documentation/metrickit/mxmetricmanager). It has none of an app swiped away or
// freed in the background, so neither is told of here.
import MetricKit
import UIKit

@MainActor
final class AkanNativeEnds: NSObject, MXMetricManagerSubscriber {
    static let shared = AkanNativeEnds()
    private static var file: URL { URL.applicationSupportDirectory.appending(path: "akan-native-ends.json") }
    /// The first page asks before the system may have handed its reports over; it is answered with them, or after this.
    private static let wait: TimeInterval = 5

    private struct Run: Equatable {
        var version: String
        var build: String
        var bundle: String?
    }

    private var run = Run(
        version: Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "",
        build: Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? ""
    )
    private var last: Run?
    private var ends: [AkanNativeEnd] = []
    private var waiting: [() -> Void] = []
    private var waited = false
    /// Every window's page asks, and one of them is told.
    private var told: Set<Int64> = []

    func start() {
        let o = (try? Data(contentsOf: Self.file)).flatMap { try? JSONSerialization.jsonObject(with: $0) } as? [String: Any]
        ends = (o?["ends"] as? [[String: Any]] ?? []).compactMap(AkanNativeEnd.from)
        last = (o?["run"] as? [String: Any]).map { Run(version: $0["version"] as? String ?? "", build: $0["build"] as? String ?? "", bundle: $0["bundle"] as? String) }
        save()
        MXMetricManager.shared.add(self)
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.wait) { MainActor.assumeIsolated { self.answer() } }
    }

    /// The web bundle this process serves now, nil for the app's own: a crash names the bundle it happened in.
    func running(_ bundle: String?) {
        guard run.bundle != bundle else { return }
        run.bundle = bundle
        save()
    }

    /// The page's own process ended while the app was in front.
    func pageEnded() { note(.page, "PageProcessEnded", "(terminated)", run, Self.now) }

    /// What the page is to send now.
    func read(_ answer: @escaping ([[String: Any]]) -> Void) {
        let tell = { answer(self.untold.filter { self.told.insert($0.at).inserted }.map(\.json)) }
        if waited || !untold.isEmpty { tell() } else { waiting.append(tell) }
    }

    private var untold: [AkanNativeEnd] { AkanNativeEndRules.toSend(ends, now: Self.now).filter { !told.contains($0.at) } }

    func sent(_ at: [Int64]) {
        ends = AkanNativeEndRules.sent(ends, at: at, now: Self.now)
        save()
    }

    nonisolated func didReceive(_ payloads: [MXDiagnosticPayload]) {
        let reports = payloads.flatMap { payload in (payload.crashDiagnostics ?? []).map { (until: payload.timeStampEnd, crash: $0) } }
        let crashes = reports.enumerated().map { index, report in
            let crash = report.crash
            return Crash(
                // The class of an Objective-C exception, never its message.
                name: crash.exceptionReason?.exceptionName ?? AkanNativeEndTraces.name(exception: crash.exceptionType?.intValue, signal: crash.signal?.intValue),
                stack: [AkanNativeEndTraces.reason(crash.terminationReason), AkanNativeEndTraces.callStack(crash.callStackTree.jsonRepresentation())]
                    .compactMap { $0 }.joined(separator: "\n"),
                version: crash.applicationVersion, build: crash.metaData.applicationBuildVersion,
                // Ends are told apart by their time, and reports handed over together may name the same one.
                at: Int64(report.until.timeIntervalSince1970 * 1000) + Int64(index)
            )
        }
        Task { @MainActor in self.received(crashes) }
    }

    private struct Crash: Sendable {
        let name, stack, version, build: String
        let at: Int64
    }

    private func received(_ crashes: [Crash]) {
        for crash in crashes {
            // The report names the version alone; the bundle is known of the last run.
            let bundle = last?.version == crash.version && last?.build == crash.build ? last?.bundle : nil
            note(.crash, crash.name, crash.stack, Run(version: crash.version, build: crash.build, bundle: bundle), crash.at)
        }
        answer()
    }

    private func answer() {
        waited = true
        for tell in waiting { tell() }
        waiting = []
    }

    private func note(_ kind: AkanNativeEndKind, _ name: String, _ stack: String, _ run: Run, _ at: Int64) {
        ends = AkanNativeEndRules.note(ends, AkanNativeEnd(kind: kind, name: name, stack: stack, version: run.version, build: run.build, bundle: run.bundle, at: at))
        save()
    }

    private func save() {
        let o: [String: Any] = ["run": ["version": run.version, "build": run.build, "bundle": run.bundle ?? NSNull()] as [String: Any], "ends": ends.map(\.json)]
        do {
            try FileManager.default.createDirectory(at: .applicationSupportDirectory, withIntermediateDirectories: true)
            try JSONSerialization.data(withJSONObject: o).write(to: Self.file, options: .atomic)
        } catch {
            AkanNativeLog.info("ends of runs: \(error.localizedDescription)")
        }
    }

    private static var now: Int64 { Int64(Date().timeIntervalSince1970 * 1000) }
}
