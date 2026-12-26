import Foundation

/// The page's look at its schedule (ScheduleCenter).
final class SchedulePlugin: SchedulePluginSpec {
    static let id = "schedule"

    init(context: AkanNativePluginContext) {}

    static func launched() { ScheduleCenter.launched() }

    func list(_ reply: AkanNativeReply<ScheduleListResult>) {
        reply.resolve(ScheduleListResult(schedules: ScheduleCenter.entries().map { entry in
            ScheduleState(name: entry.name, every: entry.every / 60, charging: entry.charging, last: entry.last.map { $0.timeIntervalSince1970 * 1000 })
        }))
    }
}
