import Foundation

/// What the plugin takes from a page, checked again here (src/check.ts names the field that is wrong): HealthKit ends the
/// app for a sample it does not take. The same as HealthLimits.kt; test/vectors/limits.json holds both to it.
enum HealthLimits {
    static let days = 366
    private static let day = 86_400_000.0
    private static let lastTime = 253_402_300_799_000.0

    static func reads(from: Double, to: Double, limit: Double) -> Bool {
        from >= 0 && from < to && to <= lastTime && limit >= 1 && limit <= 5000
    }

    static func writes(start: Double, end: Double, kg: Double?, meters: Double?, workout: Bool) -> Bool {
        guard start >= 0, end <= lastTime, end - start <= day else { return false }
        if !workout { return start == end && (kg ?? 0) > 0 && (kg ?? 0) <= 1000 }
        return start < end && (meters.map { $0 > 0 && $0 <= 1_000_000 } ?? true)
    }
}
