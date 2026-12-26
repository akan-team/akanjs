import Foundation
import UserNotifications

/// The buttons of local notifications. The name of a category holds its buttons as JSON, so a request of an earlier start
/// tells which one it needs.
@MainActor
enum LocalNotificationButtons {
    private static let prefix = "akan.local."
    /// Of this start: another schedule() may not have its requests with the center yet.
    private static var made: Set<String> = []

    /// The category for `buttons` of a notification as the page sends them, nil where they are none.
    static func name(_ buttons: [[String: Any]]) -> String? {
        guard (1...3).contains(buttons.count), buttons.allSatisfy({ action($0) != nil }),
              let json = try? JSONSerialization.data(withJSONObject: buttons, options: [.sortedKeys]) else { return nil }
        return prefix + String(decoding: json, as: UTF8.self)
    }

    /// Before the requests that name them. The categories of requests that wait or are shown stay, and those of nobody go.
    static func hold(_ names: [String]) async {
        guard !names.isEmpty else { return }
        made.formUnion(names)
        await AkanNativeNoticeButtons.change { all in
            let center = UNUserNotificationCenter.current()
            let requests = await center.pendingNotificationRequests() + center.deliveredNotifications().map(\.request)
            let used = made.union(requests.map(\.content.categoryIdentifier))
            return all.filter { !$0.identifier.hasPrefix(prefix) }.union(used.compactMap(category))
        }
    }

    private static func category(_ name: String) -> UNNotificationCategory? {
        guard name.hasPrefix(prefix),
              let buttons = try? JSONSerialization.jsonObject(with: Data(name.dropFirst(prefix.count).utf8)) as? [[String: Any]] else { return nil }
        return UNNotificationCategory(identifier: name, actions: buttons.compactMap(action), intentIdentifiers: [])
    }

    private static func action(_ button: [String: Any]) -> UNNotificationAction? {
        guard let id = button["id"] as? String, let title = button["title"] as? String, !id.isEmpty, !title.isEmpty else { return nil }
        return button["input"] as? Bool == true
            ? UNTextInputNotificationAction(identifier: id, title: title, options: .foreground)
            : UNNotificationAction(identifier: id, title: title, options: .foreground)
    }
}
