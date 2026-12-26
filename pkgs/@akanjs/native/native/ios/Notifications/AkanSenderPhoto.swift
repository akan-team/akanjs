import Foundation
import ImageIO

/// A sender's photo by address. iOS gives the extension about 30 seconds and 24 MB, so the wait is short, a large
/// file is refused and what is drawn is a small copy; the shared URL cache answers the next push from the same sender.
enum AkanSenderPhoto {
    private static let waitSeconds: TimeInterval = 8
    private static let maxBytes = 4 * 1024 * 1024
    private static let side = 256
    /// A PNG is decoded whole on its way to a small copy, which takes about half a byte per pixel.
    private static let maxPixels = 24_000_000

    private static let session: URLSession = {
        let settings = URLSessionConfiguration.ephemeral
        // The limit for all of it: a request's own starts again with every packet.
        settings.timeoutIntervalForResource = waitSeconds
        settings.timeoutIntervalForRequest = waitSeconds
        settings.httpShouldSetCookies = false
        settings.httpCookieStorage = nil
        settings.urlCache = .shared
        return URLSession(configuration: settings)
    }()

    static func data(_ url: URL) async -> Data? {
        guard let bytes = try? await file(url), let source = CGImageSourceCreateWithData(bytes as CFData, nil),
              pixels(source) <= maxPixels,
              let small = CGImageSourceCreateThumbnailAtIndex(source, 0, [
                  kCGImageSourceCreateThumbnailFromImageAlways: true,
                  kCGImageSourceCreateThumbnailWithTransform: true,
                  kCGImageSourceThumbnailMaxPixelSize: side,
              ] as CFDictionary)
        else { return nil }
        let out = NSMutableData()
        guard let writer = CGImageDestinationCreateWithData(out, "public.png" as CFString, 1, nil) else { return nil }
        CGImageDestinationAddImage(writer, small, nil)
        return CGImageDestinationFinalize(writer) ? out as Data : nil
    }

    private static func pixels(_ source: CGImageSource) -> Int {
        let facts = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any]
        guard let width = facts?[kCGImagePropertyPixelWidth] as? Int, let height = facts?[kCGImagePropertyPixelHeight] as? Int else { return .max }
        return width.multipliedReportingOverflow(by: height).overflow ? .max : width * height
    }

    private static func file(_ url: URL) async throws -> Data? {
        let (stream, response) = try await session.bytes(from: url)
        defer { stream.task.cancel() }
        guard (response as? HTTPURLResponse)?.statusCode == 200, response.expectedContentLength <= maxBytes else { return nil }
        var file = Data(capacity: max(0, Int(response.expectedContentLength)))
        for try await byte in stream {
            file.append(byte)
            if file.count > maxBytes { return nil }
        }
        return file
    }
}
