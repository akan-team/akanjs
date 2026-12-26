import Intents
import UIKit
import UserNotifications

/// Remote notifications through APNs directly (akanjs readiness O6-2), no Firebase SDK.
/// - register(): UIApplication.registerForRemoteNotifications; the app delegate hands the result to
///   AkanNativeRemoteNotifications, and the device token goes to the page as hex (what APNs senders take,
///   capacitor-plugins-next PushNotificationsPlugin.swift). A later, different token is a "token" event.
/// - Taps and foreground deliveries come through the shell's notification router (AkanNativeNotifications,
///   plugins.md C5): a remote notification is one whose trigger is UNPushNotificationTrigger, so the
///   local-notifications plugin keeps its own. The tap that launched the app waits in the router until
///   the page listens for "action" (C2).
/// - register({ buttons }) keeps the buttons a push may name (PushButtonSets). One that is pressed opens the app, and its
///   "action" says which and what was typed; with { answers }, one of a push that brought a ticket is answered without
///   the app (PushAnswering).
/// - Foreground presentation follows setForegroundPresentation (default: not shown, like iOS without a
///   delegate); the page always gets "received".
/// - Silent pushes (content-available) reach the page in front as "received" while it listens. With no page in front they
///   go to the background page, and what it could not take is told as `late` to the next page in front that listens.
/// - aps-environment comes from the manifest ("development"); an iPhone build takes the provisioning
///   profile's value (ios.ts), so App Store builds say "production".
final class PushPlugin: PushPluginSpec {
    static let id = "push"
    private let context: AkanNativePluginContext
    private lazy var events = PushEvents(context)
    private var presentation: UNNotificationPresentationOptions = []
    private var except: PushPresentationExcept?
    private var waiting: [AkanNativeReply<PushToken>] = []
    private var lastToken: String?
    /// A token change no page heard yet: delivered to the first "token" listener (C2), the latest only.
    private var pendingToken: PushToken?
    private var listening: Set<String> = []
    private var front: (any NSObjectProtocol)?

    /// A push while no page is in front goes to the app's background page, if that has a handler for it.
    static func launched() {
        AkanNativeNotifications.shared.away = PushAnswering.take
        AkanNativeRemoteNotifications.shared.away = { userInfo, answer in
            guard let page = AkanNativeBackground.pageFor(Self.id) else { return false }
            let alert = (userInfo["aps"] as? [String: Any])?["alert"]
            let texts = alert as? [String: Any]
            let message = PushMessage(id: nil, title: texts?["title"] as? String, body: texts?["body"] as? String ?? alert as? String, data: data(userInfo), late: nil).akanNativeJSON
            page.run(AkanNativeBackgroundWork(kind: Self.id, data: message)) { outcome in
                if outcome == .failed { page.keep(Self.id, message) }
                answer(outcome == .new ? .newData : outcome == .none ? .noData : .failed)
            }
            return true
        }
    }

    init(context: AkanNativePluginContext) {
        self.context = context
        if case .success(let data) = AkanNativeRemoteNotifications.shared.lastRegistration { lastToken = Self.hex(data) }
        AkanNativeRemoteNotifications.shared.listen(owner: context.owner, registration: { [weak self] result in self?.registered(result) }) { [weak self] userInfo in
            guard let self, self.listening.contains("received") else { return false }
            self.events.received(PushMessage(id: nil, title: nil, body: nil, data: Self.data(userInfo), late: nil))
            return true
        }
        AkanNativeNotifications.shared.register(Self.id, owner: context.owner, AkanNativeNotifications.Handler(
            claims: { $0.trigger is UNPushNotificationTrigger || PushAnswering.isReturned($0.identifier) },
            willPresent: { [weak self] notification in
                if PushAnswering.isReturned(notification.request.identifier) { return [.banner, .list, .sound] }
                guard let self else { return [] }
                self.events.received(Self.message(notification.request))
                if let except = self.except, let value = notification.request.content.userInfo[except.key] as? String,
                   except.values.contains(value) { return [] }
                return self.presentation
            },
            didReceive: { [weak self] response in
                guard let self, self.listening.contains("action") else { return false }
                let id = response.actionIdentifier
                let actionId = id == UNNotificationDefaultActionIdentifier ? "tap" : id == UNNotificationDismissActionIdentifier ? "dismiss" : id
                let text = (response as? UNTextInputNotificationResponse)?.userText
                self.events.action(PushAction(actionId: actionId, text: text, message: Self.message(response.notification.request)))
                return true
            }
        ))
    }

    // MARK: permission

    func checkPermission(_ reply: AkanNativeReply<PushCheckPermissionResult>) {
        UNUserNotificationCenter.current().getNotificationSettings { settings in
            let state = Self.state(settings.authorizationStatus)
            DispatchQueue.main.async { reply.resolve(PushCheckPermissionResult(display: state)) }
        }
    }

