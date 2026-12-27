import Foundation
import Intents
import UserNotifications

/// The notification service extension: iOS runs it for a push with `mutable-content` before showing it, also when the app
/// is closed. It puts the push's picture on it. With `push.ios.senderPhoto` a payload naming a `sender` becomes a
/// communication notification, which draws the sender's photo where the app's icon would be and puts the icon on its
/// corner, as messengers do. What is not there in time is left out: a sender without a photo would be drawn as a gray
/// figure.
final class AkanNotificationService: UNNotificationServiceExtension {
    private var delivery: Delivery?
    private var loading: Task<Void, Never>?

    override func didReceive(_ request: UNNotificationRequest, withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void) {
        let delivery = Delivery(original: request.content, handler: contentHandler)
        self.delivery = delivery
        let drawsSender = Bundle.main.object(forInfoDictionaryKey: "AkanNativeSenderPhoto") as? Bool == true
        let sender = drawsSender ? AkanPushSender(request.content.userInfo) : nil
        let address = AkanPushPicture.address(request.content.userInfo)
        guard sender != nil || address != nil else { return delivery.finish() }
        loading = Task.detached { await AkanNotificationService.draw(delivery, sender: sender, picture: address) }
    }

    private static func draw(_ delivery: Delivery, sender: AkanPushSender?, picture address: URL?) async {
        async let photo = Self.photo(sender)
        async let picture = Self.picture(address)
        let (face, file) = await (photo, picture)
        let content = file.map { AkanPushPicture.put($0, on: delivery.original) } ?? delivery.original
        guard let sender, let face else { return delivery.finish(content) }
        delivery.finish(sender.communication(content, photo: face) ?? content)
    }

    private static func photo(_ sender: AkanPushSender?) async -> Data? {
        guard let sender else { return nil }
        return await AkanSenderPhoto.data(sender.photo)
    }

    private static func picture(_ address: URL?) async -> URL? {
        guard let address else { return nil }
        return await AkanPushPicture.file(address)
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
