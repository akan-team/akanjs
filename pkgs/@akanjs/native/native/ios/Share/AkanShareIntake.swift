import Foundation
import ImageIO
import UniformTypeIdentifiers
#if canImport(AppKit)
import AppKit
#else
import UIKit
#endif

/// Copies a share into the inbox, file to file: a share extension has far less memory than an app, and a photo or a
/// video read into it would end it.
@MainActor
final class AkanShareIntake {
    enum Outcome {
        /// `left`: the names of what was left out.
        case saved(left: [String])
        case nothingTaken
    }

    private let inbox: IncomingInbox
    private let rules: AkanShareRules
    /// A Mac says where a file lies and gives the copy it makes of one a name of its own; a phone hands over a copy.
    private let byAddress: Bool
    private let id = UUID().uuidString.lowercased()
    private var loading: Progress?
    private var cancelled = false

    init(inbox: IncomingInbox, rules: AkanShareRules, byAddress: Bool = false) {
        self.inbox = inbox
        self.rules = rules
        self.byAddress = byAddress
    }

    func cancel() {
        cancelled = true
        loading?.cancel()
    }

    func save(_ items: [NSExtensionItem]) async throws -> Outcome {
        inbox.clean()
        let account = inbox.signedIn
        let folder = inbox.root.appendingPathComponent(IncomingInbox.tmp + id, isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        do {
            let outcome = try await fill(folder, items, for: account)
            if case .nothingTaken = outcome { try? FileManager.default.removeItem(at: folder) }
            return outcome
        } catch {
            try? FileManager.default.removeItem(at: folder)
            throw error
        }
    }

    private func fill(_ folder: URL, _ items: [NSExtensionItem], for account: String?) async throws -> Outcome {
        var texts: [String] = []
        var links: [String] = []
        var files: [[String: String]] = []
        var skipped: [[String: String]] = []
        for provider in items.flatMap({ $0.attachments ?? [] }) {
            switch Self.part(provider, rules) {
            case .link:
                guard let url = await load(URL.self, from: provider) else { break }
                if url.scheme?.lowercased().hasPrefix("http") == true { links.append(url.absoluteString) } else { texts.append(url.absoluteString) }
            case .text:
                if let text = await words(of: provider) { texts.append(text) }
            case .notTaken:
                skipped.append(["name": await named(provider), "reason": "type"])
            case let .file(type, mime):
                if files.count >= rules.maxFiles {
                    skipped.append(["name": await named(provider), "reason": "count"])
                    continue
                }
                switch await copy(provider, type, mime, to: folder, number: files.count) {
                case let .success(file): files.append(file)
                case let .failure(refusal): skipped.append(["name": refusal.name, "reason": refusal.reason])
                }
            }
            if cancelled { throw CancellationError() }
        }
        let words = AkanShareWords.compose(
            title: items.lazy.compactMap(\.attributedTitle?.string).first,
            content: items.lazy.compactMap(\.attributedContentText?.string).first,
            texts: texts,
            links: links,
            withFiles: !files.isEmpty,
            rules: rules
        )
        if words.refused { skipped.append(["name": "text", "reason": "type"]) }
        if files.isEmpty, words.text == nil, words.url == nil { return .nothingTaken }
        var item: [String: Any] = ["v": 1, "kind": "share", "at": (Date().timeIntervalSince1970 * 1000).rounded(), "files": files, "skipped": skipped]
        item["title"] = words.title
        item["text"] = words.text
        item["url"] = words.url
        try inbox.add(folder, id: id, item: item, for: account)
        return .saved(left: skipped.compactMap { $0["name"] })
    }

    private static func part(_ provider: NSItemProvider, _ rules: AkanShareRules) -> AkanSharePart {
        AkanSharePart.of(
            types: provider.registeredTypeIdentifiers,
            isFile: provider.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier)
                || !provider.registeredTypeIdentifiers(fileOptions: .openInPlace).isEmpty,
            hasText: provider.canLoadObject(ofClass: NSString.self) || isRichText(provider),
            accepts: rules.files
        )
    }

    private func load<T: _ObjectiveCBridgeable & Sendable>(_ type: T.Type, from provider: NSItemProvider) async -> T?
    where T._ObjectiveCType: NSItemProviderReading {
        await withCheckedContinuation { next in
            loading = provider.loadObject(ofClass: type) { value, _ in next.resume(returning: value) }
        }
    }

    //? A Mac's text view hands over a selection as RTF alone, which no string is loaded from.
    private static func isRichText(_ provider: NSItemProvider) -> Bool {
        provider.hasItemConformingToTypeIdentifier(UTType.rtf.identifier)
    }

