import CoreBluetooth
import UIKit

/// One device the app stays connected to, and what it has to say.
@MainActor
final class KeptConnection: KeptReader {
    /// `subscribe`: what is asked of it, "service characteristic"; `names`: all that its waiting values may be of.
    struct Record: Codable {
        let id: String
        var name: String?
        var title: String
        var subscribe: [String]
        var names: [String]
        /// The app let go of it, and its last values wait.
        var ended = false
    }

    private static let soon = 10_000

    private(set) var record: Record
    private let values: KeptValues
    private lazy var reports = KeptReports(values, reader: self)
    private var peripheral: CBPeripheral?
    private var session: BluetoothSession?
    private var timer: Timer?
    private var awake = UIBackgroundTaskIdentifier.invalid

    init(_ record: Record, folder: URL) {
        self.record = record
        values = KeptValues(folder.appendingPathComponent("\(record.id).csv"))
    }

    var id: String { record.id }
    var isEnded: Bool { record.ended }
    var isOpen: Bool { session != nil }
    var waiting: Int { reports.waiting }
    var kept: BluetoothBackgroundKeptDevice {
        BluetoothBackgroundKeptDevice(id: id, name: record.name, title: record.title, connected: reports.connected)
    }

    func keep(_ title: String, _ subscribe: [String]) {
        if isEnded || Set(subscribe) != Set(record.subscribe) { shut() }
        let names = waiting == 0 ? [] : record.names
        record = Record(id: id, name: record.name, title: title, subscribe: subscribe, names: names + subscribe.filter { !names.contains($0) })
    }

    // MARK: the device

    /// `restored`: the system started the app with it.
    func open(_ peripheral: CBPeripheral, central: CBCentralManager, restored: Bool = false) {
        guard session == nil, !isEnded else { return }
        let next = BluetoothSession(peripheral, central: central, reconnect: true, onConnection: { [weak self] in self?.turned($0) },
                                    onValues: { [weak self] in self?.heard($0) }, onEnd: {})
        self.peripheral = peripheral
        session = next
        if restored { next.restore() }
        for key in record.subscribe { next.link.subscribed(key) }
        next.link.resume(radio: central.state == .poweredOn)
    }

    private func shut() {
        session?.link.close()
        session = nil
    }

    func radio(_ on: Bool) { session?.link.radio(on) }

    func didConnect() { session?.didConnect() }
    func didFailToConnect(_ error: (any Error)?) { session?.didFailToConnect(error) }
    func didDisconnect(_ error: (any Error)?) { session?.didDisconnect(error) }

    private func turned(_ event: BluetoothConnectionEvent) {
        if event.state == .connected, let name = peripheral?.name, name != record.name {
            record.name = name
            DeviceKeeper.shared.save()
        }
        reports.turned(event.state == .connected)
    }

    private func heard(_ event: BluetoothValuesEvent) {
        for value in event.values {
            guard let of = record.names.firstIndex(of: "\(value.service) \(value.characteristic)") else { continue }
            reports.heard(KeptValue(at: Int(Date().timeIntervalSince1970 * 1000), of: of, value: value.value))
        }
    }

    // MARK: what it has to say

    func begin() { reports.begin() }

    func greet(_ then: @escaping @MainActor (Int) -> Void) { reports.greet(then) }

    func tell(_ then: @escaping @MainActor (Int) -> Void) { reports.tell(then) }

    func end(_ then: @escaping @MainActor (Int) -> Void) {
        record.ended = true
        shut()
        reports.turned(false)
        reports.tell(then)
    }

    func forget() {
        record.ended = true
        shut()
        reports.forget()
    }

    private static let began = ContinuousClock.now
    var now: Int { Int(Self.began.duration(to: .now) / .milliseconds(1)) }
    var isWatching: Bool { DeviceKeeper.shared.front != nil }

    func show(_ report: KeptReport) { DeviceKeeper.shared.front?(event(report)) }

    func give(_ report: KeptReport, _ answer: @escaping @MainActor (Bool) -> Void) -> Bool {
        guard let page = AkanNativeBackground.pageFor(DeviceKeeper.kind) else { return false }
        page.run(AkanNativeBackgroundWork(kind: DeviceKeeper.kind, data: event(report).akanNativeJSON)) { [self] outcome in
            withExtendedLifetime(self) { answer(outcome != .failed) }
        }
        return true
    }

    func wake(_ ms: Int?) {
        timer?.invalidate()
        timer = nil
        guard let ms else { return rest() }
        timer = Timer.scheduledTimer(withTimeInterval: Double(ms) / 1000, repeats: false) { [weak self] _ in
            MainActor.assumeIsolated { self?.reports.look() }
        }
        // A value gives the app ten seconds, and it may be the last one for hours. A failed report waits longer than iOS does.
        if ms <= Self.soon, awake == .invalid {
            awake = UIApplication.shared.beginBackgroundTask(withName: "akan.device") { [weak self] in MainActor.assumeIsolated { self?.rest() } }
        }
    }

    private func rest() {
        guard awake != .invalid else { return }
        let id = awake
        awake = .invalid
        UIApplication.shared.endBackgroundTask(id)
    }

    private func event(_ report: KeptReport) -> BluetoothBackgroundDeviceEvent {
        let values = report.values.compactMap { value -> BluetoothBackgroundDeviceEventValuesItem? in
            guard record.names.indices.contains(value.of) else { return nil }
            let name = record.names[value.of].components(separatedBy: " ")
            return BluetoothBackgroundDeviceEventValuesItem(service: name[0], characteristic: name[1], value: value.value, at: Double(value.at))
        }
        return BluetoothBackgroundDeviceEvent(id: id, name: record.name, connected: report.connected, values: values, lost: Double(report.lost))
    }
}
