import Foundation
import Intents
import UserNotifications

/// Who a push is from, out of the payload's keys beside `aps`:
/// `sender: { id, name, avatarUrl }` and, for a talk of several people, `conversationTitle`.
struct AkanPushSender: Sendable {
    /// PushPlugin deletes what was donated under it when the app stops its pushes.
    private static let group = "akan.push"

    let id: String
    let name: String
    let photo: URL
    let conversation: String?

    init?(_ userInfo: [AnyHashable: Any]) {
        guard let sender = userInfo["sender"] as? [String: Any],
              let name = sender["name"] as? String, !name.isEmpty,
              let address = sender["avatarUrl"] as? String, let photo = URL(string: address), photo.scheme == "https"
        else { return nil }
        id = sender["id"] as? String ?? name
        self.name = name
        self.photo = photo
        conversation = (userInfo["conversationTitle"] as? String).flatMap { $0.isEmpty ? nil : $0 }
    }

    /// iOS names a talk's room only when the message has two or more recipients.
    private static var reader: INPerson {
        INPerson(
            personHandle: INPersonHandle(value: "me", type: .unknown), nameComponents: nil, displayName: nil,
            image: nil, contactIdentifier: nil, customIdentifier: "me", isMe: true
        )
    }

    func communication(_ content: UNNotificationContent, photo: Data) -> UNNotificationContent? {
        let image = INImage(imageData: photo)
        let person = INPerson(
            personHandle: INPersonHandle(value: id, type: .unknown), nameComponents: nil, displayName: name,
            image: image, contactIdentifier: nil, customIdentifier: id
        )
        let intent = INSendMessageIntent(
            recipients: conversation.map { _ in [person, Self.reader] },
            outgoingMessageType: .outgoingMessageText, content: content.body,
            speakableGroupName: conversation.map { INSpeakableString(spokenPhrase: $0) },
            conversationIdentifier: content.threadIdentifier.isEmpty ? id : content.threadIdentifier,
            serviceName: nil, sender: person, attachments: nil
        )
        if conversation != nil { intent.setImage(image, forParameterNamed: \.speakableGroupName) }
        let interaction = INInteraction(intent: intent, response: nil)
        interaction.direction = .incoming
        interaction.groupIdentifier = Self.group
        // Not awaited: iOS may take a donation and never call back, which would hold the push.
        interaction.donate(completion: nil)
        return try? content.updating(from: intent)
    }
}
