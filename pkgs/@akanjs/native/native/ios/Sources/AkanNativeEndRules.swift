// The twin of packages/core/src/endRules.ts; packages/core/vectors/ends.json runs against both (AkanNativeVectors).
import Foundation

/// endRules.ts EndKind.
enum AkanNativeEndKind: String, Sendable {
    case crash, hang, memory, start, page, unclean
}

/// endRules.ts KeptEnd: a run that ended badly, what it ran, and whether a page has sent it.
struct AkanNativeEnd: Equatable, Sendable {
    var kind: AkanNativeEndKind
    var name: String
    var stack: String
    var version: String
    var build: String
    var bundle: String?
    var at: Int64
    var count = 1
    var sentAt: Int64?

    func same(as other: AkanNativeEnd) -> Bool {
        kind == other.kind && name == other.name && stack == other.stack && version == other.version && build == other.build && bundle == other.bundle
    }

    var json: [String: Any] {
        [
            "kind": kind.rawValue, "name": name, "stack": stack, "version": version, "build": build, "bundle": bundle ?? NSNull(),
            "at": NSNumber(value: at), "count": count, "sentAt": sentAt.map { NSNumber(value: $0) } ?? NSNull(),
        ]
    }

    static func from(_ o: [String: Any]) -> AkanNativeEnd? {
        guard let kind = (o["kind"] as? String).flatMap(AkanNativeEndKind.init(rawValue:)), let at = o["at"] as? NSNumber else { return nil }
        let text = { (key: String) in o[key] as? String ?? "" }
        return AkanNativeEnd(
            kind: kind, name: text("name"), stack: text("stack"), version: text("version"), build: text("build"), bundle: o["bundle"] as? String,
            at: at.int64Value, count: (o["count"] as? NSNumber)?.intValue ?? 0, sentAt: (o["sentAt"] as? NSNumber)?.int64Value
        )
    }
}

enum AkanNativeEndRules {
    static let kept = 5
    static let keptForMs: Int64 = 14 * 86_400_000
    static let repeatMs: Int64 = 86_400_000
    static let stackLimit = 3_500

    /// endRules.ts endStack: the lines that fit whole.
    static func stack(_ stack: String) -> String {
        let units = Array(stack.utf16)
        guard units.count > stackLimit else { return stack }
        return String(decoding: units[..<(units[...stackLimit].lastIndex(of: 10) ?? stackLimit)], as: UTF16.self)
    }

    /// endRules.ts noteEnd: the same end again is one entry that counts.
    static func note(_ ends: [AkanNativeEnd], _ end: AkanNativeEnd) -> [AkanNativeEnd] {
        var next = end
        next.stack = stack(end.stack)
        next.count = 1
        next.sentAt = nil
        if let known = ends.first(where: { $0.same(as: next) }) {
            next.at = max(known.at, end.at)
            next.count = known.count + 1
            next.sentAt = known.sentAt
        }
        let all = ends.filter { !$0.same(as: next) } + [next]
        // By place too: Swift's sort keeps no order between equals, as the others' do.
        return Array(all.enumerated().sorted { ($0.element.at, $0.offset) < ($1.element.at, $1.offset) }.map(\.element).suffix(kept))
    }

    /// endRules.ts endsToSend.
    static func toSend(_ ends: [AkanNativeEnd], now: Int64) -> [AkanNativeEnd] {
        ends.filter { end in
            guard end.count > 0, now - end.at < keptForMs else { return false }
            guard let sentAt = end.sentAt else { return true }
            return sentAt > now || now - sentAt >= repeatMs
        }
    }

    /// endRules.ts endsSent.
    static func sent(_ ends: [AkanNativeEnd], at: [Int64], now: Int64) -> [AkanNativeEnd] {
        ends.map { end in
            guard at.contains(end.at) else { return end }
            var end = end
            end.count = 0
            end.sentAt = now
            return end
        }
    }
}

/// What of a crash report is kept: the exception, and the crashed thread's frames as image, offset and image id, which
/// `atos -offset` reads with the release's dSYM.
enum AkanNativeEndTraces {
    private static let frames = 30

    /// MXCallStackTree.jsonRepresentation(): the first root frame ran last, and its subFrames are its callers.
    static func callStack(_ json: Data) -> String {
        let root = (try? JSONSerialization.jsonObject(with: json)) as? [String: Any]
        let tree = root?["callStackTree"] as? [String: Any] ?? root
        let stacks = tree?["callStacks"] as? [[String: Any]] ?? []
        let crashed = stacks.first { $0["threadAttributed"] as? Bool == true } ?? stacks.first
        var frame = (crashed?["callStackRootFrames"] as? [[String: Any]])?.first
        var lines: [String] = []
        while let f = frame, lines.count < frames {
            let offset = (f["offsetIntoBinaryTextSegment"] as? NSNumber)?.uint64Value ?? 0
            // Code in no binary is at another address in every run.
            lines.append((f["binaryName"] as? String).map { "at \($0) + 0x\(String(offset, radix: 16)) (\(f["binaryUUID"] as? String ?? "?"))" } ?? "at ?")
            frame = (f["subFrames"] as? [[String: Any]])?.first
        }
        return lines.joined(separator: "\n")
    }

    /// sys/exception_types.h and sys/signal.h, those a crash report names.
    static func name(exception: Int?, signal: Int?) -> String {
        let types = [1: "EXC_BAD_ACCESS", 2: "EXC_BAD_INSTRUCTION", 3: "EXC_ARITHMETIC", 5: "EXC_SOFTWARE", 6: "EXC_BREAKPOINT", 10: "EXC_CRASH", 11: "EXC_RESOURCE", 12: "EXC_GUARD"]
        let signals = [4: "SIGILL", 5: "SIGTRAP", 6: "SIGABRT", 8: "SIGFPE", 9: "SIGKILL", 10: "SIGBUS", 11: "SIGSEGV", 12: "SIGSYS", 13: "SIGPIPE"]
        let type = exception.map { types[$0] ?? "EXC_\($0)" }
        let ended = signal.map { signals[$0] ?? "signal \($0)" }
        return type.map { t in ended.map { "\(t) (\($0))" } ?? t } ?? ended ?? "Crash"
    }

    /// "Namespace SPRINGBOARD, Code 0x8badf00d" of a termination reason; what follows may name times and files.
    static func reason(_ text: String?) -> String? {
        text?.range(of: "^Namespace [A-Za-z0-9_ ]+, Code (0x[0-9a-fA-F]+|[0-9]+)", options: .regularExpression).map { "(\(text![$0]))" }
    }
}
