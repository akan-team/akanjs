import CoreBluetooth
import Foundation

/// One device on Core Bluetooth, driven by its link.
final class BluetoothSession: NSObject, BluetoothLinkDriver, @preconcurrency CBPeripheralDelegate {
    private struct Write {
        let characteristic: CBCharacteristic
        let bytes: Data
        let type: CBCharacteristicWriteType
        let reply: AkanNativeReply<Void>
        var cuts: ArraySlice<Range<Int>>
    }

    private static let firstConnection = 30
    private static let lost = BluetoothFailure(code: .notFound, message: "the connection was lost")

    let link: BluetoothLink
    private let id: String
    private let central: CBCentralManager
    private let onConnection: (BluetoothConnectionEvent) -> Void
    private let onValues: (BluetoothValuesEvent) -> Void
    private let onEnd: () -> Void
    private var peripheral: CBPeripheral
    private var services: [BluetoothService] = []
    private var characteristics: [String: CBCharacteristic] = [:]
    private var searching = 0
    /// Whether an answer to `central.connect` is due, and whether the device is connected since.
    private var opening = false
    private var linked = false
    private var restored = false
    private var timer: DispatchWorkItem?
    private var deadline: DispatchWorkItem?
    private var replies: [AkanNativeReply<BluetoothConnectResult>] = []
    private var reads: [(of: CBCharacteristic, reply: AkanNativeReply<BluetoothReadResult>)] = []
    private var writes: [Write] = []
    private var toggles: [String: [(BluetoothFailure?) -> Void]] = [:]

    init(_ peripheral: CBPeripheral, central: CBCentralManager, reconnect: Bool, onConnection: @escaping (BluetoothConnectionEvent) -> Void,
         onValues: @escaping (BluetoothValuesEvent) -> Void, onEnd: @escaping () -> Void)
    {
        (self.peripheral, self.central, self.onConnection, self.onValues, self.onEnd) = (peripheral, central, onConnection, onValues, onEnd)
        id = peripheral.identifier.uuidString
        link = BluetoothLink(reconnect: reconnect)
        super.init()
        link.driver = self
        let late = work { $0.link.late() }
        deadline = late
        DispatchQueue.main.asyncAfter(deadline: .now() + .seconds(Self.firstConnection), execute: late)
    }

    private func work(_ run: @escaping @MainActor (BluetoothSession) -> Void) -> DispatchWorkItem {
        DispatchWorkItem { [weak self] in MainActor.assumeIsolated { if let self { run(self) } } }
    }

    /// The system started the app with this device, whose values come before Bluetooth says that it is on.
    func restore() {
        restored = true
        peripheral.delegate = self
    }

    // MARK: calls of the page

    /// Answers now, or once what is under way has connected the device.
    func connect(_ reply: AkanNativeReply<BluetoothConnectResult>) {
        if link.connected { reply.resolve(result) } else { replies.append(reply) }
    }

    func read(_ args: BluetoothCharacteristicAddress, _ reply: AkanNativeReply<BluetoothReadResult>) {
        guard let of = find(args.service, args.characteristic, reply) else { return }
        reads.append((of, reply))
        peripheral.readValue(for: of)
    }

    func write(_ args: BluetoothWriteArgs, _ reply: AkanNativeReply<Void>) {
        guard let of = find(args.service, args.characteristic, reply) else { return }
        guard let bytes = Data(base64Encoded: args.value) else { return reply.reject(.invalidArgs, "value is not valid base64") }
        let confirmed = args.response ?? of.properties.contains(.write)
        guard of.properties.contains(confirmed ? .write : .writeWithoutResponse) else {
            return reply.reject(.invalidArgs, "\(args.characteristic) takes no write with\(confirmed ? "" : "out") a response")
        }
        let type: CBCharacteristicWriteType = confirmed ? .withResponse : .withoutResponse
        let size = max(1, min(peripheral.maximumWriteValueLength(for: type), BluetoothPieces.longest))
        writes.append(Write(characteristic: of, bytes: bytes, type: type, reply: reply, cuts: BluetoothPieces.cut(bytes.count, size)[...]))
        if writes.count == 1 { send() }
    }

    func subscribe(_ args: BluetoothCharacteristicAddress, _ reply: AkanNativeReply<Void>) {
        guard let of = find(args.service, args.characteristic, reply) else { return }
        guard !of.properties.isDisjoint(with: [.notify, .indicate]) else {
            return reply.reject(.invalidArgs, "\(args.characteristic) sends no values by itself")
        }
        let key = Self.key(args.service, args.characteristic)
        toggle(key, of, true) { [link] failure in
            if let failure { return reply.reject(failure) }
            link.subscribed(key)
            reply.resolve()
        }
    }

