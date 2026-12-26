import Foundation

/// The points of the last track, one line each in a file no backup takes.
@MainActor
final class TrackStore {
    private let file: URL
    private(set) var count: Int

    init() {
        let folder = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("akan-native-track", isDirectory: true)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        // Written while the phone is locked.
        try? FileManager.default.setAttributes([.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication], ofItemAtPath: folder.path)
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        var excluded = folder
        try? excluded.setResourceValues(values)
        file = folder.appendingPathComponent("points.csv")
        count = 0
        cutBack()
        count = lines().count
        // A phone set up from a backup has this number, and not the points: new ones would count as handed over.
        if handed > count { handed = count }
    }

    var since: Date? {
        let time = UserDefaults.standard.double(forKey: "akan-native.track.since")
        return time > 0 ? Date(timeIntervalSince1970: time) : nil
    }

    /// How many the background page has had.
    var handed: Int {
        get { UserDefaults.standard.integer(forKey: "akan-native.track.handed") }
        set { UserDefaults.standard.set(newValue, forKey: "akan-native.track.handed") }
    }

    func begin() {
        clear()
        UserDefaults.standard.set(Date().timeIntervalSince1970, forKey: "akan-native.track.since")
    }

    func clear() {
        try? FileManager.default.removeItem(at: file)
        count = 0
        for key in ["since", "handed"] { UserDefaults.standard.removeObject(forKey: "akan-native.track.\(key)") }
    }

    func add(_ p: TrackPoint) throws {
        let numbers: [Double?] = [p.timestamp, p.latitude, p.longitude, p.accuracy, p.altitude, p.altitudeAccuracy, p.heading, p.speed]
        let line = Data((numbers.map { $0.map { "\($0)" } ?? "" }.joined(separator: ",") + "\n").utf8)
        if let handle = try? FileHandle(forWritingTo: file) {
            defer { try? handle.close() }
            let end = try handle.seekToEnd()
            do { try handle.write(contentsOf: line) } catch {
                try? handle.truncate(atOffset: end)
                throw error
            }
        } else {
            try line.write(to: file)
        }
        count += 1
    }

    func points(from: Int = 0, after: Double = 0, limit: Int) -> [TrackPoint] {
        Array(lines().dropFirst(from).lazy.compactMap(Self.read).filter { $0.timestamp > after }.prefix(limit))
    }

    private func lines() -> [Substring] {
        guard let text = try? String(contentsOf: file, encoding: .utf8) else { return [] }
        return text.split(separator: "\n")
    }

    /// Drops a line that a crash cut short: the next point would go on in it, and both were lost.
    private func cutBack() {
        guard let written = try? Data(contentsOf: file) else { return }
        let whole = written.lastIndex(of: UInt8(ascii: "\n")).map { $0 + 1 } ?? 0
        guard whole < written.count, let handle = try? FileHandle(forWritingTo: file) else { return }
        try? handle.truncate(atOffset: UInt64(whole))
        try? handle.close()
    }

    private static func read(_ line: Substring) -> TrackPoint? {
        let n = line.split(separator: ",", omittingEmptySubsequences: false).map { Double($0) }
        guard n.count == 8, let time = n[0], let latitude = n[1], let longitude = n[2], let accuracy = n[3] else { return nil }
        return TrackPoint(latitude: latitude, longitude: longitude, accuracy: accuracy, altitude: n[4], altitudeAccuracy: n[5], heading: n[6], speed: n[7], timestamp: time)
    }
}
