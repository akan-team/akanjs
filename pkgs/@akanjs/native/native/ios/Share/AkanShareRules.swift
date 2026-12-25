import Foundation
import UniformTypeIdentifiers

/// incoming.share, as the build put it into this extension's Info.plist.
struct AkanShareRules {
    let text: Bool
    let links: Bool
    let files: [String]
    let maxFiles: Int

    init(_ settings: [String: Any]) {
        text = settings["text"] as? Bool ?? false
        links = settings["links"] as? Bool ?? false
        files = settings["files"] as? [String] ?? []
        maxFiles = settings["maxFiles"] as? Int ?? 1
    }

    static var own: AkanShareRules { AkanShareRules(Bundle.main.object(forInfoDictionaryKey: "AkanNativeShare") as? [String: Any] ?? [:]) }
}

/// The words, the link and the title of a share, put together as android/IncomingShare.kt reads its extras.
struct AkanShareWords: Equatable {
    var title: String?
    var text: String?
    var url: String?
    /// Words alone, which this app does not take.
    var refused = false

    /// `content`: the sharing app's own line about the whole, which in Safari is the page's title.
    static func compose(title: String?, content: String?, texts: [String], links: [String], withFiles: Bool, rules: AkanShareRules) -> AkanShareWords {
        var out = AkanShareWords(title: filled(title))
        var words = texts.compactMap(filled)
        if words.isEmpty, let content = filled(content) {
            if links.isEmpty { words = [content] } else { out.title = out.title ?? content }
        }
        if rules.links, let link = links.first {
            out.url = link
            let (before, same) = SharedText.split(words.joined(separator: "\n"))
            if same == link { words = before.map { [$0] } ?? [] }
            words += links.dropFirst()
            out.text = filled(words.joined(separator: "\n"))
        } else if rules.links {
            (out.text, out.url) = SharedText.split(words.joined(separator: "\n"))
        } else {
            out.text = filled((words + links).joined(separator: "\n"))
        }
        if out.text != nil, out.url == nil, !withFiles, !rules.text {
            out.text = nil
            out.refused = true
        }
        return out
    }

    private static func filled(_ text: String?) -> String? {
        guard let text = text?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty else { return nil }
        return text
    }
}

/// What one part of a share is to this app.
enum AkanSharePart: Equatable {
    case link
    case text
    /// `mime` is nil where the type names no format, as `public.image` does: the file itself tells then.
    case file(type: String, mime: String?)
    case notTaken

    /// `types` in the order the sharing app registered them, its own format first.
    static func of(types: [String], isFile: Bool, hasText: Bool, accepts: [String]) -> AkanSharePart {
        let known = types.compactMap(UTType.init)
        let hasLink = known.contains { $0.conforms(to: .url) && !$0.conforms(to: .fileURL) }
        //? A text or an address comes as data too, so its type alone does not make it a file.
        let formats = known.filter { $0.conforms(to: .data) && !$0.conforms(to: .url) && (isFile || !isWords($0)) }
        for format in formats {
            if let mime = format.preferredMIMEType, SharedText.takesType(accepts, mime) { return .file(type: format.identifier, mime: mime) }
        }
        if !isFile, hasLink { return .link }
        if !isFile, hasText { return .text }
        if !accepts.isEmpty, let open = formats.first(where: { $0.preferredMIMEType == nil }) { return .file(type: open.identifier, mime: nil) }
        return .notTaken
    }

    private static func isWords(_ type: UTType) -> Bool {
        [UTType.plainText, .html, .rtf].contains { type.conforms(to: $0) }
    }
}
