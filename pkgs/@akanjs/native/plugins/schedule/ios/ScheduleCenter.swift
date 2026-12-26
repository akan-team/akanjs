import BackgroundTasks
import UIKit

/// The `schedule` handlers of the web bundle, and when each ran. iOS starts the app for them when it sees fit: one refresh
/// task for all, one processing task for those that wait for a charger. A simulator has neither.
@MainActor
enum ScheduleCenter {
    struct Entry {
        let name: String
        let every: TimeInterval
        let charging: Bool
        let last: Date?
        let next: Date
    }

    private static let key = "akan-native.schedule"
    private static let refresh = "com.akanjs.schedule.refresh"
    private static let processing = "com.akanjs.schedule.charging"
    /// Another web view run fits into what is left of a refresh task.
    private static let room: TimeInterval = 12

    static func launched() {
        // Before didFinishLaunching ends, or the system ends the app for it.
        for charging in [false, true] {
            BGTaskScheduler.shared.register(forTaskWithIdentifier: charging ? processing : refresh, using: .main) { task in
                nonisolated(unsafe) let task = task
                MainActor.assumeIsolated { run(task, charging: charging) }
            }
        }
        // Once every plugin has launched, the background plugin among them.
        DispatchQueue.main.async { MainActor.assumeIsolated { submit() } }
    }

    static func entries() -> [Entry] {
        let times = UserDefaults.standard.dictionary(forKey: key) as? [String: [String: Double]] ?? [:]
        let listed = AkanNativeBackground.pageFor("schedule")?.schedule() ?? [:]
        let now = Date().timeIntervalSince1970
        var kept: [String: [String: Double]] = [:]
        let entries = listed.compactMap { name, entry -> Entry? in
            guard let minutes = (entry["every"] as? NSNumber)?.doubleValue else { return nil }
            var time = times[name] ?? [:]
            let since = time["since"] ?? now
            time["since"] = since
            kept[name] = time
            let from = min(now, time["last"] ?? since) // a clock that was set back would keep it waiting
            return Entry(
                name: name, every: minutes * 60, charging: entry["charging"] as? Bool ?? false,
                last: time["last"].map(Date.init(timeIntervalSince1970:)), next: Date(timeIntervalSince1970: from + minutes * 60)
            )
        }
        if kept != times { UserDefaults.standard.set(kept, forKey: key) }
        return entries.sorted { $0.next < $1.next }
    }

    private static func ran(_ name: String) {
        var times = UserDefaults.standard.dictionary(forKey: key) as? [String: [String: Double]] ?? [:]
        times[name, default: [:]]["last"] = Date().timeIntervalSince1970
        UserDefaults.standard.set(times, forKey: key)
    }

    private static func submit() {
        let entries = entries()
        for charging in [false, true] {
            let id = charging ? processing : refresh
            guard let next = entries.first(where: { $0.charging == charging })?.next else {
                BGTaskScheduler.shared.cancel(taskRequestWithIdentifier: id)
                continue
            }
            let request = charging ? BGProcessingTaskRequest(identifier: id) : BGAppRefreshTaskRequest(identifier: id)
            request.earliestBeginDate = next
            if let request = request as? BGProcessingTaskRequest {
                request.requiresExternalPower = true
                request.requiresNetworkConnectivity = true
            }
            // Takes the place of the one before it.
            do { try BGTaskScheduler.shared.submit(request) } catch { AkanNativeLog.info("schedule: \(id) was not taken: \(error)") }
        }
    }

    private static func run(_ task: BGTask, charging: Bool) {
        guard let page = AkanNativeBackground.pageFor("schedule") else { return task.setTaskCompleted(success: true) }
        var due = entries().filter { $0.charging == charging && $0.next.timeIntervalSinceNow < 60 }
        var over = false
        var running: AkanNativeBackgroundWork?
        var failed = false
        task.expirationHandler = {
            DispatchQueue.main.async {
                MainActor.assumeIsolated {
                    over = true
                    if let running { page.giveUp(running) }
                }
            }
        }
        func next() {
            let room = charging || due.count == 0 || UIApplication.shared.backgroundTimeRemaining > Self.room
            guard !over, room, !due.isEmpty else {
                submit()
                return task.setTaskCompleted(success: !failed)
            }
            let entry = due.removeFirst()
            ran(entry.name)
            let work = AkanNativeBackgroundWork(kind: "schedule", name: entry.name, data: [:], limit: charging ? 300 : 25)
            running = work
            page.run(work) { outcome in
                failed = failed || outcome == .failed
                next()
            }
        }
        next()
    }
}
