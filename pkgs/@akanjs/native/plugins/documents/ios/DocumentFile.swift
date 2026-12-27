import CryptoKit
import Foundation

/// Why there is no document: DocumentProblem of ../src/common.ts.
enum NoDocument: String, Error {
    case changed, gone, refused, size

    /// What the system says of a file it does not hand over.
    static func of(_ error: any Error) -> NoDocument {
        if let error = error as? NoDocument { return error }
        let known = error as NSError
        guard known.domain == NSCocoaErrorDomain else { return .refused }
        switch known.code {
        case NSFileNoSuchFileError, NSFileReadNoSuchFileError: return .gone
        case NSFileWriteOutOfSpaceError: return .size
        default: return .refused
        }
    }
}

/// A file of the person, reached between start- and stopAccessingSecurityScopedResource.
struct DocumentFile {
    let url: URL
    private let files = FileManager.default

    init(_ url: URL) { self.url = url }

    var name: String { url.lastPathComponent }
    var path: String { url.resolvingSymlinksInPath().path }
    var isWritable: Bool { files.isWritableFile(atPath: url.path) }

    //? A bookmark follows a file into the folder of deleted ones, where Files keeps it for 30 days. "Promised": one that
    //? iCloud holds and has not brought here yet is no missing one.
    var isGone: Bool { url.pathComponents.contains(".Trash") || (try? url.checkPromisedItemIsReachable()) != true }

    /// iCloud and other providers give a file another time once they have it, so the content itself is compared.
    static func version(of content: Data) -> String {
        SHA256.hash(data: content).prefix(16).map { String(format: "%02x", $0) }.joined()
    }

    static func version(at copy: URL) throws -> String { version(of: try Data(contentsOf: copy, options: .mappedIfSafe)) }

    func read(into copy: URL) throws -> String {
        try coordinated(writing: false) { try files.copyItem(at: $0, to: copy) }
        return try Self.version(at: copy)
    }

    /// The new content is written beside the old one and takes its place, so a failure leaves the file as it was.
    /// `version` nil: over whatever the file holds now.
    func save(_ content: Data, over version: String?) throws -> String {
        try coordinated(writing: true) { target in
            if let version, try Self.version(at: target) != version { throw NoDocument.changed }
            let folder = try files.url(for: .itemReplacementDirectory, in: .userDomainMask, appropriateFor: target, create: true)
            defer { try? files.removeItem(at: folder) }
            let next = folder.appendingPathComponent(target.lastPathComponent)
            try content.write(to: next)
            let written = try FileHandle(forWritingTo: next)
            try written.synchronize()
            try written.close()
            _ = try files.replaceItemAt(target, withItemAt: next)
        }
        return Self.version(of: content)
    }

    //? .forMerging: an app that has the file open writes its changes down first, and they are seen here. .forReplacing is
    //? for another file in the place of this one (NSFileCoordinator.h).
    private func coordinated(writing: Bool, _ work: (URL) throws -> Void) throws {
        var refused: NSError?
        var failure: (any Error)?
        let access = { (url: URL) in
            do { try work(url) } catch { failure = error }
        }
        let coordinator = NSFileCoordinator()
        if writing {
            coordinator.coordinate(writingItemAt: url, options: .forMerging, error: &refused, byAccessor: access)
        } else {
            coordinator.coordinate(readingItemAt: url, error: &refused, byAccessor: access)
        }
        if let error = failure ?? refused { throw error }
    }
}
