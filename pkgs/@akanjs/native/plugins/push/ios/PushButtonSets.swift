import Foundation
import UserNotifications

/// The buttons of register({ buttons }): two notification categories for each set, which the system keeps across starts.
/// A push names one as `category` in its `aps`, and iOS shows one it does not know without buttons. Those of [opening]
/// open the app; those of [answering] come with a ticket and are answered without it (PushAnswering).
@MainActor
enum PushButtonSets {
    static let opening = "akan.push."
    static let answering = "akan.answer."
    private static let key = "akan-native.push.buttons"

    static func hold(_ args: PushRegisterArgs) async {
        guard let sets = args.buttons else { return }
        if let kept = try? JSONSerialization.data(withJSONObject: args.akanNativeJSON) { UserDefaults.standard.set(kept, forKey: key) }
        let center = UNUserNotificationCenter.current()
        let others = await center.notificationCategories().filter { !$0.identifier.hasPrefix(opening) && !$0.identifier.hasPrefix(answering) }
        let closed = args.answers == nil ? [] : sets.map { category(answering, $0, options: options) }
        center.setNotificationCategories(others.union(sets.map { category(opening, $0) { _ in .foreground } }).union(closed))
    }

    static func held() -> PushRegisterArgs? {
        guard let kept = UserDefaults.standard.data(forKey: key), let json = try? JSONSerialization.jsonObject(with: kept) else { return nil }
        return try? PushRegisterArgs(akanNative: json, at: "")
    }

    /// What the token says this app draws.
    static func draws() -> [String] {
        guard let held = held() else { return [] }
        return (held.answers == nil ? [] : ["answers"]) + (held.buttons ?? []).map { "buttons:\($0.name)" }.sorted()
    }

    private static func options(_ button: PushDrawnButton) -> UNNotificationActionOptions {
        if button.opens == true { return .foreground }
        return button.locked == true ? [] : .authenticationRequired
    }

    private static func category(_ prefix: String, _ set: PushDrawnSet, options: (PushDrawnButton) -> UNNotificationActionOptions) -> UNNotificationCategory {
        let actions = set.buttons.map { button in
            button.input == true
                ? UNTextInputNotificationAction(identifier: button.id, title: button.title, options: options(button))
                : UNNotificationAction(identifier: button.id, title: button.title, options: options(button))
        }
        return UNNotificationCategory(identifier: prefix + set.name, actions: actions, intentIdentifiers: [])
    }
}
