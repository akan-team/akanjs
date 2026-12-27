import Foundation

/// A sender's photo by address, as the small copy iOS draws.
enum AkanSenderPhoto {
    static func data(_ url: URL) async -> Data? {
        guard let file = await AkanPushDownload.file(url, maxBytes: 4 * 1024 * 1024, seconds: 8, kept: true) else { return nil }
        defer { try? FileManager.default.removeItem(at: file) }
        return AkanSmallPicture.png(file, side: 256)
    }
}