    func unsubscribe(_ args: BluetoothCharacteristicAddress, _ reply: AkanNativeReply<Void>) {
        let key = Self.key(args.service, args.characteristic)
        link.unsubscribed(key)
        guard link.connected, let of = characteristics[key] else { return reply.resolve() }
        toggle(key, of, false) { _ in reply.resolve() }
    }

    private var result: BluetoothConnectResult { BluetoothConnectResult(name: peripheral.name, services: services) }

    private func find<T>(_ service: String, _ characteristic: String, _ reply: AkanNativeReply<T>) -> CBCharacteristic? {
        guard link.connected else {
            reply.reject(.notFound, "the device is not connected now", retryable: true)
            return nil
        }
        guard let of = characteristics[Self.key(service, characteristic)] else {
            reply.reject(.notFound, "the device has no \(characteristic) in \(service)")
            return nil
        }
        return of
    }

    private func toggle(_ key: String, _ of: CBCharacteristic, _ on: Bool, _ done: @escaping (BluetoothFailure?) -> Void) {
        let changing = toggles[key]?.isEmpty == false
        if !changing, of.isNotifying == on { return done(nil) }
        toggles[key, default: []].append(done)
        peripheral.setNotifyValue(on, for: of)
    }

    /// The next piece of the first write. Core Bluetooth says when there is room for one without a response.
    private func send() {
        while let write = writes.first {
            guard let cut = write.cuts.first, !write.reply.isCancelled else {
                writes.removeFirst()
                write.reply.resolve()
                continue
            }
            if write.type == .withoutResponse, !peripheral.canSendWriteWithoutResponse { return }
            writes[0].cuts.removeFirst()
            peripheral.writeValue(write.bytes.subdata(in: cut), for: write.characteristic, type: write.type)
            if write.type == .withResponse { return }
        }
    }

    // MARK: BluetoothLinkDriver

    func open(again: Bool) {
        if linked { central.cancelPeripheralConnection(peripheral) }
        linked = false
        opening = true
        //? A reset of the system's Bluetooth makes every CBPeripheral of before invalid.
        peripheral = central.retrievePeripherals(withIdentifiers: [peripheral.identifier]).first ?? peripheral
        peripheral.delegate = self
        let isUp = restored && peripheral.state == .connected
        restored = false
        if isUp { didConnect() } else { request() }
    }

