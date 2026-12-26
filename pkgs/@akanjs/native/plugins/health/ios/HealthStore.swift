import HealthKit

/// The reads and writes of the plugin on HKHealthStore, which is safe to use from any thread.
struct HealthStore: Sendable {
    private let store = HKHealthStore()

    private static let bpm = HKUnit.count().unitDivided(by: .minute())
    private static let kilograms = HKUnit.gramUnit(with: .kilo)
    private static let distances: [HKQuantityTypeIdentifier] = [.distanceWalkingRunning, .distanceCycling, .distanceSwimming]

    static func readTypes(_ type: HealthType) -> [HKSampleType] {
        switch type {
        case .steps: [HKQuantityType(.stepCount)]
        case .heartRate: [HKQuantityType(.heartRate)]
        case .weight: [HKQuantityType(.bodyMass)]
        case .sleep: [HKCategoryType(.sleepAnalysis)]
        case .workouts: [HKWorkoutType.workoutType()] // which holds its distance
        }
    }

    static func writeTypes(_ type: HealthWriteType) -> [HKSampleType] {
        switch type {
        case .weight: [HKQuantityType(.bodyMass)]
        case .workouts: [HKWorkoutType.workoutType()] + distances.map { HKQuantityType($0) }
        }
    }

    func ask(read: Set<HKSampleType>, write: Set<HKSampleType>) async throws {
        try await store.requestAuthorization(toShare: write, read: read)
    }

    func daily(_ type: HealthDailyType, _ runs: [HealthDayRun]) async throws -> [HealthRawDay] {
        let (quantity, options, unit): (HKQuantityType, HKStatisticsOptions, HKUnit) = switch type {
        case .steps: (HKQuantityType(.stepCount), .cumulativeSum, .count())
        case .heartRate: (HKQuantityType(.heartRate), [.discreteAverage, .discreteMin, .discreteMax], Self.bpm)
        case .weight: (HKQuantityType(.bodyMass), [.discreteAverage, .discreteMin, .discreteMax], Self.kilograms)
        }
        return try await empty {
            var days: [HealthRawDay] = []
            for run in runs {
                let query = HKStatisticsCollectionQueryDescriptor(
                    predicate: .quantitySample(type: quantity, predicate: HKQuery.predicateForSamples(withStart: run.start, end: run.end)),
                    options: options, anchorDate: run.start, intervalComponents: DateComponents(second: Int(run.length)))
                for sum in try await query.result(for: store).statistics() {
                    guard let day = run.day(at: sum.startDate) else { continue }
                    guard let value = (sum.sumQuantity() ?? sum.averageQuantity())?.doubleValue(for: unit) else { continue }
                    days.append(HealthRawDay(day: day, value: value, min: sum.minimumQuantity()?.doubleValue(for: unit),
                                             max: sum.maximumQuantity()?.doubleValue(for: unit)))
                }
            }
            return days
        }
    }

    func samples(_ type: HealthType, from: Double, to: Double, limit: Int) async throws -> [HealthRawSample] {
        let range = HKQuery.predicateForSamples(withStart: Self.date(from), end: Self.date(to), options: .strictStartDate)
        return try await empty {
            switch type {
            case .steps: try await quantities(.stepCount, .count(), range, limit)
            case .heartRate: try await quantities(.heartRate, Self.bpm, range, limit)
            case .weight: try await quantities(.bodyMass, Self.kilograms, range, limit)
            case .sleep:
                try await newest(.categorySample(type: HKCategoryType(.sleepAnalysis), predicate: range), limit).map { sample in
                    var raw = Self.raw(sample)
                    raw.stage = HealthSleepStage(rawValue: HealthNames.stage(sample.value))
                    return raw
                }
            case .workouts:
                try await newest(.workout(range), limit).map { workout in
                    var raw = Self.raw(workout)
                    raw.activity = HealthWorkoutActivity(rawValue: HealthNames.activity(workout.workoutActivityType))
                    raw.meters = Self.meters(workout)
                    return raw
                }
            }
        }
    }

    func write(weights: [HealthRawWrite]) async throws {
        try allowed([HKQuantityType(.bodyMass)])
        let version = Self.version()
        try await store.save(weights.map { weight in
            HKQuantitySample(type: HKQuantityType(.bodyMass), quantity: HKQuantity(unit: Self.kilograms, doubleValue: weight.kg ?? 0),
                             start: Self.date(weight.start), end: Self.date(weight.start), metadata: Self.named(weight.key, version))
        })
    }

