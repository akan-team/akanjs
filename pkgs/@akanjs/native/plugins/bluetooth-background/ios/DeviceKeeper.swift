import CoreBluetooth
import UIKit

/// The devices the app stays connected to while nobody looks at it. The system keeps the requests of a central with a
/// name, also when the app is not in memory, and starts it when a device connects or sends something; the central made
/// anew under the same name gets them back. Not after the person swiped the app away or turned Bluetooth off:
/// https://developer.apple.com/library/archive/qa/qa1962/_index.html
@MainActor
final class DeviceKeeper: NSObject, @preconcurrency CBCentralManagerDelegate, AccountKeeper {
    static let shared = DeviceKeeper()
    static let kind = "device"
    private static let central = "akan-native.devices"

    /// The page on the screen, while it listens.
    var onDevice: ((BluetoothBackgroundDeviceEvent) -> Void)?
    var front: ((BluetoothBackgroundDeviceEvent) -> Void)? { UIApplication.shared.applicationState == .background ? nil : onDevice }

    private let folder = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("akan-native-devices", isDirectory: true)
    private var list: URL { folder.appendingPathComponent("devices.json") }
    private var devices: [KeptConnection] = []
    private var isRead = false
    private var central: CBCentralManager?
    private var waiting: [(CBManagerState) -> Void] = []
    /// Of a device the app does not know any more, with a request that the system kept.
    private var strays: [CBPeripheral] = []

    override private init() {
        super.init()
        AccountOwner.keeps(self)
    }

    /// At launch, before the system tells why it started the app, and when a page comes.
    func resume() {
        read()
        if devices.contains(where: { !$0.isEnded }), BluetoothPlugin.hasRadio, CBManager.authorization == .allowedAlways { _ = manager() }
    }

    /// The list and the values are in a folder no backup takes: a device's id means nothing to another phone.
    private func read() {
        if isRead { return }
        do {
            let records = try JSONDecoder().decode([KeptConnection.Record].self, from: Data(contentsOf: list))
            devices = records.map { KeptConnection($0, folder: folder) }.filter { !$0.isEnded || $0.waiting > 0 }
            isRead = true
            for device in devices { device.begin() }
        } catch {
            // Not one that is there and cannot be read: the phone was not unlocked since its start.
            isRead = (error as? CocoaError)?.code == .fileReadNoSuchFile || error is DecodingError
        }
    }

    func save() {
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            // Written while the phone is locked.
            try FileManager.default.setAttributes([.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication], ofItemAtPath: folder.path)
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            var excluded = folder
            try excluded.setResourceValues(values)
            try JSONEncoder().encode(devices.map(\.record)).write(to: list, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        } catch { // the disk is full
            AkanNativeLog.info("bluetooth: the kept devices were not written: \(error.localizedDescription)")
        }
    }

    // MARK: the central

    private func manager() -> CBCentralManager {
        let manager = central ?? CBCentralManager(delegate: self, queue: nil, options: [
            CBCentralManagerOptionShowPowerAlertKey: false, CBCentralManagerOptionRestoreIdentifierKey: Self.central,
        ])
        central = manager
        return manager
    }

    /// Asks the person when nobody did, and goes on once the system knows the state.
    func settled(_ go: @escaping (CBManagerState) -> Void) {
        guard BluetoothPlugin.hasRadio else { return go(.unsupported) }
        let state = manager().state
        if Self.isKnown(state) { go(state) } else { waiting.append(go) }
    }

    private static func isKnown(_ state: CBManagerState) -> Bool {
        state != .unknown && state != .resetting && CBManager.authorization != .notDetermined
    }

    func centralManager(_ central: CBCentralManager, willRestoreState dict: [String: Any]) {
        for peripheral in dict[CBCentralManagerRestoredStatePeripheralsKey] as? [CBPeripheral] ?? [] {
            if let device = device(peripheral), !device.isEnded { device.open(peripheral, central: central, restored: true) } else { strays.append(peripheral) }
        }
    }

    func centralManagerDidUpdateState(_ central: CBCentralManager) {
        for device in devices { device.radio(central.state == .poweredOn) }
        if central.state == .poweredOn {
            for stray in strays { central.cancelPeripheralConnection(stray) }
            strays = []
            for device in devices where !device.isOpen { open(device, central) }
        }
        guard Self.isKnown(central.state) else { return }
        let calls = waiting
        waiting = []
        for call in calls { call(central.state) }
    }

    private func open(_ device: KeptConnection, _ central: CBCentralManager) {
        if let peripheral = peripheral(device.id) { device.open(peripheral, central: central) }
    }

    private func peripheral(_ id: String) -> CBPeripheral? {
        UUID(uuidString: id).flatMap { central?.retrievePeripherals(withIdentifiers: [$0]).first }
    }

    private func device(_ peripheral: CBPeripheral) -> KeptConnection? {
        devices.first { $0.id == peripheral.identifier.uuidString }
    }

    func centralManager(_ central: CBCentralManager, didConnect peripheral: CBPeripheral) { device(peripheral)?.didConnect() }

    func centralManager(_ central: CBCentralManager, didFailToConnect peripheral: CBPeripheral, error: (any Error)?) {
        device(peripheral)?.didFailToConnect(error)
    }

    func centralManager(_ central: CBCentralManager, didDisconnectPeripheral peripheral: CBPeripheral, error: (any Error)?) {
        device(peripheral)?.didDisconnect(error)
    }

    func centralManager(_ central: CBCentralManager, didDisconnectPeripheral peripheral: CBPeripheral,
                        timestamp: CFAbsoluteTime, isReconnecting: Bool, error: (any Error)?)
    {
        device(peripheral)?.didDisconnect(error)
    }

    // MARK: the page

    var kept: [BluetoothBackgroundKeptDevice] { devices.filter { !$0.isEnded }.map(\.kept) }

    /// false: this phone does not know the device. While Bluetooth is off nobody can say.
    func keep(_ id: String, _ title: String, _ subscribe: [String]) -> Bool {
        guard let central, central.state != .poweredOn || peripheral(id) != nil else { return false }
        let known = devices.first { $0.id == id }
        let device = known ?? KeptConnection(.init(id: id, name: nil, title: title, subscribe: [], names: []), folder: folder)
        if known == nil { devices.append(device) }
        device.keep(title, subscribe)
        save()
        if central.state == .poweredOn { open(device, central) }
        return true
    }

    func release(_ id: String) {
        guard let device = devices.first(where: { $0.id == id && !$0.isEnded }) else { return }
        device.end { [self] _ in settled(device) }
        save()
    }

    private func settled(_ device: KeptConnection) {
        guard device.isEnded, device.waiting == 0, let index = devices.firstIndex(where: { $0 === device }) else { return }
        devices.remove(at: index)
        save()
    }

    func greet() {
        guard front != nil else { return }
        for device in devices {
            if device.isEnded, device.waiting == 0 { settled(device) } else { device.greet { [self] _ in settled(device) } }
        }
    }

    // MARK: the account

    func left(_ answer: @escaping @MainActor ([String: Int]) -> Void) {
        let asked = devices
        guard !asked.isEmpty, AkanNativeBackground.pageFor(Self.kind) != nil else { return answer([:]) }
        var open = asked.count
        var count = 0
        for device in asked {
            device.tell { left in
                count += left
                open -= 1
                if open == 0 { answer([Self.kind: count]) }
            }
        }
    }

    func forget() {
        let gone = devices
        devices = []
        for device in gone { device.forget() }
        try? FileManager.default.removeItem(at: folder)
    }
}
