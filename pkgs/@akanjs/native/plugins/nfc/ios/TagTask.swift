// One readTag or writeTag, without a reader: the same steps as android/TagTask.kt and test/tagTask.ts.
// test/vectors/task.json runs over all three (scripts/nfc-vectors.ts).

import Foundation

struct TagFailure: Equatable {
    enum Code: String {
        case cancelled = "CANCELLED"
        case failed = "INTERNAL"
        case notFound = "NOT_FOUND"
        case timeout = "TIMEOUT"
    }

    let code: Code
    let message: String
    var reason: String?

    static let closed = TagFailure(code: .cancelled, message: "closed before a tag was found")
    static let late = TagFailure(code: .timeout, message: "no tag within 60 seconds")
    static let off = TagFailure(code: .notFound, message: "NFC is switched off", reason: "off")
    static let notNdef = TagFailure(code: .notFound, message: "the tag takes no NDEF data", reason: "notNdef")
    static let readOnly = TagFailure(code: .notFound, message: "the tag is read-only", reason: "readOnly")
    static func tooSmall(_ capacity: Int, _ needed: Int) -> TagFailure {
        TagFailure(code: .notFound, message: "the tag holds \(capacity) bytes, and the records need \(needed)", reason: "tooSmall")
    }
}

/// blank: no NDEF on it yet, and it can be formatted. Core NFC formats none, and so tells of none.
enum TagForm: String {
    case none, blank, readOnly, writable
}

/// What a task asks of the reader. Each request ends with the call to the task named beside it, or with `lost`.
@MainActor
protocol TagDriver: AnyObject {
    /// `found`, for a tag that comes from now on.
    func again()
    /// `opened`.
    func open()
    /// `moved`, once the records are read.
    func read()
    /// `moved`, once the records are written.
    func write()
    /// Ends the reader and answers the page, once.
    func done(_ failure: TagFailure?)
}

@MainActor
final class TagTask {
    private enum Phase { case looking, opening, moving, over }

    weak var driver: (any TagDriver)?
    /// The bytes to write, nil to read.
    private let needed: Int?
    private var phase = Phase.looking
    private var isNextThere = false

    init(needed: Int?) { self.needed = needed }

    func found(_ count: Int) {
        if phase != .looking {
            isNextThere = count == 1
        } else if count == 1 {
            open()
        } else {
            driver?.again()
        }
    }

    func opened(_ form: TagForm, _ capacity: Int) {
        guard phase == .opening else { return }
        if form == .none { return ended(.notNdef) }
        guard let needed else {
            if form == .blank { return ended(nil) }
            phase = .moving
            driver?.read()
            return
        }
        if form == .readOnly { return ended(.readOnly) }
        if form == .writable, capacity < needed { return ended(.tooSmall(capacity, needed)) }
        phase = .moving
        driver?.write()
    }

    func moved() {
        if phase == .moving { ended(nil) }
    }

    /// The tag went away too early: the person holds it to the phone once more.
    func lost() {
        guard phase == .opening || phase == .moving else { return }
        if isNextThere { return open() }
        phase = .looking
        driver?.again()
    }

    func ended(_ failure: TagFailure?) {
        guard phase != .over else { return }
        phase = .over
        driver?.done(failure)
    }

    private func open() {
        phase = .opening
        isNextThere = false
        driver?.open()
    }
}
