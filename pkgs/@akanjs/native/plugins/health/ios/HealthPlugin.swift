import HealthKit
import UIKit

/// HealthKit: https://developer.apple.com/documentation/healthkit
/// It never tells an app that reading was refused (https://developer.apple.com/documentation/healthkit/protecting-user-privacy),
/// so nothing here does: a type that was refused, or not asked for yet, reads as empty.
/// An error message carries HealthKit's code alone, as messages end up in logs and crash reports.
final class HealthPlugin: HealthPluginSpec {
    static let id = "health"
    /// What the build writes of the app's config (lib/health.ts).
    private static let declared = Bundle.main.object(forInfoDictionaryKey: "AkanNativeHealth") as? [String: [String]] ?? [:]

    private let store = HealthStore()

    init(context: AkanNativePluginContext) {}

    /// An iPad before iPadOS 17 has no health data.
    var unsupported: Set<String> {
        HKHealthStore.isHealthDataAvailable() ? [] : ["requestAccess", "readDaily", "readSamples", "writeSamples"]
    }

    func requestAccess(_ reply: AkanNativeReply<Void>) {
        let read = Self.types("read", HealthType.init(rawValue:)).flatMap(HealthStore.readTypes)
        let write = Self.types("write", HealthWriteType.init(rawValue:)).flatMap(HealthStore.writeTypes)
        answer(reply) { [store] in try await store.ask(read: Set(read), write: Set(write)) }
    }

    func readDaily(_ args: HealthReadDailyArgs, _ reply: AkanNativeReply<HealthReadDailyResult>) {
        guard allowed("read", args.type.rawValue, reply) else { return }
        guard let runs = HealthDays.runs(from: args.from, to: args.to, zone: .autoupdatingCurrent) else {
            return reply.reject(.invalidArgs, "from and to must be days")
        }
        answer(reply) { [store] in HealthReadDailyResult(days: try await store.daily(args.type, runs)) }
    }

    func readSamples(_ args: HealthReadSamplesArgs, _ reply: AkanNativeReply<HealthReadSamplesResult>) {
        guard allowed("read", args.type.rawValue, reply) else { return }
        guard HealthLimits.reads(from: args.from, to: args.to, limit: args.limit) else {
            return reply.reject(.invalidArgs, "from, to or limit is out of range")
        }
        answer(reply) { [store] in
            let limit = Int(args.limit)
            // One more than asked for says whether anything is left out.
            let samples = try await store.samples(args.type, from: args.from, to: args.to, limit: limit + 1)
            return HealthReadSamplesResult(samples: Array(samples.prefix(limit)), more: samples.count > limit)
        }
    }

    func writeSamples(_ args: HealthWriteSamplesArgs, _ reply: AkanNativeReply<Void>) {
        guard allowed("write", args.type.rawValue, reply) else { return }
        let sound = args.samples.allSatisfy { HealthLimits.writes(start: $0.start, end: $0.end, kg: $0.kg, meters: $0.meters, workout: args.type == .workouts) }
        guard sound else { return reply.reject(.invalidArgs, "a sample is out of range") }
        answer(reply) { [store] in
            switch args.type {
            case .weight: try await store.write(weights: args.samples)
            case .workouts: try await store.write(workouts: args.samples)
            }
        }
    }

    private static func types<T>(_ access: String, _ named: (String) -> T?) -> [T] {
        (declared[access] ?? []).compactMap(named)
    }

    /// HealthKit ends an app that asks for more than its Info.plist has a text for.
    private func allowed<T>(_ access: String, _ type: String, _ reply: AkanNativeReply<T>) -> Bool {
        if Self.declared[access]?.contains(type) == true { return true }
        reply.reject(.notAllowed, "the app's config does not name \(type) (health.\(access))")
        return false
    }

    private func answer<T: Sendable>(_ reply: AkanNativeReply<T>, _ work: @escaping @Sendable () async throws -> T) {
        Task {
            do {
                reply.resolve(try await work())
            } catch let error as HKError {
                switch error.code {
                case .errorAuthorizationDenied, .errorAuthorizationNotDetermined, .errorRequiredAuthorizationDenied:
                    reply.reject(.permissionDenied, "the person has not allowed the app to write this")
                case .errorDatabaseInaccessible:
                    reply.reject(.notAllowed, "health data is locked while the device is", retryable: true)
                default:
                    reply.reject(.internalError, "HealthKit failed with code \(error.code.rawValue)")
                }
            } catch {
                let error = error as NSError
                reply.reject(.internalError, "HealthKit failed with \(error.domain) \(error.code)")
            }
        }
    }
}