    func write(workouts: [HealthRawWrite]) async throws {
        let measured = workouts.filter { $0.meters != nil }.compactMap { HealthNames.distance($0.activity?.rawValue ?? "") }
        try allowed([HKWorkoutType.workoutType()] + Set(measured).map { HKQuantityType($0) })
        let version = Self.version()
        for workout in workouts {
            let activity = workout.activity?.rawValue ?? "other"
            let (start, end) = (Self.date(workout.start), Self.date(workout.end))
            let configuration = HKWorkoutConfiguration()
            configuration.activityType = HealthNames.kind(activity)
            let builder = HKWorkoutBuilder(healthStore: store, configuration: configuration, device: nil)
            try await builder.beginCollection(at: start)
            try await builder.addMetadata(Self.named(workout.key, version))
            if let meters = workout.meters, let type = HealthNames.distance(activity) {
                try await builder.addSamples([
                    HKQuantitySample(type: HKQuantityType(type), quantity: HKQuantity(unit: .meter(), doubleValue: meters),
                                     start: start, end: end, metadata: Self.named(Self.distanceKey(workout.key), version)),
                ])
            }
            try await builder.endCollection(at: end)
            _ = try await builder.finishWorkout()
        }
        try await forgetDistances(workouts.map { Self.distanceKey($0.key) }, before: version)
    }

    /// The distance of a workout is a sample of its own, which stays behind when the workout is written anew without one.
    private func forgetDistances(_ keys: [String], before version: NSNumber) async throws {
        let old = NSCompoundPredicate(andPredicateWithSubpredicates: [
            HKQuery.predicateForObjects(from: .default()),
            HKQuery.predicateForObjects(withMetadataKey: HKMetadataKeySyncIdentifier, allowedValues: keys),
            HKQuery.predicateForObjects(withMetadataKey: HKMetadataKeySyncVersion, operatorType: .lessThan, value: version),
        ])
        for distance in Self.distances.map({ HKQuantityType($0) }) where shares(distance) {
            _ = try await store.deleteObjects(of: distance, predicate: old)
        }
    }

    /// Before the first sample, so that a refusal of one type leaves nothing half written.
    private func allowed(_ types: [HKSampleType]) throws {
        guard types.allSatisfy(shares) else { throw HKError(.errorAuthorizationDenied) }
    }

    private func shares(_ type: HKSampleType) -> Bool { store.authorizationStatus(for: type) == .sharingAuthorized }

    private func newest<Sample: HKSample>(_ predicate: HKSamplePredicate<Sample>, _ limit: Int) async throws -> [Sample] {
        try await HKSampleQueryDescriptor(predicates: [predicate], sortDescriptors: [SortDescriptor(\.startDate, order: .reverse)], limit: limit)
            .result(for: store)
    }

    /// A watch keeps the beats of a while as one sample, whose `quantity` is only the last of them.
    private func quantities(_ type: HKQuantityTypeIdentifier, _ unit: HKUnit, _ range: NSPredicate, _ limit: Int) async throws -> [HealthRawSample] {
        try await newest(.quantitySample(type: HKQuantityType(type), predicate: range), limit).map { sample in
            var raw = Self.raw(sample)
            raw.value = ((sample as? HKDiscreteQuantitySample)?.averageQuantity ?? sample.quantity).doubleValue(for: unit)
            return raw
        }
    }

    /// HealthKit refuses a query for a type it has not asked about; one that was refused is empty already.
    private func empty<Element>(_ read: () async throws -> [Element]) async throws -> [Element] {
        do { return try await read() } catch let error as HKError where error.code == .errorAuthorizationNotDetermined { return [] }
    }

    private static func raw(_ sample: HKSample) -> HealthRawSample {
        let source = sample.sourceRevision.source
        let own = source == .default()
        return HealthRawSample(
            id: sample.uuid.uuidString.lowercased(), start: milliseconds(sample.startDate), end: milliseconds(sample.endDate),
            source: source.bundleIdentifier, own: own, key: own ? sample.metadata?[HKMetadataKeySyncIdentifier] as? String : nil)
    }

    private static func meters(_ workout: HKWorkout) -> Double? {
        let parts = workout.allStatistics.compactMap { type, sum -> Double? in
            guard type.identifier.hasPrefix("HKQuantityTypeIdentifierDistance") else { return nil }
            return sum.sumQuantity()?.doubleValue(for: .meter())
        }
        return parts.isEmpty ? nil : parts.reduce(0, +)
    }

    private static func date(_ milliseconds: Double) -> Date { Date(timeIntervalSince1970: milliseconds / 1000) }
    private static func milliseconds(_ date: Date) -> Double { (date.timeIntervalSince1970 * 1000).rounded() }
    private static func distanceKey(_ key: String) -> String { "\(key)/meters" }

    /// HealthKit replaces what this app wrote under the same name with the higher version.
    private static func named(_ key: String, _ version: NSNumber) -> [String: Any] {
        [HKMetadataKeySyncIdentifier: key, HKMetadataKeySyncVersion: version]
    }

    private static func version() -> NSNumber { NSNumber(value: Int64(Date().timeIntervalSince1970 * 1000)) }
}
