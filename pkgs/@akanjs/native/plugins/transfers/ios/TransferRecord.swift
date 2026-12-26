import Foundation

/// One transfer, kept as a file of its own until a page heard its end.
@MainActor
final class TransferRecord {
    /// One request of it: a download and a whole upload have a single one, an upload in parts one for each.
    struct Piece {
        let index: Int
        let cut: Range<Int>?
        let name: String
        let body: URL
    }

    static let folder: URL = {
        var url = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("akan-native-transfers", isDirectory: true)
        try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? url.setResourceValues(values)
        return url
    }()

    let id: String
    let created: Date
    let plan: TransferPlan
    /// The app's scope when the page asked: iOS follows redirects by itself, so the last URL is checked at the end.
    let scope: AkanNativeScope?
    private let options: [String: Any]
    var paused = false
    var bytes = 0.0
    var total: Double?
    var tries = 0
    /// The pieces that arrived.
    var sent: Set<Int> = []
    private let length: Int
    var end: TransfersTransferEnd?

    init(plan: TransferPlan, options: [String: Any], scope: AkanNativeScope?, length: Int = 0) {
        self.length = length
        id = UUID().uuidString.lowercased()
        created = Date()
        self.plan = plan
        self.options = options
        self.scope = scope
    }

    private init?(_ json: [String: Any]) {
        guard let id = json["id"] as? String, let created = json["created"] as? Double, let options = json["options"] as? [String: Any],
              let plan = json["kind"] as? String == "upload"
              ? try? TransferPlan(TransfersUploadOptions(akanNative: options, at: "options"))
              : try? TransferPlan(TransfersDownloadOptions(akanNative: options, at: "options"))
        else { return nil }
        self.id = id
        self.created = Date(timeIntervalSince1970: created)
        self.options = options
        self.plan = plan
        scope = (json["scope"] as? [String: Any]).map { AkanNativeScope(allow: $0["allow"] as? [[String: String]], deny: $0["deny"] as? [[String: String]] ?? []) }
        paused = json["paused"] as? Bool ?? false
        bytes = json["bytes"] as? Double ?? 0
        total = json["total"] as? Double
        tries = json["tries"] as? Int ?? 0
        sent = Set(json["sent"] as? [Int] ?? [])
        length = json["length"] as? Int ?? 0
        end = json["end"].flatMap { try? TransfersTransferEnd(akanNative: $0, at: "end") }
    }

    private static var files: [URL] { (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? [] }

    /// Forms of an upload whose app ended while they were written, together as large as the file: nothing would send them.
    static func dropStrayForms() {
        let ids = Set(files.filter { $0.pathExtension == "json" }.map { $0.deletingPathExtension().lastPathComponent })
        for file in files where file.pathExtension == "form" && !ids.contains(String(file.lastPathComponent.prefix { $0 != "#" && $0 != "." })) {
            try? FileManager.default.removeItem(at: file)
        }
    }

    /// nil: iOS keeps files shut from a start of the phone until it was unlocked once, and may start the app for a place before.
    static func all() -> [TransferRecord]? {
        let kept = files.filter { $0.pathExtension == "json" }
        let read = kept.compactMap { file in (try? Data(contentsOf: file)).map { (file, $0) } }
        guard read.count == kept.count else { return nil }
        return read.compactMap { file, data in
            guard let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any], let record = TransferRecord(json) else {
                NSLog("[akan-native] transfers: %@ cannot be read and is dropped", file.lastPathComponent)
                try? FileManager.default.removeItem(at: file)
                return nil
            }
            return record
        }
    }

    /// Nobody waits for its end, but the person has to hear that it was refused.
    var lost: Bool { plan.forget && end?.result == .failed }

    var boundary: String { "akan-\(id)" }
    private(set) lazy var pieces: [Piece] = ((try? plan.cuts(of: length)) ?? [nil]).enumerated().map { index, cut in
        let name = cut == nil ? id : "\(id)#\(index)"
        return Piece(index: index, cut: cut, name: name, body: plan.isForm ? Self.folder.appendingPathComponent("\(name).form") : plan.location)
    }
    var left: [Piece] { pieces.filter { !sent.contains($0.index) } }
    private var file: URL { Self.folder.appendingPathComponent("\(id).json") }

    func save() {
        var json: [String: Any] = ["id": id, "created": created.timeIntervalSince1970, "kind": plan.kind.rawValue, "options": options, "paused": paused, "bytes": bytes, "tries": tries, "sent": Array(sent), "length": length]
        if let total { json["total"] = total }
        if let end { json["end"] = end.akanNativeJSON }
        if let scope {
            var kept: [String: Any] = ["deny": scope.deny]
            if let allow = scope.allow { kept["allow"] = allow }
            json["scope"] = kept
        }
        guard let data = try? JSONSerialization.data(withJSONObject: json) else { return }
        try? data.write(to: file, options: .atomic)
    }

    func dropBodies() {
        for piece in pieces { dropBody(piece) }
    }

    func dropBody(_ piece: Piece) { if plan.isForm { try? FileManager.default.removeItem(at: piece.body) } }

    func forget() {
        dropBodies()
        try? FileManager.default.removeItem(at: file)
    }

    func ended(_ result: TransfersTransferResult, status: Int? = nil, error: String? = nil, body: String? = nil) -> TransfersTransferEnd {
        TransfersTransferEnd(id: id, kind: plan.kind, url: plan.url, file: plan.file, result: result, status: status.map(Double.init), error: error, body: body)
    }

    var listed: TransfersTransfer {
        TransfersTransfer(id: id, kind: plan.kind, url: plan.url, file: plan.file, state: lost ? .failed : paused ? .paused : bytes > 0 ? .running : .waiting, bytes: bytes, total: total)
    }
}
