import Foundation

/// A checked transfer (src/common.ts checkPlan has the same rules).
struct TransferPlan: Sendable {
    let kind: TransfersTransferKind
    let url: String
    let method: String
    let headers: [(name: String, value: String)]
    let file: TransfersTransferFile
    private let form: TransfersTransferForm?
    private let parts: TransfersTransferParts?
    let forget: Bool
    private let unmetered: Bool

    init(_ args: TransfersDownloadOptions) throws {
        try self.init(.download, args.url, "GET", args.headers, args.to, args.network, args.title)
    }

    init(_ args: TransfersUploadOptions) throws {
        try self.init(.upload, args.url, args.method?.rawValue ?? "POST", args.headers, args.from, args.network, args.title, args.form, args.parts, args.forget ?? false)
    }

    private init(_ kind: TransfersTransferKind, _ url: String, _ method: String, _ headers: [String: String]?, _ file: TransfersTransferFile,
                 _ network: TransfersTransferNetwork?, _ title: String?, _ form: TransfersTransferForm? = nil, _ parts: TransfersTransferParts? = nil, _ forget: Bool = false) throws
    {
        guard let canonical = HttpUrl.canonical(url) else {
            throw HttpFailure(.invalidArgs, "\(url) is not an http or https URL akan-native can request")
        }
        let headers = try HttpPlan.headers(headers)
        let names = Set(headers.map { $0.name.lowercased() })
        guard !names.contains("range") else { throw HttpFailure(.invalidArgs, "header Range is set by the transfer") }
        guard form == nil || !names.contains("content-type") else { throw HttpFailure(.invalidArgs, "header Content-Type is set by the form") }
        guard form.map({ !$0.field.isEmpty }) ?? true else { throw HttpFailure(.invalidArgs, "form.field must be a text") }
        guard title.map({ !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }) ?? true else { throw HttpFailure(.invalidArgs, "title must be a text") }
        if let parts {
            guard form != nil else { throw HttpFailure(.invalidArgs, "parts need a form") }
            guard parts.size >= 1, parts.size == parts.size.rounded() else { throw HttpFailure(.invalidArgs, "parts.size must be a number of bytes") }
            guard !parts.field.isEmpty else { throw HttpFailure(.invalidArgs, "parts.field must be a text") }
        }
        self.kind = kind
        self.url = canonical
        self.method = method
        self.headers = headers
        self.file = try Self.inside(file)
        self.form = form
        self.parts = parts
        self.forget = forget
        unmetered = network == .unmetered
    }

    private static func inside(_ file: TransfersTransferFile) throws -> TransfersTransferFile {
        guard !file.path.hasPrefix("/"), !file.path.contains("\\"), !file.path.contains("\0") else {
            throw HttpFailure(.invalidArgs, "path must be a path inside its base, with \"/\" between the folders")
        }
        let parts = file.path.split(separator: "/").filter { $0 != "." }
        guard !parts.isEmpty, !parts.contains("..") else {
            throw HttpFailure(.invalidArgs, "path must name a file inside its base (got \(file.path))")
        }
        return TransfersTransferFile(base: file.base, path: parts.joined(separator: "/"))
    }

    /// Where the file is; the folders are the filesystem plugin's.
    var location: URL {
        let folder: FileManager.SearchPathDirectory = file.base == .data ? .applicationSupportDirectory : .cachesDirectory
        return FileManager.default.urls(for: folder, in: .userDomainMask)[0]
            .appendingPathComponent("files", isDirectory: true).appendingPathComponent(file.path)
    }

    var isForm: Bool { form != nil }

    /// The bytes of the file each request sends; nil for the whole of it.
    func cuts(of length: Int) throws -> [Range<Int>?] {
        guard let parts else { return [nil] }
        let size = Int(min(parts.size, Double(max(length, 1))))
        guard length <= size * Self.maxParts else {
            throw HttpFailure(.invalidArgs, "parts of \(size) bytes make more than \(Self.maxParts) parts of \(file.path)")
        }
        return stride(from: 0, to: max(length, 1), by: size).map { $0..<min($0 + size, length) }
    }

    private static let maxParts = 1000

    /// A download takes the place of a file and of nothing else: FileManager removes a folder with all that is in it.
    var isFolder: Bool {
        var folder: ObjCBool = false
        return FileManager.default.fileExists(atPath: location.path, isDirectory: &folder) && folder.boolValue
    }

    func request(boundary: String) -> URLRequest? {
        guard let target = URL(string: url) else { return nil }
        var request = URLRequest(url: target)
        request.httpMethod = method
        request.cachePolicy = .reloadIgnoringLocalCacheData
        for header in headers { request.setValue(header.value, forHTTPHeaderField: header.name) }
        if kind == .upload, form != nil {
            request.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")
        } else if kind == .upload, request.value(forHTTPHeaderField: "Content-Type") == nil {
            request.setValue("application/octet-stream", forHTTPHeaderField: "Content-Type")
        }
        if unmetered {
            request.allowsExpensiveNetworkAccess = false
            request.allowsConstrainedNetworkAccess = false
        }
        return request
    }

    /// Writes the form around the file, or a part of it, to `body`: a background session sends files only.
    func writeForm(to body: URL, boundary: String, index: Int, cut: Range<Int>?) throws {
        guard let form else { return }
        var fields = form.fields ?? [:]
        if let parts { fields[parts.field] = String(index) }
        // By scalar: "\r\n" is one Character.
        let name = { (text: String) in
            text.unicodeScalars.map { $0 == "\n" ? "%0A" : $0 == "\r" ? "%0D" : $0 == "\"" ? "%22" : String($0) }.joined()
        }
        let type = (form.type ?? "application/octet-stream").filter { !$0.isNewline }
        var head = ""
        for (key, value) in fields.sorted(by: { $0.key < $1.key }) {
            head += "--\(boundary)\r\nContent-Disposition: form-data; name=\"\(name(key))\"\r\n\r\n\(value)\r\n"
        }
        head += "--\(boundary)\r\nContent-Disposition: form-data; name=\"\(name(form.field))\"; filename=\"\(name(form.fileName ?? location.lastPathComponent))\"\r\nContent-Type: \(type)\r\n\r\n"
        guard FileManager.default.createFile(atPath: body.path, contents: Data(head.utf8)) else { throw HttpFailure(.internalError, "the form could not be written") }
        let source = try FileHandle(forReadingFrom: location)
        let out = try FileHandle(forWritingTo: body)
        defer {
            try? source.close()
            try? out.close()
        }
        try out.seekToEnd()
        try source.seek(toOffset: UInt64(cut?.lowerBound ?? 0))
        var left = cut?.count ?? .max
        while left > 0, let chunk = try source.read(upToCount: min(left, 1 << 20)), !chunk.isEmpty {
            try out.write(contentsOf: chunk)
            left -= chunk.count
        }
        try out.write(contentsOf: Data("\r\n--\(boundary)--\r\n".utf8))
    }
}
