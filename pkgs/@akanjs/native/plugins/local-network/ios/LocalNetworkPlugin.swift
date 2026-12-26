import UIKit

/// iOS asks at the first local connection of native code, and has no call that asks or tells the answer:
/// https://developer.apple.com/documentation/technotes/tn3179-understanding-local-network-privacy
final class LocalNetworkPlugin: LocalNetworkPluginSpec {
    static let id = "local-network"
    private let events: LocalNetworkEvents
    private var discoveries: [String: ServiceDiscovery] = [:]
    private var observers: [NSObjectProtocol] = []

    init(context: AkanNativePluginContext) {
        events = LocalNetworkEvents(context)
        // iOS closes the connections to its Bonjour service while the app is suspended.
        observe(UIApplication.didEnterBackgroundNotification) { $0.stop() }
        observe(UIApplication.willEnterForegroundNotification) { $0.start() }
    }

    isolated deinit {
        for observer in observers { NotificationCenter.default.removeObserver(observer) }
    }

    private func observe(_ name: Notification.Name, _ change: @escaping @MainActor (ServiceDiscovery) -> Void) {
        observers.append(NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.discoveries.values.forEach(change) }
        })
    }

    func checkPermission(_ reply: AkanNativeReply<LocalNetworkCheckPermissionResult>) {
        reply.resolve(LocalNetworkCheckPermissionResult(access: .unknown))
    }

    func requestPermission(_ reply: AkanNativeReply<LocalNetworkRequestPermissionResult>) {
        reply.resolve(LocalNetworkRequestPermissionResult(access: .unknown))
    }

    func startDiscovery(_ args: LocalNetworkStartDiscoveryArgs, _ reply: AkanNativeReply<Void>) {
        let declared = Bundle.main.object(forInfoDictionaryKey: "NSBonjourServices") as? [String] ?? []
        guard declared.contains(args.type) else {
            return reply.reject(.notAllowed, "the app's config does not name \(args.type) (localNetwork.services)")
        }
        guard discoveries[args.id] == nil else { return reply.reject(.invalidArgs, "id is in use") }
        let id = args.id
        let discovery = ServiceDiscovery(type: args.type) { [events] services in
            events.services(LocalNetworkServicesEvent(id: id, services: services))
        } onError: { [events] code, message in
            events.discoveryError(LocalNetworkDiscoveryErrorEvent(id: id, code: code, message: message))
        }
        discoveries[id] = discovery
        reply.call.document?.own { [weak self] in self?.stop(id) }
        discovery.start()
        reply.resolve()
    }

    func stopDiscovery(_ args: LocalNetworkStopDiscoveryArgs, _ reply: AkanNativeReply<Void>) {
        stop(args.id)
        reply.resolve()
    }

    private func stop(_ id: String) {
        discoveries.removeValue(forKey: id)?.stop()
    }
}
