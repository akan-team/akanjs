import Foundation

struct StoredFile {
    let file: URL
    let name: String
    let mime: String
    /// Its id and version in the documents plugin.
    var document: StoredDocument?
}

struct StoredDocument: Equatable {
    let id: String
    let version: String
}

struct StoredPart {
    let name: String
    let reason: String
}

struct StoredItem {
    let id: String
    let kind: String
    let at: Double
    let title: String?
    let text: String?
    let url: String?
    let files: [StoredFile]
    let skipped: [StoredPart]
}

/// <App Group>/akan-native-inbox, written by the share extension and read by the app, in the layout of
/// android/IncomingInbox.kt: a folder for each item with item.json, its files, `new` until the page heard of it and
/// `account` once it is somebody's, and beside them `account`, who is signed in. The extension writes an item into a
/// tmp- folder and renames it, so the other process never reads a half-copied one.
struct IncomingInbox {
    static let tmp = "tmp-"
    private static let folder = "akan-native-inbox"
    private static let account = "account"
    private static let new = "new"
    private static let item = "item.json"
    private static let keptFor: TimeInterval = 7 * 24 * 60 * 60
    //? The extension copies in a process of its own, so a tmp- folder is a leftover only once no copy can still be at it.
    private static let copiesFor: TimeInterval = 60 * 60
    private static let maxBytes: Int64 = 500 * 1024 * 1024
    private static let keptFree: Int64 = 100 * 1024 * 1024

    let root: URL
    private let files = FileManager.default

