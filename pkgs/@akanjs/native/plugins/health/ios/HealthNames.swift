import HealthKit

/// The words of the plugin for what HealthKit counts in numbers. test/vectors/names.json holds it, and HealthNames.kt, to them.
enum HealthNames {
    /// The first kind is the one that is written.
    private static let activities: [(name: String, kinds: [HKWorkoutActivityType])] = [
        ("running", [.running]),
        ("walking", [.walking]),
        ("hiking", [.hiking]),
        ("cycling", [.cycling]),
        ("swimming", [.swimming]),
        ("rowing", [.rowing]),
        ("elliptical", [.elliptical]),
        ("stairs", [.stairs, .stairClimbing]),
        ("strength", [.traditionalStrengthTraining, .functionalStrengthTraining]),
        ("hiit", [.highIntensityIntervalTraining]),
        ("yoga", [.yoga]),
        ("pilates", [.pilates]),
        // 14 and 15 are the dances of iOS 13 and older, which Swift no longer names without a warning.
        ("dancing", [.cardioDance, .socialDance] + [14, 15].compactMap(HKWorkoutActivityType.init(rawValue:))),
        ("soccer", [.soccer]),
        ("basketball", [.basketball]),
        ("tennis", [.tennis]),
        ("badminton", [.badminton]),
        ("golf", [.golf]),
    ]

    static func activity(_ kind: HKWorkoutActivityType) -> String {
        activities.first { $0.kinds.contains(kind) }?.name ?? "other"
    }

    static func kind(_ activity: String) -> HKWorkoutActivityType {
        activities.first { $0.name == activity }?.kinds.first ?? .other
    }

    static func stage(_ value: Int) -> String {
        switch HKCategoryValueSleepAnalysis(rawValue: value) {
        case .inBed: "inBed"
        case .awake: "awake"
        case .asleepCore: "light"
        case .asleepDeep: "deep"
        case .asleepREM: "rem"
        default: "asleep"
        }
    }

    /// Where HealthKit keeps the distance of an activity, nil for one the plugin takes none for.
    static func distance(_ activity: String) -> HKQuantityTypeIdentifier? {
        switch activity {
        case "running", "walking", "hiking": .distanceWalkingRunning
        case "cycling": .distanceCycling
        case "swimming": .distanceSwimming
        default: nil
        }
    }
}
