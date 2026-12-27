import CoreBluetooth
import Foundation

/// Core Bluetooth. A CBCentralManager asks the person as soon as it is made, so it is made by the first scan or connect,
/// and by getState and the state event only once the person has answered.
final class BluetoothPlugin: NSObject, BluetoothPluginSpec, BluetoothScanner, @preconcurrency CBCentralManagerDelegate {
    static let id = "bluetooth"

    private static let usage = "NSBluetoothAlwaysUsageDescription"
    #if targetEnvironment(simulator)
        static let hasRadio = false
    #else
        static let hasRadio = true
    #endif
    private let events: BluetoothEvents
    private let hub = BluetoothHub<BluetoothSession>()
    private var central: CBCentralManager?
    private var waiting: [(CBManagerState) -> Void] = []
    /// Core Bluetooth keeps no device it found: one that nobody holds is gone.
    private var seen: [String: CBPeripheral] = [:]
    private var finds = BluetoothFinds()
    private var telling = false
    private var ticking: Timer?
    private var scans = 0

    init(context: AkanNativePluginContext) {
        events = BluetoothEvents(context)
        super.init()
        hub.scanner = self
    }

    // MARK: state

    func getState(_ reply: AkanNativeReply<BluetoothGetStateResult>) {
        guard Self.hasRadio else { return reply.resolve(BluetoothGetStateResult(state: .unsupported)) }
        switch CBManager.authorization {
        case .notDetermined: reply.resolve(BluetoothGetStateResult(state: .prompt))
        case .restricted, .denied: reply.resolve(BluetoothGetStateResult(state: .denied))
        default: settled(reply) { state in reply.resolve(BluetoothGetStateResult(state: Self.name(state))) }
        }
    }

    func startListening(_ event: String) {
        if event == "state", Self.hasRadio, CBManager.authorization == .allowedAlways, Self.hasUsage { _ = manager() }
    }

    private static func name(_ state: CBManagerState) -> BluetoothState {
        switch state {
        case .poweredOn: .on
        case .unauthorized: .denied
        case .unsupported: .unsupported
        default: .off
        }
    }

    /// Without the text the system ends the app at once.
    private static var hasUsage: Bool { Bundle.main.object(forInfoDictionaryKey: usage) != nil }

    private func manager() -> CBCentralManager {
        let manager = central ?? CBCentralManager(delegate: self, queue: nil, options: [CBCentralManagerOptionShowPowerAlertKey: false])
        central = manager
        return manager
    }

    private func isKnown(_ state: CBManagerState) -> Bool {
        state != .unknown && state != .resetting && CBManager.authorization != .notDetermined
    }

    /// Once the system knows the state, which it says a moment after the first question, or after the person's answer.
    private func settled<T>(_ reply: AkanNativeReply<T>, _ go: @escaping (CBManagerState) -> Void) {
        guard Self.hasRadio else { return go(.unsupported) }
        guard Self.hasUsage else { return reply.reject(.internalError, "Info.plist has no \(Self.usage)") }
        let state = manager().state
        if isKnown(state) { go(state) } else { waiting.append(go) }
    }

    /// The same for a call that needs Bluetooth; it is not made any more when its page has given up on it.
    private func allowed<T>(_ reply: AkanNativeReply<T>, _ go: @escaping () -> Void) {
        settled(reply) { state in
            switch state {
            case .unauthorized: reply.reject(.permissionDenied, "Bluetooth was refused")
            case .unsupported: reply.reject(.unsupported, "this device has no Bluetooth LE")
            default: if !reply.isCancelled { go() }
            }
        }
    }

    func centralManagerDidUpdateState(_ central: CBCentralManager) {
        let state = central.state
        hub.radio(state == .poweredOn)
        guard isKnown(state) else { return }
        events.state(BluetoothStateEvent(state: Self.name(state)))
        let calls = waiting
        waiting = []
        for call in calls { call(state) }
    }

    // MARK: scan

    func startScan(_ args: BluetoothStartScanArgs, _ reply: AkanNativeReply<Void>) {
        scans += 1
        let scan = scans
        allowed(reply) { [self] in
            if scan == scans { hub.scan(args.services) }
            reply.resolve()
        }
    }

    func stopScan(_ reply: AkanNativeReply<Void>) {
        scans += 1
        hub.still()
        reply.resolve()
    }

