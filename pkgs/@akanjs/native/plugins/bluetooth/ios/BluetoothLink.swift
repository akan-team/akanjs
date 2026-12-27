// The life of one connection, without a radio: the same machine as src/link.ts and android/BluetoothLink.kt.
// test/vectors/link.json runs over all three (scripts/bluetooth-vectors.ts).

import Foundation

struct BluetoothFailure: Equatable {
    enum Code: String {
        case cancelled = "CANCELLED"
        case failed = "INTERNAL"
        case notFound = "NOT_FOUND"
        case permissionDenied = "PERMISSION_DENIED"
    }

    let code: Code
    let message: String

    static let off = BluetoothFailure(code: .notFound, message: "Bluetooth is off")
    static let noAnswer = BluetoothFailure(code: .notFound, message: "the device did not answer")
    static let closed = BluetoothFailure(code: .cancelled, message: "disconnected before the device answered")
}

enum BluetoothLinkState: String {
    case connected, reconnecting, disconnected
}

/// What a link asks of the radio. Each request ends with the call to the link named beside it, or with `lost`.
@MainActor
protocol BluetoothLinkDriver: AnyObject {
    var link: BluetoothLink { get }
    /// `opened`. Lets go of an earlier attempt first. `again`: the device was connected before.
    func open(again: Bool)
    /// `prepared`, once the services are known.
    func prepare()
    /// `notified`, also where the device has it no more: the new services tell the app.
    func notify(_ key: String)
    /// `waited`, unless `shut` comes first.
    func waitFor(_ ms: Int)
    /// Ends the connection and whatever still runs.
    func shut()
    /// The answer to the app's connect, once. What happens later goes to `tell`.
    func answer(_ failure: BluetoothFailure?)
    func tell(_ state: BluetoothLinkState)
}

@MainActor
final class BluetoothLink {
    private enum Phase { case new, opening, preparing, restoring, connected, waiting, parked, closed }

    private static let firstWait = 500
    private static let longestWait = 30_000

    weak var driver: (any BluetoothLinkDriver)?
    private(set) var reconnects: Bool
    private var phase = Phase.new
    private var wanted: [String] = []
    private var missing: [String] = []
    private var failures = 0
    private var failure: BluetoothFailure?
    private var answered = false
    private var up = false
    private var radio = true

    init(reconnect: Bool) { reconnects = reconnect }

    var connected: Bool { phase == .connected }

    /// Whether other services than before would be news.
    var hasServices: Bool { phase == .restoring || phase == .connected }

    func start() { open() }

    /// In place of `start`, for a device the app keeps: it is waited for as long as it takes. `radio`: Bluetooth is on.
    func resume(radio: Bool) {
        answered = true
        self.radio = radio
        open()
    }

    /// A second connect of the same device that wants it to come back.
    func keep() { reconnects = true }

    func subscribed(_ key: String) { if !wanted.contains(key) { wanted.append(key) } }

    func unsubscribed(_ key: String) { wanted.removeAll { $0 == key } }

    func opened() {
        guard phase == .opening else { return }
        phase = .preparing
        driver?.prepare()
    }

    func prepared() {
        guard phase == .preparing else { return }
        missing = wanted
        restore()
    }

    func notified() {
        guard phase == .restoring else { return }
        missing.removeFirst()
        restore()
    }

    /// The device has other services than before, on the same connection.
    func changed() {
        guard hasServices else { return }
        phase = .preparing
        driver?.prepare()
    }

    func lost(_ failure: BluetoothFailure) {
        guard [.opening, .preparing, .restoring, .connected].contains(phase) else { return }
        if answered, !reconnects {
            refused(failure)
        } else if up {
            down()
            open()
        } else {
            self.failure = failure
            phase = .waiting
            let ms = min(Self.firstWait << min(failures, 6), Self.longestWait)
            failures += 1
            driver?.waitFor(ms)
        }
    }

    func waited() { if phase == .waiting { open() } }

    /// The time for the first connection is over.
    func late() { if !answered { refused(failure ?? .noAnswer) } }

    /// Ends for a reason that trying again does not change.
    func refused(_ failure: BluetoothFailure) {
        guard phase != .closed else { return }
        phase = .closed
        driver?.shut()
        if answered { driver?.tell(.disconnected) } else { answer(failure) }
    }

    func radio(_ on: Bool) {
        guard radio != on, phase != .closed else { return }
        radio = on
        if on {
            if phase == .parked { open() }
        } else if !answered || !reconnects {
            refused(.off)
        } else {
            if up { down() }
            phase = .parked
            driver?.shut()
        }
    }

    /// The app is done with the device, or its page left.
    func close() {
        guard phase != .closed else { return }
        phase = .closed
        driver?.shut()
        if !answered { answer(.closed) }
    }

    private func open() {
        phase = radio ? .opening : .parked
        if radio { driver?.open(again: answered) }
    }

    private func down() {
        up = false
        driver?.tell(.reconnecting)
    }

    private func restore() {
        if let next = missing.first {
            phase = .restoring
            driver?.notify(next)
            return
        }
        phase = .connected
        failures = 0
        up = true
        if answered { driver?.tell(.connected) } else { answer(nil) }
    }

    private func answer(_ failure: BluetoothFailure?) {
        answered = true
        driver?.answer(failure)
    }
}

enum BluetoothPieces {
    /// The longest value a characteristic holds (Bluetooth Core, Vol 3 Part F 3.2.9): a longer one takes several writes.
    static let longest = 512

    /// Where a value is cut for each write. An empty value is one empty write.
    static func cut(_ length: Int, _ size: Int) -> [Range<Int>] {
        length == 0 ? [0 ..< 0] : stride(from: 0, to: length, by: size).map { $0 ..< min($0 + size, length) }
    }
}
