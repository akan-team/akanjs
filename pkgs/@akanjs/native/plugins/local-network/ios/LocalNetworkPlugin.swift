/// iOS asks at the first local connection of native code, and has no call that asks or tells the answer:
/// https://developer.apple.com/documentation/technotes/tn3179-understanding-local-network-privacy
final class LocalNetworkPlugin: LocalNetworkPluginSpec {
    static let id = "local-network"

    init(context: AkanNativePluginContext) {}

    func checkPermission(_ reply: AkanNativeReply<LocalNetworkCheckPermissionResult>) {
        reply.resolve(LocalNetworkCheckPermissionResult(access: .unknown))
    }

    func requestPermission(_ reply: AkanNativeReply<LocalNetworkRequestPermissionResult>) {
        reply.resolve(LocalNetworkRequestPermissionResult(access: .unknown))
    }
}
