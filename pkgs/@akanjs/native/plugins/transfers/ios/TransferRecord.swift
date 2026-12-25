import Foundation

/// One transfer, kept as a file of its own until a page heard its end.
@MainActor
final class TransferRecord {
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
    var end: TransfersTransferEnd?

    init(plan: TransferPlan, options: [String: Any], scope: AkanNativeScope?) {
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
        end = json["end"].flatMap { try? TransfersTransferEnd(akanNative: $0, at: "end") }
    }

    static func all() -> [TransferRecord] {
        let files = (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? []
        return files.filter { $0.pathExtension == "json" }.compactMap { file in
            guard let data = try? Data(contentsOf: file), let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let record = TransferRecord(json)
            else {
                NSLog("[akan-native] transfers: %@ cannot be read and is dropped", file.lastPathComponent)
                try? FileManager.default.removeItem(at: file)
                return nil
            }
            return record
        }
    }

    var boundary: String { "akan-\(id)" }
    /// What an upload sends: the file itself, or the form around it.
    var body: URL { plan.form == nil ? plan.location : Self.folder.appendingPathComponent("\(id).form") }
    private var file: URL { Self.folder.appendingPathComponent("\(id).json") }

    func save() {
        var json: [String: Any] = ["id": id, "created": created.timeIntervalSince1970, "kind": plan.kind.rawValue, "options": options, "paused": paused, "bytes": bytes, "tries": tries]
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

    func dropBody() {
        if plan.form != nil { try? FileManager.default.removeItem(at: body) }
    }

    func forget() {
        dropBody()
        try? FileManager.default.removeItem(at: file)
    }

    func ended(_ result: TransfersTransferResult, status: Int? = nil, error: String? = nil, body: String? = nil) -> TransfersTransferEnd {
        TransfersTransferEnd(id: id, kind: plan.kind, url: plan.url, file: plan.file, result: result, status: status.map(Double.init), error: error, body: body)
    }

    var listed: TransfersTransfer {
        TransfersTransfer(id: id, kind: plan.kind, url: plan.url, file: plan.file, state: paused ? .paused : bytes > 0 ? .running : .waiting, bytes: bytes, total: total)
    }
}
