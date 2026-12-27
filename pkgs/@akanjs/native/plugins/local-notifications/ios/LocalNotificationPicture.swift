import Foundation
import UserNotifications

/// A notification's picture, which the page drew small and sent as a data: address (src/picture.ts).
enum LocalNotificationPicture {
    /// iOS moves the file into a store of its own when the request is added. Without one it can read, the notification comes without.
    static func attachment(_ address: String) -> UNNotificationAttachment? {
        let parts = address.split(separator: ",", maxSplits: 1)
        guard parts.count == 2, let bytes = Data(base64Encoded: String(parts[1])) else { return nil }
        let kind = parts[0] == "data:image/png;base64" ? "png" : "jpg"
        let file = FileManager.default.temporaryDirectory.appendingPathComponent("akan-native-ln-\(UUID().uuidString).\(kind)")
        do {
            try bytes.write(to: file)
            return try UNNotificationAttachment(identifier: "picture", url: file)
        } catch {
            NSLog("[akan-native] local-notifications: shown without its picture: %@", error.localizedDescription)
            try? FileManager.default.removeItem(at: file)
            return nil
        }
    }
}