    private func request() {
        if #available(iOS 17, *), link.reconnects {
            central.connect(peripheral, options: [CBConnectPeripheralOptionEnableAutoReconnect: true])
        } else {
            central.connect(peripheral)
        }
    }

    func prepare() {
        characteristics = [:]
        peripheral.discoverServices(nil)
    }

    func notify(_ key: String) {
        guard let of = characteristics[key] else { return link.notified() }
        toggle(key, of, true) { [link] failure in
            if let failure { if failure != Self.lost { link.lost(failure) } } else { link.notified() }
        }
    }

    func waitFor(_ ms: Int) {
        let again = work { $0.link.waited() }
        timer = again
        DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(ms), execute: again)
    }

    func shut() {
        timer?.cancel()
        deadline?.cancel()
        (opening, linked) = (false, false)
        drop()
        if peripheral.delegate === self { peripheral.delegate = nil }
        if central.state == .poweredOn { central.cancelPeripheralConnection(peripheral) }
    }

    func answer(_ failure: BluetoothFailure?) {
        deadline?.cancel()
        settle(failure)
        if failure != nil { onEnd() }
    }

    func tell(_ state: BluetoothLinkState) {
        if state != .reconnecting { settle(state == .connected ? nil : Self.lost) }
        if state == .disconnected { onEnd() }
        guard let state = BluetoothConnectionEventState(rawValue: state.rawValue) else { return }
        onConnection(BluetoothConnectionEvent(id: id, state: state, services: services))
    }

    private func settle(_ failure: BluetoothFailure?) {
        let waiting = replies
        replies = []
        for reply in waiting { if let failure { reply.reject(failure) } else { reply.resolve(result) } }
    }

    /// What the device was asked and does not answer any more.
    private func drop() {
        let (reads, writes, toggles) = (reads, writes, toggles)
        (self.reads, self.writes, self.toggles) = ([], [], [:])
        for (_, reply) in reads { reply.reject(Self.lost) }
        for write in writes { write.reply.reject(Self.lost) }
        for done in toggles.values.joined() { done(Self.lost) }
    }

    // MARK: the central's news, handed on by the plugin

    func didConnect() {
        guard opening else { return }
        (opening, linked) = (false, true)
        link.opened()
    }

    func didFailToConnect(_ error: (any Error)?) {
        guard opening else { return }
        opening = false
        link.lost(Self.failure(error, "the device refused the connection"))
    }

    func didDisconnect(_ error: (any Error)?) {
        //? The end of the connection before, which `open` or an earlier session cancelled: it may take the new request along.
        if opening { return request() }
        guard linked else { return }
        linked = false
        drop()
        link.lost(Self.failure(error, Self.lost.message))
    }

    // MARK: CBPeripheralDelegate

    func peripheral(_ peripheral: CBPeripheral, didDiscoverServices error: (any Error)?) {
        if let error { return link.lost(Self.failure(error, "")) }
        let found = peripheral.services ?? []
        searching = found.count
        for service in found { peripheral.discoverCharacteristics(nil, for: service) }
        if found.isEmpty { discovered() }
    }

    func peripheral(_ peripheral: CBPeripheral, didDiscoverCharacteristicsFor service: CBService, error: (any Error)?) {
        if let error { return link.lost(Self.failure(error, "")) }
        searching -= 1
        if searching == 0 { discovered() }
    }

    private func discovered() {
        services = (peripheral.services ?? []).map { service in
            let uuid = Self.full(service.uuid)
            let all = service.characteristics ?? []
            for of in all {
                let key = Self.key(uuid, Self.full(of.uuid))
                if characteristics[key] == nil { characteristics[key] = of }
            }
            return BluetoothService(uuid: uuid, characteristics: all.map {
                BluetoothCharacteristic(uuid: Self.full($0.uuid), properties: Self.properties($0.properties))
            })
        }
        link.prepared()
    }

    func peripheral(_ peripheral: CBPeripheral, didModifyServices invalidatedServices: [CBService]) {
        guard link.hasServices else { return }
        drop()
        link.changed()
    }

    func peripheral(_ peripheral: CBPeripheral, didUpdateNotificationStateFor characteristic: CBCharacteristic, error: (any Error)?) {
        let key = Self.key(characteristic)
        guard let done = toggles[key]?.first else { return }
        toggles[key]?.removeFirst()
        done(error.map { Self.failure($0, "") })
    }

    func peripheral(_ peripheral: CBPeripheral, didUpdateValueFor characteristic: CBCharacteristic, error: (any Error)?) {
        let value = (characteristic.value ?? Data()).base64EncodedString()
        if let index = reads.firstIndex(where: { $0.of === characteristic }) {
            let (_, reply) = reads.remove(at: index)
            if let error { reply.reject(Self.failure(error, "")) } else { reply.resolve(BluetoothReadResult(value: value)) }
        }
        // Core Bluetooth tells a read and a sent value apart nowhere: with both under way each value goes to both.
        guard error == nil, characteristic.isNotifying, let service = characteristic.service else { return }
        onValues(BluetoothValuesEvent(values: [
            BluetoothValuesEventValuesItem(id: id, service: Self.full(service.uuid), characteristic: Self.full(characteristic.uuid), value: value),
        ]))
    }

    func peripheral(_ peripheral: CBPeripheral, didWriteValueFor characteristic: CBCharacteristic, error: (any Error)?) {
        if let error, let write = writes.first {
            writes.removeFirst()
            write.reply.reject(Self.failure(error, ""))
        }
        send()
    }

    func peripheralIsReady(toSendWriteWithoutResponse peripheral: CBPeripheral) {
        if writes.first?.type == .withoutResponse { send() }
    }

    // MARK: names

    private static func key(_ service: String, _ characteristic: String) -> String { "\(service) \(characteristic)" }

    private static func key(_ of: CBCharacteristic) -> String { key(of.service.map { full($0.uuid) } ?? "", full(of.uuid)) }

    /// CBUUID says "180D" for a number the Bluetooth SIG gave out; the page gets every UUID whole.
    static func full(_ uuid: CBUUID) -> String {
        let text = uuid.uuidString.lowercased()
        return text.count > 8 ? text : String(repeating: "0", count: 8 - text.count) + text + "-0000-1000-8000-00805f9b34fb"
    }

    private static func properties(_ all: CBCharacteristicProperties) -> [BluetoothCharacteristicProperty] {
        let named: [(CBCharacteristicProperties, BluetoothCharacteristicProperty)] = [
            (.read, .read), (.write, .write), (.writeWithoutResponse, .writeWithoutResponse), (.notify, .notify), (.indicate, .indicate),
        ]
        return named.filter { all.contains($0.0) }.map(\.1)
    }

    private static func failure(_ error: (any Error)?, _ otherwise: String) -> BluetoothFailure {
        let message = error?.localizedDescription ?? otherwise
        let refused: [CBATTError.Code] = [.insufficientAuthentication, .insufficientAuthorization, .insufficientEncryption, .insufficientEncryptionKeySize]
        if let code = (error as? CBATTError)?.code { return BluetoothFailure(code: refused.contains(code) ? .permissionDenied : .failed, message: message) }
        return BluetoothFailure(code: .notFound, message: message)
    }
}

extension AkanNativeReply {
    func reject(_ failure: BluetoothFailure) {
        reject(AkanNativeErrorCode(rawValue: failure.code.rawValue) ?? .internalError, failure.message, retryable: failure.code == .notFound)
    }
}
