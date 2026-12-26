import UserNotifications

/// The buttons of register({ buttons }): one notification category for each set, which the system keeps across starts.
/// A push names it as `category` in its `aps`; iOS shows one it does not know without buttons.
@MainActor
enum PushButtonSets {
    private static let prefix = "akan.push."

    static func hold(_ sets: [PushDrawnSet]) async {
        let center = UNUserNotificationCenter.current()
        let others = await center.notificationCategories().filter { !$0.identifier.hasPrefix(prefix) }
        center.setNotificationCategories(others.union(sets.map(category)))
    }

    /// What the token says this app draws.
    static func draws() async -> [String] {
        await UNUserNotificationCenter.current().notificationCategories()
            .filter { $0.identifier.hasPrefix(prefix) }
            .map { "buttons:\($0.identifier.dropFirst(prefix.count))" }
            .sorted()
    }

    private static func category(_ set: PushDrawnSet) -> UNNotificationCategory {
        UNNotificationCategory(identifier: prefix + set.name, actions: set.buttons.map(action), intentIdentifiers: [])
    }

    private static func action(_ button: PushDrawnButton) -> UNNotificationAction {
        if button.input == true { return UNTextInputNotificationAction(identifier: button.id, title: button.title, options: .foreground) }
        return UNNotificationAction(identifier: button.id, title: button.title, options: .foreground)
    }
}
