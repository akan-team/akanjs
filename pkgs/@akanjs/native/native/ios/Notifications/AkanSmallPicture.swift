import Foundation
import ImageIO

/// A picture's copy as a PNG with `side` pixels at most. iOS gives the extension 24 MB, so one of too many pixels is refused:
/// a PNG is decoded whole on its way to a small copy, which takes about half a byte per pixel.
enum AkanSmallPicture {
    private static let maxPixels = 24_000_000

    static func png(_ file: URL, side: Int) -> Data? {
        guard let source = CGImageSourceCreateWithURL(file as CFURL, nil), pixels(source) <= maxPixels,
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
}
