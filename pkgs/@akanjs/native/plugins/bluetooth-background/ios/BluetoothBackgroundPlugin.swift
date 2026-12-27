import UIKit

/// The page's door to DeviceKeeper, which goes on without it.
final class BluetoothBackgroundPlugin: BluetoothBackgroundPluginSpec {
    static let id = "bluetooth-background"
    private let context: AkanNativePluginContext
    private let events: BluetoothBackgroundEvents
    private var active: (any NSObjectProtocol)?

    static func launched() { DeviceKeeper.shared.resume() }

    init(context: AkanNativePluginContext) {
        self.context = context
        events = BluetoothBackgroundEvents(context)
        if context.hasWindow { DeviceKeeper.shared.resume() }
    }

    func keep(_ args: BluetoothBackgroundKeepArgs, _ reply: AkanNativeReply<Void>) {
        guard context.hasWindow else { return reply.reject(.unsupported, "a device is kept from the screen") }
        DeviceKeeper.shared.settled { state in
            switch state {
            case .unauthorized: reply.reject(.permissionDenied, "Bluetooth was refused")
            case .unsupported: reply.reject(.unsupported, "this device has no Bluetooth LE")
            default:
                if reply.isCancelled { return }
                let isKept = DeviceKeeper.shared.keep(args.id, args.title, args.subscribe.map { "\($0.service) \($0.characteristic)" })
                if isKept { reply.resolve() } else { reply.reject(.notFound, "no device with this id was found on this phone") }
            }
        }
    }

    func release(_ args: BluetoothBackgroundReleaseArgs, _ reply: AkanNativeReply<Void>) {
        DeviceKeeper.shared.release(args.id)
        reply.resolve()
    }

    func list(_ reply: AkanNativeReply<BluetoothBackgroundListResult>) {
        reply.resolve(BluetoothBackgroundListResult(devices: DeviceKeeper.shared.kept))
    }

    // MARK: events

    func startListening(_ event: String) {
        guard event == "device", context.hasWindow else { return }
        DeviceKeeper.shared.onDevice = { [events] in events.device($0) }
        DeviceKeeper.shared.greet()
        active = NotificationCenter.default.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { _ in
            MainActor.assumeIsolated { DeviceKeeper.shared.greet() }
        }
    }

    func stopListening(_ event: String) {
        guard event == "device", context.hasWindow else { return }
        DeviceKeeper.shared.onDevice = nil
        if let active { NotificationCenter.default.removeObserver(active) }
        active = nil
    }
}
