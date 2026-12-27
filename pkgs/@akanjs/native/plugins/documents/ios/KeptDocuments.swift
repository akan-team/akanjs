import Foundation

/// A right to a file of the person.
struct Kept: Sendable {
    let id: String
    /// Where the file was the last time in this run of the app, with the right to it.
    var url: URL?
    /// Finds the file again after a restart, also under another name or in another folder; nil: the right ends with the app.
    var bookmark: Data?
    var path: String
    let mime: String
    var account: String?

    var isLasting: Bool { bookmark != nil }

    //? Files answers a bookmark with "doesn't exist" for some milliseconds after a save has put another file there, so the
    //? address of this run comes first.
    func reached<T>(_ work: (DocumentFile) throws -> T) throws -> T {
        if let url, let answer = try Self.within(url, work) { return answer }
        guard let bookmark, let found = Self.resolve(bookmark), let answer = try Self.within(found, work) else { throw NoDocument.gone }
        return answer
    }

    /// While `file` is reached. A bookmark knows a file by its number, and a save puts one with another number there: the
    /// old bookmark finds that by its path alone, no longer under a new name.
    func renewed(_ file: DocumentFile) -> Kept {
        var next = self
        next.url = file.url
        next.bookmark = (try? file.url.bookmarkData()) ?? bookmark
        next.path = file.path
        return next
    }

    /// nil: it is not there any more.
    private static func within<T>(_ url: URL, _ work: (DocumentFile) throws -> T) throws -> T? {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        let file = DocumentFile(url)
        return file.isGone ? nil : try work(file)
    }

    private static func resolve(_ bookmark: Data) -> URL? {
        var isStale = false
        return try? URL(resolvingBookmarkData: bookmark, options: [.withoutUI, .withoutMounting], relativeTo: nil, bookmarkDataIsStale: &isStale)
    }
}

/// Application Support/akan-native-documents/documents.json: the documents of who is signed in, the last one opened
/// first. A bookmark is good on this device alone, so no backup carries it.
final class KeptDocuments: AkanNativeFileKeeper, @unchecked Sendable {
    /// KEPT_DOCUMENTS of ../src/common.ts.
    private static let kept = 100
    private static let answersWithin: TimeInterval = 3

    private struct Row: Codable {
        let id: String
        let bookmark: Data
        let path: String
        let mime: String
        let account: String?
    }

    private struct Stored: Codable {
        var v = 1
        let account: String?
        let documents: [Row]
    }

    private let list: URL
    private let mimeOf: @Sendable (URL) -> String
    private let lock = NSRecursiveLock()
    private var account: String?
    private var documents: [Kept] = []

    init(folder: URL, mimeOf: @escaping @Sendable (URL) -> String) {
        self.mimeOf = mimeOf
        list = folder.appendingPathComponent("documents.json")
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        var local = folder
        try? local.setResourceValues(values)
        guard let data = try? Data(contentsOf: list) else { return }
        do {
            let stored = try JSONDecoder().decode(Stored.self, from: data)
            account = stored.account
            documents = stored.documents.map { Kept(id: $0.id, bookmark: $0.bookmark, path: $0.path, mime: $0.mime, account: $0.account) }
        } catch { NSLog("[akan-native] documents: the list is unreadable, starting empty: \(error)") }
    }

    var signedIn: String? { locked { account } }

    func find(_ id: String) -> Kept? { locked { mine().first { $0.id == id } } }

    /// Those that still work, the last one opened first. A provider that does not answer in time holds nothing up.
    func recent() -> [AkanNativeKeptFile] {
        let listed = locked { mine() }
        let answers = Answers()
        let asked = DispatchGroup()
        for kept in listed {
            DispatchQueue.global(qos: .userInitiated).async(group: asked) {
                if let file = try? kept.reached({ (Self.shown(kept, $0, version: ""), $0.path) }) {
                    answers.add(kept.id, file)
                }
            }
        }
        _ = asked.wait(timeout: .now() + Self.answersWithin)
        let found = answers.all()
        var paths = Set<String>()
        return listed.compactMap { found[$0.id] }.filter { paths.insert($0.path).inserted }.map(\.file)
    }

