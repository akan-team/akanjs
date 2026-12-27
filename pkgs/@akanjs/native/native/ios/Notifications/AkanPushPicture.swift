import Foundation
import ImageIO
import UserNotifications

/// A push's picture: `imageUrl` beside `aps`, an https address.
enum AkanPushPicture {
    /// iOS draws these from a file of 10 MB at most, told by its ending. Any other picture goes as a small copy.
    private static let drawn = ["public.jpeg": "jpg", "public.png": "png", "com.compuserve.gif": "gif"]
    private static let maxBytes = 10 * 1024 * 1024
    private static let side = 1_024

    static func address(_ userInfo: [AnyHashable: Any]) -> URL? {
        (userInfo["imageUrl"] as? String).flatMap(URL.init(string:)).flatMap { $0.scheme == "https" ? $0 : nil }
    }

    /// The picture on disk, as iOS takes it.
    static func file(_ url: URL) async -> URL? {
        guard let file = await AkanPushDownload.file(url, maxBytes: maxBytes, seconds: 20, kept: false) else { return nil }
        defer { try? FileManager.default.removeItem(at: file) }
        return named(file)
    }

    static func put(_ picture: URL, on original: UNNotificationContent) -> UNNotificationContent {
        // iOS keeps a copy of its own.
        defer { try? FileManager.default.removeItem(at: picture) }
        guard let content = original.mutableCopy() as? UNMutableNotificationContent,
              let attachment = try? UNNotificationAttachment(identifier: "akan.picture", url: picture) else { return original }
        content.attachments = [attachment]
        return content
    }

    private static func named(_ file: URL) -> URL? {
        let type = CGImageSourceCreateWithURL(file as CFURL, nil).flatMap(CGImageSourceGetType) as String?
        guard let type else { return nil }
        let picture = file.appendingPathExtension(drawn[type] ?? "png")
        do {
            if drawn[type] != nil { try FileManager.default.moveItem(at: file, to: picture) }
            else {
                guard let copy = AkanSmallPicture.png(file, side: side) else { return nil }
                try copy.write(to: picture)
            }
            return picture
        } catch { return nil }
    }
}
