import Foundation
import ImageIO

/// A sender's photo by address. iOS gives the extension about 30 seconds and 24 MB, so the wait is short, a large
/// file is refused and what is drawn is a small copy; the shared URL cache answers the next push from the same sender.
enum AkanSenderPhoto {
    private static let waitSeconds: TimeInterval = 8
    private static let maxBytes = 8 * 1024 * 1024
    private static let maxPixels = 256

    static func data(_ url: URL) async -> Data? {
        let request = URLRequest(url: url, cachePolicy: .useProtocolCachePolicy, timeoutInterval: waitSeconds)
        guard let (bytes, response) = try? await URLSession.shared.data(for: request),
              (response as? HTTPURLResponse)?.statusCode == 200, bytes.count <= maxBytes,
              let source = CGImageSourceCreateWithData(bytes as CFData, nil),
              let small = CGImageSourceCreateThumbnailAtIndex(source, 0, [
                  kCGImageSourceCreateThumbnailFromImageAlways: true,
                  kCGImageSourceCreateThumbnailWithTransform: true,
                  kCGImageSourceThumbnailMaxPixelSize: maxPixels,
              ] as CFDictionary)
        else { return nil }
        let out = NSMutableData()
        guard let writer = CGImageDestinationCreateWithData(out, "public.png" as CFString, 1, nil) else { return nil }
        CGImageDestinationAddImage(writer, small, nil)
        return CGImageDestinationFinalize(writer) ? out as Data : nil
    }
}
