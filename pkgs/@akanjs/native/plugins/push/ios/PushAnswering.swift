import UIKit
import UserNotifications

/// A button of a push that brought a ticket, pressed while the app is closed: the system starts the app in the background
/// without a page, and this tells the app's server. What the server does not take comes back to the tray with what was
/// typed. iOS gives half a minute, and the server carries an answer out once however often it hears of it.
@MainActor
enum PushAnswering {
    static let ticket = "akan.ticket"
    nonisolated private static let returned = "akan.not-sent."
    /// Seconds before each try, and what one may take.
    private static let waits: [Double] = [0, 2, 4]
    private static let tryTime: Double = 6

    /// One this returned to the tray, which the app itself posted.
    nonisolated static func isReturned(_ id: String) -> Bool { id.hasPrefix(returned) }

    static func take(_ response: UNNotificationResponse, _ done: @escaping () -> Void) -> Bool {
        let content = response.notification.request.content
        let category = content.categoryIdentifier
        guard category.hasPrefix(PushButtonSets.answering), let held = PushButtonSets.held(), let place = held.answers, let url = URL(string: place.url),
              let set = held.buttons?.first(where: { PushButtonSets.answering + $0.name == category }),
              let button = set.buttons.first(where: { $0.id == response.actionIdentifier }), button.opens != true,
              let ticket = content.userInfo[ticket] as? String else { return false }
        let typed = (response as? UNTextInputNotificationResponse)?.userText
        var body: [String: Any] = ["ticket": ticket, "button": button.id]
        if let typed { body["text"] = typed }
        guard let json = try? JSONSerialization.data(withJSONObject: body) else { return false }
        let back = Self.back(content, id: response.notification.request.identifier, says: "\(place.notSent): \(typed ?? button.title)")
        let telling = Task {
            if await !isTaken(json, at: url) { try? await UNUserNotificationCenter.current().add(back) }
            done()
        }
        // Out of time: the wait and the post end at once, and the text goes back to the tray.
        let work = UIApplication.shared.beginBackgroundTask { telling.cancel() }
        Task {
            await telling.value
            UIApplication.shared.endBackgroundTask(work)
        }
        return true
    }

    private static func isTaken(_ body: Data, at url: URL) async -> Bool {
        let session = URLSession(configuration: .ephemeral, delegate: NoRedirects(), delegateQueue: nil)
        defer { session.finishTasksAndInvalidate() }
        var request = URLRequest(url: url, timeoutInterval: tryTime)
        request.httpMethod = "POST"
        request.httpBody = body
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        for wait in waits {
            try? await Task.sleep(for: .seconds(wait))
            let status = ((try? await session.data(for: request))?.1 as? HTTPURLResponse)?.statusCode ?? 0
            if (200..<300).contains(status) { return true }
            guard mayComeBack(status) else { return false }
        }
        return false
    }

    /// Not reached, still at it, busy, or a server from before the answers beside a newer one.
    private static func mayComeBack(_ status: Int) -> Bool {
        [0, 404, 408, 425, 429].contains(status) || status >= 500
    }

    private static func back(_ content: UNNotificationContent, id: String, says text: String) -> UNNotificationRequest {
        let back = UNMutableNotificationContent()
        back.title = content.title
        back.body = text
        back.userInfo = content.userInfo
        back.categoryIdentifier = content.categoryIdentifier
        back.threadIdentifier = content.threadIdentifier
        back.sound = .default
        // Not named after the push: pushes of one tag share its id, and each answer that comes back has its own text.
        return UNNotificationRequest(identifier: isReturned(id) ? id : returned + UUID().uuidString, content: back, trigger: nil)
    }
}

/// Another address would be handed the ticket, or answer in the server's place.
private final class NoRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest) async -> URLRequest? { nil }
}