    func startScan(_ services: [String]) {
        let only = services.isEmpty ? nil : services.map { CBUUID(string: $0) }
        central?.scanForPeripherals(withServices: only, options: [CBCentralManagerScanOptionAllowDuplicatesKey: true])
        if ticking != nil { return }
        ticking = Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self else { return }
                if self.finds.forget(at: Self.now) { self.tell() }
            }
        }
    }

    func stopScan() {
        if central?.state == .poweredOn { central?.stopScan() }
        ticking?.invalidate()
        ticking = nil
        finds = BluetoothFinds()
    }

    private static let began = SuspendingClock.now
    private static var now: Double { began.duration(to: .now) / .milliseconds(1) }

    func centralManager(_ central: CBCentralManager, didDiscover peripheral: CBPeripheral, advertisementData: [String: Any], rssi RSSI: NSNumber) {
        let id = peripheral.identifier.uuidString
        let services = [CBAdvertisementDataServiceUUIDsKey, CBAdvertisementDataOverflowServiceUUIDsKey]
            .flatMap { advertisementData[$0] as? [CBUUID] ?? [] }
        seen[id] = peripheral
        finds.heard(id, name: advertisementData[CBAdvertisementDataLocalNameKey] as? String ?? peripheral.name,
                    rssi: RSSI.intValue == 127 ? nil : RSSI.doubleValue, // 127: the strength is not known
                    services: services.map(BluetoothSession.full), at: Self.now)
        tell()
    }

    /// Devices announce themselves many times a second: one list for those of a tenth of a second.
    private func tell() {
        if telling { return }
        telling = true
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) { [weak self] in
            MainActor.assumeIsolated {
                guard let self else { return }
                self.telling = false
                if self.ticking == nil { return }
                self.events.devices(BluetoothDevicesEvent(devices: self.finds.list.map {
                    BluetoothDevice(id: $0.id, name: $0.name, rssi: $0.rssi, services: $0.services)
                }))
            }
        }
    }

    // MARK: connections

    func connect(_ args: BluetoothConnectArgs, _ reply: AkanNativeReply<BluetoothConnectResult>) {
        allowed(reply) { [self] in
            if let session = hub.session(args.id) {
                if args.reconnect { session.link.keep() }
                return session.connect(reply)
            }
            guard hub.on, let central else { return reply.reject(BluetoothFailure.off) }
            let known = UUID(uuidString: args.id).flatMap { central.retrievePeripherals(withIdentifiers: [$0]).first }
            guard let peripheral = seen[args.id] ?? known else { return reply.reject(.notFound, "no device with this id was found on this phone") }
            let session = BluetoothSession(peripheral, central: central, reconnect: args.reconnect, onConnection: events.connection, onValues: events.values) { [hub] in hub.ended(args.id) }
            session.connect(reply)
            hub.open(args.id, session)
        }
    }

    func disconnect(_ args: BluetoothDisconnectArgs, _ reply: AkanNativeReply<Void>) {
        hub.disconnect(args.id)
        reply.resolve()
    }

    func documentEnded(_ document: String) {
        scans += 1
        hub.leave()
        seen = [:]
    }

    func read(_ args: BluetoothCharacteristicAddress, _ reply: AkanNativeReply<BluetoothReadResult>) {
        session(args.id, reply)?.read(args, reply)
    }

    func write(_ args: BluetoothWriteArgs, _ reply: AkanNativeReply<Void>) {
        session(args.id, reply)?.write(args, reply)
    }

    func subscribe(_ args: BluetoothCharacteristicAddress, _ reply: AkanNativeReply<Void>) {
        session(args.id, reply)?.subscribe(args, reply)
    }

    func unsubscribe(_ args: BluetoothCharacteristicAddress, _ reply: AkanNativeReply<Void>) {
        guard let session = hub.session(args.id) else { return reply.resolve() }
        session.unsubscribe(args, reply)
    }

    private func session<T>(_ id: String, _ reply: AkanNativeReply<T>) -> BluetoothSession? {
        let session = hub.session(id)
        if session == nil { reply.reject(.notFound, "the device is not connected") }
        return session
    }

    func centralManager(_ central: CBCentralManager, didConnect peripheral: CBPeripheral) {
        hub.session(peripheral.identifier.uuidString)?.didConnect()
    }

    func centralManager(_ central: CBCentralManager, didFailToConnect peripheral: CBPeripheral, error: (any Error)?) {
        hub.session(peripheral.identifier.uuidString)?.didFailToConnect(error)
    }

    func centralManager(_ central: CBCentralManager, didDisconnectPeripheral peripheral: CBPeripheral, error: (any Error)?) {
        hub.session(peripheral.identifier.uuidString)?.didDisconnect(error)
    }

    func centralManager(_ central: CBCentralManager, didDisconnectPeripheral peripheral: CBPeripheral,
                        timestamp: CFAbsoluteTime, isReconnecting: Bool, error: (any Error)?)
    {
        hub.session(peripheral.identifier.uuidString)?.didDisconnect(error)
    }
}
