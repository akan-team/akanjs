import UserNotifications

/// The system keeps one list of categories, the sets of buttons, for the whole app and takes it only as a whole. So each
/// change waits for the one before: two plugins that read the list at once would drop each other's sets.
@MainActor
enum AkanNativeNoticeButtons {
    private static var last: Task<Void, Never>?

    static func change(_ next: @escaping @MainActor (Set<UNNotificationCategory>) async -> Set<UNNotificationCategory>) async {
        let before = last
        let turn = Task {
            await before?.value
            let center = UNUserNotificationCenter.current()
            center.setNotificationCategories(await next(await center.notificationCategories()))
        }
        last = turn
        await turn.value
    }
}
