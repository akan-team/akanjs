import Foundation

struct StoredFile {
    let file: URL
    let name: String
    let mime: String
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

    let root: URL
    private let files = FileManager.default

    /// nil in an app without the App Group of `incoming.share`.
    init?(bundle: Bundle = .main) {
        guard let group = Self.group(bundle),
              let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)
        else { return nil }
        self.init(root: container.appendingPathComponent(Self.folder, isDirectory: true))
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
        guard let account else {
            if before != nil { try files.removeItem(at: marker) }
            return before != nil
        }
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

    /// Moves a finished tmp- folder in, for whoever is signed in.
    func add(_ folder: URL, id: String, item: [String: Any]) throws {
        try JSONSerialization.data(withJSONObject: item).write(to: folder.appendingPathComponent(Self.item))
        try Data().write(to: folder.appendingPathComponent(Self.new))
        if let account = signedIn { try Data(account.utf8).write(to: folder.appendingPathComponent(Self.account)) }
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
                return StoredFile(file: folder.appendingPathComponent(path), name: name, mime: mime)
            },
            skipped: skipped.compactMap { part in
                guard let name = part["name"], let reason = part["reason"] else { return nil }
                return StoredPart(name: name, reason: reason)
            }
        )
    }
}
