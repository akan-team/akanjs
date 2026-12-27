import Foundation

/// What a kept device has to say. `lost`: how many older values were dropped before these.
struct KeptReport {
    let connected: Bool
    let values: [KeptValue]
    let lost: Int
}

/// Where the reports go, and the clock.
@MainActor
protocol KeptReader: AnyObject {
    /// Milliseconds.
    var now: Int { get }
    /// Whether a page on the screen listens.
    var isWatching: Bool { get }
    /// To that page.
    func show(_ report: KeptReport)
    /// To the handler of background.ts, which answers whether it took it. false: there is none.
    func give(_ report: KeptReport, _ answer: @escaping @MainActor (Bool) -> Void) -> Bool
    /// Calls `KeptReports.look` then, in place of an earlier time; nil: nothing is due.
    func wake(_ ms: Int?)
}

/// When what a device says goes on, and to whom: to the page on the screen at once, else to the handler, which gets a
/// burst as one report and a steady stream once a minute. What neither takes stays in `values`. The same as
/// android/KeptReports.kt, over the same steps of test/vectors/reports.json (scripts/bluetooth-background-vectors.ts).
@MainActor
final class KeptReports {
    private static let atOnce = 500
    private static let gather = 5_000
    private static let quiet = 10_000
    private static let every = 60_000

    private let values: KeptValues
    private unowned let reader: any KeptReader
    private(set) var connected = false
    /// The first and the last thing that happened since the last report.
    private var first: Int?
    private var last = 0
    private var gone = false
    private var failures = 0
    private var givenAt = -KeptReports.every
    /// How many reports in a row went less than a minute after the one before.
    private var early = 0
    private var giving = false
    /// Somebody asked while a report was on its way, which is without the newest then.
    private var again = false
    private var asked: [@MainActor (Int) -> Void] = []

    init(_ values: KeptValues, reader: any KeptReader) { (self.values, self.reader) = (values, reader) }

    var waiting: Int { values.count }

    /// Those of an earlier start of the app.
    func begin() { if values.count > 0 { came() } }

    func heard(_ value: KeptValue) {
        if reader.isWatching, !giving, values.count == 0, values.lost == 0 {
            return reader.show(KeptReport(connected: connected, values: [value], lost: 0))
        }
        values.add(value)
        gone = false
        came()
    }

    func turned(_ connected: Bool) {
        if self.connected == connected { return }
        self.connected = connected
        gone = !connected
        came()
    }

    private func came() {
        first = first ?? reader.now
        last = reader.now
        if reader.isWatching { tell() } else { look() }
    }

    func look() {
        if giving { return }
        guard let due else { return reader.wake(nil) }
        if due <= reader.now { tell() } else { reader.wake(due - reader.now) }
    }

    private var due: Int? {
        guard let first else { return nil }
        if failures > 0 { return givenAt + Self.every << min(failures - 1, 5) }
        // A device that left has nothing to add; one at the edge of its reach comes and goes.
        if gone { return max(last, givenAt + min(Self.quiet << min(early, 3), Self.every)) }
        let next = max(first + Self.gather, givenAt + Self.every)
        return early == 0 ? min(last + Self.quiet, next) : next
    }

    /// For a page that comes: whether the device is there, and all that waited.
    func greet(_ then: (@MainActor (Int) -> Void)? = nil) {
        first = first ?? reader.now
        tell(then)
    }

    /// All there is, now. `then`: how many values nobody took.
    func tell(_ then: (@MainActor (Int) -> Void)? = nil) {
        if let then { asked.append(then) }
        if giving {
            again = again || then != nil
            return
        }
        let waits = first != nil || values.count > 0
        if waits, reader.isWatching { return show() }
        rest()
        if !waits { return over(0) }
        early = reader.now - givenAt < Self.every ? early + 1 : 0
        givenAt = reader.now
        let report = report()
        giving = true
        if reader.give(report, { [self] taken in given(taken, more: report.values.count == Self.atOnce) }) { return }
        giving = false
        values.refused()
        over(values.count)
    }

    private func show() {
        repeat { reader.show(report()) } while values.taken() && values.count > 0
        failures = 0
        rest()
        over(0)
    }

    private func rest() {
        first = nil
        gone = false
        reader.wake(nil)
    }

    private func report() -> KeptReport {
        let lost = values.lost
        return KeptReport(connected: connected, values: values.give(Self.atOnce), lost: lost)
    }

    private func given(_ taken: Bool, more: Bool) {
        giving = false
        let cleared = taken && values.taken()
        if taken {
            failures = 0
        } else {
            values.refused()
            failures += 1
            first = first ?? reader.now
        }
        let asks = again
        again = false
        if reader.isWatching || cleared && (more || asks) { return tell() }
        over(taken ? 0 : values.count)
        look()
    }

    private func over(_ left: Int) {
        let waiting = asked
        asked = []
        for then in waiting { then(left) }
    }

    /// They signed out.
    func forget() {
        values.clear()
        connected = false
        failures = 0
        rest()
        over(0)
    }
}