    func requestPermission(_ reply: AkanNativeReply<PushRequestPermissionResult>) {
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { _, error in
            UNUserNotificationCenter.current().getNotificationSettings { settings in
                let state = Self.state(settings.authorizationStatus)
                DispatchQueue.main.async {
                    if let error, state != .granted { return reply.reject(.internalError, error.localizedDescription) }
                    reply.resolve(PushRequestPermissionResult(display: state))
                }
            }
        }
    }

    nonisolated private static func state(_ status: UNAuthorizationStatus) -> PushPermissionState {
        switch status {
        case .authorized, .provisional, .ephemeral: .granted
        case .denied: .denied
        default: .prompt
        }
    }

    // MARK: registration

    func register(_ args: PushRegisterArgs, _ reply: AkanNativeReply<PushToken>) {
        Task {
            await PushButtonSets.hold(args)
            waiting.append(reply)
            // Every call asks again: iOS answers with the current token (and a new one after a restore).
            UIApplication.shared.registerForRemoteNotifications()
        }
    }

    func unregister(_ reply: AkanNativeReply<Void>) {
        UIApplication.shared.unregisterForRemoteNotifications()
        // Who wrote: AkanPushSender donates each sender to the system under this name (push.ios.senderPhoto).
        INInteraction.delete(with: "akan.push", completion: nil)
        lastToken = nil
        reply.resolve()
    }

    private func registered(_ result: Result<Data, any Error>) {
        let replies = waiting
        waiting = []
        switch result {
        case .success(let data):
            let hex = Self.hex(data)
            let isNew = lastToken.map { $0 != hex } ?? false
            lastToken = hex
            let token = PushToken(token: hex, provider: .apns, platform: .ios, draws: PushButtonSets.draws())
            for reply in replies { reply.resolve(token) }
            guard isNew else { return }
            if listening.contains("token") { events.token(token) } else { pendingToken = token }
        case .failure(let error):
            // The simulator and a missing aps-environment entitlement end here.
            for reply in replies { reply.reject(.unsupported, "APNs registration failed: \(error.localizedDescription)") }
        }
    }

    func setForegroundPresentation(_ args: PushPresentation, _ reply: AkanNativeReply<Void>) {
        var options: UNNotificationPresentationOptions = []
        if args.banner == true { options.insert(.banner) }
        if args.list == true { options.insert(.list) }
        if args.sound == true { options.insert(.sound) }
        if args.badge == true { options.insert(.badge) }
        presentation = options
        except = args.except
        reply.resolve()
    }

    // MARK: events

    func startListening(_ event: String) {
        listening.insert(event)
        if event == "received" {
            tellKept()
            front = NotificationCenter.default.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.tellKept() }
            }
        }
        if event == "action" { AkanNativeNotifications.shared.replay(Self.id) }
        if event == "token", let token = pendingToken {
            pendingToken = nil
            events.token(token)
        }
    }

    func stopListening(_ event: String) {
        listening.remove(event)
        guard event == "received", let front else { return }
        NotificationCenter.default.removeObserver(front)
        self.front = nil
    }

    /// The system may start the app, and with it the page, for a transfer nobody sees: such a page may be gone before it reads them.
    private func tellKept() {
        guard UIApplication.shared.applicationState != .background else { return }
        for kept in AkanNativeBackground.page?.takeKept(Self.id) ?? [] {
            events.received(PushMessage(id: nil, title: kept["title"] as? String, body: kept["body"] as? String, data: kept["data"] as? [String: Any] ?? [:], late: true))
        }
    }

    // MARK: JSON

    nonisolated private static func hex(_ data: Data) -> String {
        data.map { String(format: "%02x", $0) }.joined()
    }

    private static func message(_ request: UNNotificationRequest) -> PushMessage {
        let content = request.content
        return PushMessage(id: request.identifier, title: content.title.isEmpty ? nil : content.title, body: content.body.isEmpty ? nil : content.body, data: data(content.userInfo), late: nil)
    }

    /// The payload's own keys (not "aps", nor the ticket, which is no page's business), as JSON values.
    private static func data(_ userInfo: [AnyHashable: Any]) -> [String: Any] {
        var out: [String: Any] = [:]
        for (key, value) in userInfo {
            guard let key = key as? String, key != "aps", key != PushAnswering.ticket else { continue }
            out[key] = json(value)
        }
        return out
    }

    private static func json(_ value: Any) -> Any {
        switch value {
        case let v as String: v
        case let v as NSNumber: v
        case let v as [Any]: v.map(json)
        case let v as [AnyHashable: Any]: Dictionary(uniqueKeysWithValues: v.compactMap { k, x in (k as? String).map { ($0, json(x)) } })
        case is NSNull: NSNull()
        default: String(describing: value)
        }
    }
}
