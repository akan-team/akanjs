import Foundation
import Intents
import UserNotifications

/// The notification service extension (`push.ios.senderPhoto`): iOS runs it for a push with `mutable-content` before
/// showing it, also when the app is closed. A payload naming a `sender` becomes a communication notification, which
/// draws the sender's photo where the app's icon would be and puts the icon on its corner, as messengers do.
/// Without a photo in time the push shows as it came: a sender without one would be drawn as a gray figure.
final class AkanNotificationService: UNNotificationServiceExtension {
    private var delivery: Delivery?
    private var loading: Task<Void, Never>?

    override func didReceive(_ request: UNNotificationRequest, withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void) {
        let delivery = Delivery(original: request.content, handler: contentHandler)
        self.delivery = delivery
        guard let sender = AkanPushSender(request.content.userInfo) else { return delivery.finish() }
        loading = Task.detached {
            guard let photo = await AkanSenderPhoto.data(sender.photo) else { return delivery.finish() }
            delivery.finish(sender.communication(delivery.original, photo: photo))
        }
    }

    override func serviceExtensionTimeWillExpire() {
        loading?.cancel()
        delivery?.finish()
    }

    /// iOS takes one answer per push; the photo and the time limit race for it.
    private final class Delivery: @unchecked Sendable {
        let original: UNNotificationContent
        private let lock = NSLock()
        private var handler: ((UNNotificationContent) -> Void)?

        init(original: UNNotificationContent, handler: @escaping (UNNotificationContent) -> Void) {
            self.original = original
            self.handler = handler
        }

        func finish(_ content: UNNotificationContent? = nil) {
            let waiting = lock.withLock {
                defer { handler = nil }
                return handler
            }
            waiting?(content ?? original)
        }
    }
}