    private func words(of provider: NSItemProvider) async -> String? {
        if provider.canLoadObject(ofClass: NSString.self), let text = await load(String.self, from: provider) { return text }
        guard Self.isRichText(provider) else { return nil }
        let data: Data? = await withCheckedContinuation { next in
            loading = provider.loadDataRepresentation(forTypeIdentifier: UTType.rtf.identifier) { data, _ in next.resume(returning: data) }
        }
        let options: [NSAttributedString.DocumentReadingOptionKey: Any] = [.documentType: NSAttributedString.DocumentType.rtf]
        return data.flatMap { try? NSAttributedString(data: $0, options: options, documentAttributes: nil) }?.string
    }

    private func address(of provider: NSItemProvider) async -> URL? {
        guard byAddress, provider.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier) else { return nil }
        return await load(URL.self, from: provider).flatMap { $0.isFileURL ? $0 : nil }
    }

    private func named(_ provider: NSItemProvider) async -> String {
        if let name = provider.suggestedName { return Self.name(name) }
        return Self.name(await address(of: provider)?.lastPathComponent)
    }

    private struct Refusal: Error {
        let name: String
        let reason: String
    }

    private func copy(_ provider: NSItemProvider, _ type: String, _ mime: String?, to folder: URL, number: Int) async -> Result<[String: String], Refusal> {
        let accepts = rules.files
        let room = inbox.room()
        if let address = await address(of: provider),
           let taken = await Self.take(at: address, mime, accepts, room, folder, number) { return taken }
        let fallback = await named(provider)
        return await withCheckedContinuation { next in
            //? The file lives only until this handler returns, so it is copied in it.
            loading = provider.loadFileRepresentation(forTypeIdentifier: type) { source, _ in
                guard let source else { return next.resume(returning: .failure(Refusal(name: fallback, reason: "unreadable"))) }
                next.resume(returning: Self.take(source, mime, accepts, room, folder, number))
            }
        }
    }

    /// nil where the file cannot be read by its address.
    nonisolated private static func take(at address: URL, _ mime: String?, _ accepts: [String], _ room: Int64, _ folder: URL, _ number: Int) async -> Result<[String: String], Refusal>? {
        let scoped = address.startAccessingSecurityScopedResource()
        defer { if scoped { address.stopAccessingSecurityScopedResource() } }
        var taken: Result<[String: String], Refusal>?
        NSFileCoordinator().coordinate(readingItemAt: address, error: nil) { taken = take($0, mime, accepts, room, folder, number) }
        if case let .failure(refusal) = taken, refusal.reason == "unreadable" { return nil }
        return taken
    }

    nonisolated private static func take(_ source: URL, _ known: String?, _ accepts: [String], _ room: Int64, _ folder: URL, _ number: Int) -> Result<[String: String], Refusal> {
        let name = name(source.lastPathComponent)
        let mime = known ?? mime(of: source)
        guard SharedText.takesType(accepts, mime) else { return .failure(Refusal(name: name, reason: "type")) }
        guard IncomingInbox.size(source) <= room else { return .failure(Refusal(name: name, reason: "size")) }
        let ext = String(source.pathExtension.filter { $0.isASCII && ($0.isLetter || $0.isNumber) }.prefix(8))
        let stored = "\(number)" + (ext.isEmpty ? UTType(mimeType: mime)?.preferredFilenameExtension.map { ".\($0)" } ?? "" : ".\(ext)")
        do {
            try FileManager.default.copyItem(at: source, to: folder.appendingPathComponent(stored))
            return .success(["file": stored, "name": name, "mime": mime])
        } catch {
            NSLog("[akan-native] share: %@ cannot be copied: %@", name, error.localizedDescription)
            return .failure(Refusal(name: name, reason: IncomingInbox.isFull(error) ? "size" : "unreadable"))
        }
    }

    nonisolated private static func mime(of file: URL) -> String {
        let named = UTType(filenameExtension: file.pathExtension)?.preferredMIMEType
        let image = CGImageSourceCreateWithURL(file as CFURL, nil).flatMap(CGImageSourceGetType).flatMap { UTType($0 as String)?.preferredMIMEType }
        return named ?? image ?? "application/octet-stream"
    }

    /// A plain name, shown only and never part of a path.
    nonisolated private static func name(_ raw: String?) -> String {
        let last = raw?.split(separator: "/").last.map(String.init) ?? ""
        let name = String(String.UnicodeScalarView(last.unicodeScalars.filter { $0.value >= 0x20 && $0.value != 0x7f })).trimmingCharacters(in: .whitespaces)
        return name.isEmpty || name == "." || name == ".." ? "file" : String(name.prefix(255))
    }
}
