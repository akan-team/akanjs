// The scan and the connections of a page, without a radio: the same as android/BluetoothHub.kt, over the same steps of
// test/vectors/link.json.

import Foundation

@MainActor
protocol BluetoothScanner: AnyObject {
    /// `services` empty: every device. A second start changes what the running scan looks for.
    func startScan(_ services: [String])
    func stopScan()
}

@MainActor
final class BluetoothHub<Session: BluetoothLinkDriver> {
    weak var scanner: (any BluetoothScanner)?
    private(set) var on = true
    private var scan: [String]?
    private var sessions: [(id: String, session: Session)] = []

    var isEmpty: Bool { scan == nil && sessions.isEmpty }

    func scan(_ services: [String]) {
        guard scan != services else { return }
        scan = services
        if on { scanner?.startScan(services) }
    }

    func still() {
        guard scan != nil else { return }
        scan = nil
        scanner?.stopScan()
    }

    func session(_ id: String) -> Session? { sessions.first { $0.id == id }?.session }

    func open(_ id: String, _ session: Session) {
        sessions.append((id, session))
        session.link.start()
    }

    /// A connection that ended by itself.
    func ended(_ id: String) { sessions.removeAll { $0.id == id } }

    func disconnect(_ id: String) {
        let session = session(id)
        ended(id)
        session?.link.close()
    }

    func radio(_ on: Bool) {
        guard self.on != on else { return }
        self.on = on
        if on, let scan { scanner?.startScan(scan) }
        for (_, session) in sessions { session.link.radio(on) }
    }

    /// The page is gone, and what it scanned for and connected to with it.
    func leave() {
        still()
        let left = sessions
        sessions = []
        for (_, session) in left { session.link.close() }
    }
}

/// The devices a scan hears, the first found first.
struct BluetoothFinds {
    struct Found: Equatable {
        let id: String
        var name: String?
        var rssi: Double?
        var services: [String]
        var heard: Double
    }

    /// Devices announce themselves at least every 10.24 seconds, so one that is silent this long is gone.
    static let kept = 30_000.0

    private(set) var list: [Found] = []

    /// One advertisement; name, strength and services may come in separate ones.
    mutating func heard(_ id: String, name: String?, rssi: Double?, services: [String], at now: Double) {
        let index = list.firstIndex { $0.id == id } ?? list.endIndex
        if index == list.endIndex { list.append(Found(id: id, services: [], heard: now)) }
        list[index].name = name ?? list[index].name
        list[index].rssi = rssi ?? list[index].rssi
        list[index].services += services.filter { !list[index].services.contains($0) }
        list[index].heard = now
    }

    /// Whether one left the list.
    mutating func forget(at now: Double) -> Bool {
        let before = list.count
        list.removeAll { now - $0.heard > Self.kept }
        return list.count != before
    }
}