    /// nil in an app without the App Group of `incoming.share`.
    init?(bundle: Bundle = .main) {
        guard let group = Self.group(bundle),
              let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)
        else { return nil }
        self.init(root: container.appendingPathComponent(Self.folder, isDirectory: true))
    }

    /// The app's own, which an app that only opens files keeps in its own container. An app that has the App Group since
    /// a later version takes along what waits there.
    static func ofApp(opensFiles: Bool) -> IncomingInbox? {
        let own = URL.applicationSupportDirectory.appendingPathComponent(folder, isDirectory: true)
        guard let shared = IncomingInbox() else { return opensFiles ? IncomingInbox(root: own) : nil }
        for item in (try? FileManager.default.contentsOfDirectory(at: own, includingPropertiesForKeys: nil)) ?? [] {
            try? FileManager.default.moveItem(at: item, to: shared.root.appendingPathComponent(item.lastPathComponent))
        }
        try? FileManager.default.removeItem(at: own)
        return shared
    }

    init(root: URL) {
        self.root = root
        try? files.createDirectory(at: root, withIntermediateDirectories: true)
        var kept = root
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? kept.setResourceValues(values)
    }

    static func group(_ bundle: Bundle = .main) -> String? {
        bundle.object(forInfoDictionaryKey: "AkanNativeAppGroup") as? String
    }

    /// The Darwin notification by which one process tells the other that an item came.
    static func arrived(_ group: String) -> CFString { "\(group).akan.incoming" as CFString }

    /// The identifiers of the notifications the extension posts.
    static let notice = "akan-incoming-"

    var signedIn: String? { mark(root) }

    func list() -> [StoredItem] {
        let account = signedIn
        return items().filter { mark($0) == account }.compactMap(read).sorted { $0.at < $1.at }
    }

    func done(_ id: String) {
        guard let folder = items().first(where: { $0.lastPathComponent == id }) else { return }
        try? files.removeItem(at: folder)
    }

    /// True when the list the page sees is another one now.
    func setAccount(_ account: String?) throws -> Bool {
        let before = signedIn
        let marker = root.appendingPathComponent(Self.account)
        //? First: on a full disk the inbox is nobody's, not still that of the one before.
        if before != nil, account != before { try files.removeItem(at: marker) }
        guard let account else { return before != nil }
        if account != before { try Data(account.utf8).write(to: marker, options: .atomic) }
        let unclaimed = items().filter { mark($0) == nil }
        for folder in unclaimed {
            try Data(account.utf8).write(to: folder.appendingPathComponent(Self.account), options: .atomic)
            try Data().write(to: folder.appendingPathComponent(Self.new)) // its page may have led to the sign-in, so it opens again
        }
        return account != before || !unclaimed.isEmpty
    }

    func takeArrived() -> Int {
        let account = signedIn
        return items().filter { folder in
            mark(folder) == account && (try? files.removeItem(at: folder.appendingPathComponent(Self.new))) != nil
        }.count
    }

    /// What an ended extension left half copied, and what nobody asked for in seven days.
    func clean(now: Date = Date()) {
        for folder in folders() where folder.lastPathComponent.hasPrefix(Self.tmp) {
            if now.timeIntervalSince(changed(folder)) > Self.copiesFor { try? files.removeItem(at: folder) }
        }
        for folder in items() {
            let at = read(folder).map { Date(timeIntervalSince1970: $0.at / 1000) } ?? changed(folder)
            if now.timeIntervalSince(at) > Self.keptFor { try? files.removeItem(at: folder) }
        }
    }

    /// Bytes a file may have to be taken in: the app and the share extension fill one inbox.
    func room() -> Int64 {
        let kept = files.enumerator(at: root, includingPropertiesForKeys: [.fileSizeKey])?.allObjects as? [URL] ?? []
        let free = (try? root.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey]).volumeAvailableCapacityForImportantUsage) ?? 0
        return min(Self.maxBytes - kept.reduce(0) { $0 + Self.size($1) }, free - Self.keptFree)
    }

    static func size(_ file: URL) -> Int64 {
        Int64((try? file.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0)
    }

    static func isFull(_ error: any Error) -> Bool {
        let error = error as NSError
        return error.domain == NSCocoaErrorDomain && error.code == NSFileWriteOutOfSpaceError
    }

    /// Takes in a file the system opened the app with, as `mime`; nil: the app takes none like it. `account`: who was
    /// signed in then, a file from iCloud may take minutes. `keep`: the documents plugin takes the sender's own file, whose
    /// copy the page reads.
    func open(_ url: URL, as mime: String?, for account: String?, keep: ((URL, _ copy: URL) -> StoredDocument?)? = nil) throws {
        let id = UUID().uuidString.lowercased()
        let folder = root.appendingPathComponent(Self.tmp + id, isDirectory: true)
        try files.createDirectory(at: folder, withIntermediateDirectories: true)
        let name = url.lastPathComponent
        var item: [String: Any] = ["v": 1, "kind": "open", "at": Date().timeIntervalSince1970 * 1000, "files": [], "skipped": []]
        if let mime {
            let ending = url.pathExtension.filter { $0.isASCII && ($0.isLetter || $0.isNumber) }.prefix(8)
            let file = ending.isEmpty ? "0" : "0.\(ending)"
            do {
                let kept = try take(url, to: folder.appendingPathComponent(file), within: room(), keep: keep)
                var stored = ["file": file, "name": name, "mime": mime]
                if let kept { stored.merge(["document": kept.id, "version": kept.version]) { $1 } }
                item["files"] = [stored]
            } catch {
                if Self.isHandedOver(url) { try? files.removeItem(at: url) }
                item["skipped"] = [["name": name, "reason": Self.isFull(error) ? "size" : "unreadable"]]
            }
        } else {
            if Self.isHandedOver(url) { try? files.removeItem(at: url) }
            item["skipped"] = [["name": name, "reason": "type"]]
        }
        try add(folder, id: id, item: item, for: account)
    }

    //? iOS hands over the sender's own file, readable between these two calls, or a copy it puts into the app's
    //? Documents/Inbox, which only the app empties.
    private func take(_ url: URL, to target: URL, within room: Int64, keep: ((URL, URL) -> StoredDocument?)?) throws -> StoredDocument? {
        let fits = { (file: URL) in if Self.size(file) > room { throw CocoaError(.fileWriteOutOfSpace) } }
        if Self.isHandedOver(url) {
            try fits(url)
            try files.moveItem(at: url, to: target)
            return nil
        }
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        var refused: NSError?
        var failure: (any Error)?
        NSFileCoordinator().coordinate(readingItemAt: url, error: &refused) { readable in
            do {
                try fits(readable)
                try files.copyItem(at: readable, to: target)
            } catch { failure = error }
        }
        if let error = failure ?? refused { throw error }
        return keep?(url, target)
    }

    private static func isHandedOver(_ url: URL) -> Bool {
        let handed = URL.documentsDirectory.appendingPathComponent("Inbox", isDirectory: true).resolvingSymlinksInPath().path + "/"
        return url.resolvingSymlinksInPath().path.hasPrefix(handed)
    }

    /// Moves a finished tmp- folder in, for `account` or, when nobody was signed in, for who is now.
    func add(_ folder: URL, id: String, item: [String: Any], for account: String?) throws {
        try JSONSerialization.data(withJSONObject: item).write(to: folder.appendingPathComponent(Self.item))
        try Data().write(to: folder.appendingPathComponent(Self.new))
        if let owner = account ?? signedIn { try Data(owner.utf8).write(to: folder.appendingPathComponent(Self.account)) }
        try files.moveItem(at: folder, to: root.appendingPathComponent(id, isDirectory: true))
    }

    private func folders() -> [URL] {
        (try? files.contentsOfDirectory(at: root, includingPropertiesForKeys: [.isDirectoryKey])) ?? []
    }

    private func items() -> [URL] {
        folders().filter { $0.hasDirectoryPath && !$0.lastPathComponent.hasPrefix(Self.tmp) }
    }

    private func mark(_ folder: URL) -> String? {
        guard let text = try? String(contentsOf: folder.appendingPathComponent(Self.account), encoding: .utf8) else { return nil }
        return text.isEmpty ? nil : text
    }

    private func changed(_ folder: URL) -> Date {
        (try? folder.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
    }

    private func read(_ folder: URL) -> StoredItem? {
        guard let data = try? Data(contentsOf: folder.appendingPathComponent(Self.item)),
              let item = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let kind = item["kind"] as? String, let at = item["at"] as? Double
        else { return nil }
        let files = item["files"] as? [[String: String]] ?? []
        let skipped = item["skipped"] as? [[String: String]] ?? []
        return StoredItem(
            id: folder.lastPathComponent,
            kind: kind,
            at: at,
            title: item["title"] as? String,
            text: item["text"] as? String,
            url: item["url"] as? String,
            files: files.compactMap { file in
                guard let path = file["file"], let name = file["name"], let mime = file["mime"] else { return nil }
                let document = file["document"].flatMap { id in file["version"].map { StoredDocument(id: id, version: $0) } }
                return StoredFile(file: folder.appendingPathComponent(path), name: name, mime: mime, document: document)
            },
            skipped: skipped.compactMap { part in
                guard let name = part["name"], let reason = part["reason"] else { return nil }
                return StoredPart(name: name, reason: reason)
            }
        )
    }
}
