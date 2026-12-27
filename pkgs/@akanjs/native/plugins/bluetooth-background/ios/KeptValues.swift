import Foundation

/// `of`: which of the device's characteristics, by its place in the list of them. `value`: base64.
struct KeptValue {
    let at: Int
    let of: Int
    let value: String
}

/// What a device sent and nobody had yet, the oldest first: `<at>,<of>,<value>` a line, after `-<lost>` once some were
/// dropped. A full file drops its oldest quarter. The same as android/KeptValues.kt, over the same steps of
/// test/vectors/reports.json (scripts/bluetooth-background-vectors.ts).
@MainActor
final class KeptValues {
    private let file: URL
    private let most: Int
    private(set) var count = 0
    /// Dropped since the last that were `taken`.
    private(set) var lost = 0
    private var size = 0
    /// On their way to somebody: this many lines at the start, and the number of lost ones told with them.
    private var given = 0
    private var givenLost = 0

    init(_ file: URL, most: Int = 1_000_000) {
        (self.file, self.most) = (file, most)
        let text = text()
        lost = text.hasPrefix("-") ? Int(text.dropFirst().prefix { $0 != "\n" }) ?? 0 : 0
        // A line that a crash or a full disk cut short: the next value would go on in it, and both were lost.
        if text.isEmpty || text.hasSuffix("\n") { counted(text) } else { write(Array(lines().dropLast())) }
    }

    private func text() -> String { (try? String(contentsOf: file, encoding: .utf8)) ?? "" }

    private func counted(_ text: String) {
        count = Self.lines(text).count
        size = text.utf8.count
    }

    private func lines() -> [Substring] { Self.lines(text()) }

    private static func lines(_ text: String) -> [Substring] { text.split(separator: "\n").filter { !$0.hasPrefix("-") } }

    func add(_ value: KeptValue) {
        let line = Data("\(value.at),\(value.of),\(value.value)\n".utf8)
        if size + line.count > most { makeRoom() }
        do {
            if let handle = try? FileHandle(forWritingTo: file) {
                defer { try? handle.close() }
                try handle.seekToEnd()
                try handle.write(contentsOf: line)
            } else {
                try line.write(to: file)
            }
            count += 1
            size += line.count
        } catch { // the disk is full
            lost += 1
            write(Array(lines().prefix(count)))
        }
    }

    private func makeRoom() {
        let lines = lines()
        var left = size
        var first = given
        while first < lines.count, left > most / 4 * 3 {
            left -= lines[first].utf8.count + 1
            first += 1
        }
        lost += first - given
        write(Array(lines.prefix(given) + lines.dropFirst(first)))
    }

    /// Puts them in the file's place at once. A full disk leaves the old file: its values come twice then.
    private func write(_ lines: [Substring]) {
        let all = (lost > 0 ? ["-\(lost)"] : []) + lines
        if all.isEmpty {
            try? FileManager.default.removeItem(at: file)
        } else {
            // Written while the phone is locked.
            try? Data((all.joined(separator: "\n") + "\n").utf8).write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        }
        counted(text())
    }

    /// The oldest, until they are `taken` or `refused`.
    func give(_ most: Int) -> [KeptValue] {
        let lines = count == 0 ? [] : lines().prefix(most)
        given = lines.count
        givenLost = lost
        return lines.compactMap(Self.read)
    }

    /// Whether they are gone: not from a full disk.
    func taken() -> Bool {
        let left = count - given
        lost -= givenLost
        if given > 0 || givenLost > 0 { write(Array(lines().dropFirst(given))) }
        refused()
        return count <= left
    }

    func refused() { (given, givenLost) = (0, 0) }

    func clear() {
        refused()
        lost = 0
        write([])
    }

    private static func read(_ line: Substring) -> KeptValue? {
        let parts = line.split(separator: ",", omittingEmptySubsequences: false)
        guard parts.count == 3, let at = Int(parts[0]), let of = Int(parts[1]) else { return nil }
        return KeptValue(at: at, of: of, value: String(parts[2]))
    }
}
