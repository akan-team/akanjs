import Foundation

/// Days in a row of one length. Where the clocks change a day has 23 or 25 hours, and the health store adds up in steps of
/// one length only. The same as HealthDays.kt; test/vectors/days.json holds both to it.
struct HealthDayRun: Equatable {
    let start: Date
    let length: TimeInterval
    let days: [String]

    var end: Date { start.addingTimeInterval(length * Double(days.count)) }

    /// Which day of the run a step of the store is, nil outside of it.
    func day(at date: Date) -> String? {
        let index = Int((date.timeIntervalSince(start) / length).rounded())
        return days.indices.contains(index) ? days[index] : nil
    }
}

enum HealthDays {
    /// nil for what is no day. A day begins at the zone's own first moment of it, which is not midnight everywhere.
    static func runs(from: String, to: String, zone: TimeZone) -> [HealthDayRun]? {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        guard let first = noon(from, calendar), let last = noon(to, calendar), first <= last,
              last.timeIntervalSince(first) < Double(HealthLimits.days) * 86400
        else { return nil }
        var runs: [HealthDayRun] = []
        var at = first
        while at <= last {
            guard let next = calendar.date(byAdding: .day, value: 1, to: at) else { return nil }
            let start = calendar.startOfDay(for: at)
            let length = calendar.startOfDay(for: next).timeIntervalSince(start)
            let day = name(at, calendar)
            // A zone that crossed the date line had no such day.
            if length > 0, day != runs.last?.days.last {
                if let run = runs.last, run.length == length {
                    runs[runs.count - 1] = HealthDayRun(start: run.start, length: length, days: run.days + [day])
                } else {
                    runs.append(HealthDayRun(start: start, length: length, days: [day]))
                }
            }
            at = next
        }
        return runs
    }

    private static func noon(_ day: String, _ calendar: Calendar) -> Date? {
        let parts = day.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return nil }
        let date = calendar.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2], hour: 12))
        return date.flatMap { name($0, calendar) == day ? $0 : nil } // the calendar takes 30 February for 2 March
    }

    private static func name(_ date: Date, _ calendar: Calendar) -> String {
        let parts = calendar.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
    }
}
