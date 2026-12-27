import Foundation

/// A push's file by address, straight to disk: iOS gives the extension about 30 seconds and 24 MB of memory.
enum AkanPushDownload {
    private static let chunkBytes = 64 * 1024

    /// nil without a whole file of at most `maxBytes` in `seconds`. Whoever asked removes it. `kept` answers the next push
    /// with the same address from the phone.
    static func file(_ url: URL, maxBytes: Int, seconds: TimeInterval, kept: Bool) async -> URL? {
        let settings = URLSessionConfiguration.ephemeral
        // The limit for all of it: a request's own starts again with every packet.
        settings.timeoutIntervalForResource = seconds
        settings.timeoutIntervalForRequest = seconds
        settings.httpShouldSetCookies = false
        settings.httpCookieStorage = nil
        settings.urlCache = kept ? .shared : nil
        let session = URLSession(configuration: settings)
        defer { session.finishTasksAndInvalidate() }
        let file = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        if (try? await write(url, to: file, maxBytes: maxBytes, session)) == true { return file }
        try? FileManager.default.removeItem(at: file)
        return nil
    }

    private static func write(_ url: URL, to file: URL, maxBytes: Int, _ session: URLSession) async throws -> Bool {
        let (stream, response) = try await session.bytes(from: url)
        defer { stream.task.cancel() }
        guard (response as? HTTPURLResponse)?.statusCode == 200, response.expectedContentLength <= maxBytes else { return false }
        try Data().write(to: file)
        let out = try FileHandle(forWritingTo: file)
        defer { try? out.close() }
        var chunk = Data(capacity: chunkBytes)
        var written = 0
        for try await byte in stream {
            chunk.append(byte)
            guard chunk.count == chunkBytes else { continue }
            written += chunk.count
            if written > maxBytes { return false }
            try out.write(contentsOf: chunk)
            chunk.removeAll(keepingCapacity: true)
        }
        try out.write(contentsOf: chunk)
        return written + chunk.count <= maxBytes
    }
}