    func open(_ kept: Kept, into copy: URL) throws -> AkanNativeKeptFile {
        try kept.reached { file in
            let version = try file.read(into: copy)
            let renewed = kept.renewed(file)
            replace(renewed, inFront: true)
            return Self.shown(renewed, file, version: version)
        }
    }

    func save(_ kept: Kept, _ content: Data, over version: String?) throws -> AkanNativeKeptFile {
        try kept.reached { file in
            guard file.isWritable else { throw NoDocument.refused }
            let version = try file.save(content, over: version)
            let renewed = kept.renewed(file)
            replace(renewed, inFront: false)
            return Self.shown(renewed, file, version: version)
        }
    }

    func keep(_ url: URL, copy: URL, for account: String?) -> AkanNativeKeptFile? {
        guard let version = try? DocumentFile.version(at: copy) else { return nil }
        let file = DocumentFile(url)
        let bookmark = try? url.bookmarkData()
        let kept: Kept? = locked {
            if let account, account != self.account { return nil }
            let known = mine().first { $0.path == file.path }
            let kept = Kept(
                id: known?.id ?? UUID().uuidString.lowercased(), url: url, bookmark: bookmark, path: file.path, mime: mimeOf(url), account: self.account
            )
            putFirst(kept)
            return kept
        }
        return kept.map { Self.shown($0, file, version: version) }
    }

    func read(_ id: String, version: String) -> AkanNativeKeptFile? {
        guard let kept = find(id) else { return nil }
        return try? kept.reached { Self.shown(kept, $0, version: version) }
    }

    func setAccount(_ next: String?) {
        locked {
            if next == account, next == nil || documents.allSatisfy({ $0.account != nil }) { return }
            account = next
            if let next { for index in documents.indices where documents[index].account == nil { documents[index].account = next } }
            write()
        }
    }

    /// What came while nobody was signed in stays for who signs in next.
    func forget() {
        locked {
            documents = documents.filter { $0.account == nil }
            //? A full disk still deletes: a shorter list written there would leave the last person's.
            try? FileManager.default.removeItem(at: list)
            if !documents.isEmpty { write() }
        }
    }

    private static func shown(_ kept: Kept, _ file: DocumentFile, version: String) -> AkanNativeKeptFile {
        AkanNativeKeptFile(id: kept.id, name: file.name, writable: file.isWritable, lasting: kept.isLasting, version: version)
    }

    private func mine() -> [Kept] { documents.filter { $0.account == account } }

    private func replace(_ kept: Kept, inFront: Bool) {
        locked {
            guard let index = documents.firstIndex(where: { $0.id == kept.id }) else { return } // they signed out meanwhile
            var next = kept
            next.account = documents[index].account
            documents[index] = next
            if inFront { putFirst(next) } else { write() }
        }
    }

    private func putFirst(_ kept: Kept) {
        documents = Array(([kept] + documents.filter { $0.id != kept.id }).prefix(Self.kept))
        write()
    }

    /// One that ends with the app is not written down.
    private func write() {
        let rows = documents.compactMap { one in
            one.bookmark.map { Row(id: one.id, bookmark: $0, path: one.path, mime: one.mime, account: one.account) }
        }
        do { try JSONEncoder().encode(Stored(account: account, documents: rows)).write(to: list, options: .atomic) } catch {
            NSLog("[akan-native] documents: the list could not be written: \(error)")
        }
    }

    private func locked<T>(_ work: () -> T) -> T {
        lock.lock()
        defer { lock.unlock() }
        return work()
    }
}

private final class Answers: @unchecked Sendable {
    typealias Answer = (file: AkanNativeKeptFile, path: String)
    private let lock = NSLock()
    private var answers: [String: Answer] = [:]

    func add(_ id: String, _ answer: Answer) { lock.withLock { answers[id] = answer } }
    func all() -> [String: Answer] { lock.withLock { answers } }
}
