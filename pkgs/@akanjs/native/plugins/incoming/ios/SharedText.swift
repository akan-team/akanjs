import Foundation

/// src/sharedText.ts in Swift: test/vectors/shared-text.json holds the cases of all three.
enum SharedText {
    private static let endsASentence = Set<Character>(".,;:!\"'>")

    /// The words and the link of a shared text; either is nil when there is none.
    static func split(_ shared: String) -> (text: String?, url: String?) {
        let text = shared.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let last = text.split(whereSeparator: \.isWhitespace).last else { return (nil, nil) }
        let links = text.split(whereSeparator: \.isWhitespace).filter(startsALink).count
        guard links == 1, isLink(last), let end = last.last, !endsASentence.contains(end) else { return (text, nil) }
        let words = text.dropLast(last.count).trimmingCharacters(in: .whitespacesAndNewlines)
        return (words.isEmpty ? nil : words, String(last))
    }

    static func isLink(_ word: some StringProtocol) -> Bool {
        guard startsALink(word), let slashes = word.range(of: "://") else { return false }
        guard let host = word[slashes.upperBound...].first else { return false }
        return !"/?#".contains(host)
    }

    static func takesType(_ accepts: [String], _ mime: String) -> Bool {
        let type = mime.prefix { $0 != ";" }.trimmingCharacters(in: .whitespaces).lowercased()
        return accepts.contains { accept in
            let wanted = accept.lowercased()
            if wanted == "*/*" { return true }
            return wanted.hasSuffix("/*") ? type.hasPrefix(wanted.dropLast()) : type == wanted
        }
    }

    /// openedType of packages/core/src/fileTypes.ts: the type the app takes an opened file as, nil when it takes none like it.
    static func openedType(_ types: [(mime: String, extensions: [String])], name: String, reported: String) -> String? {
        let mime = reported.prefix { $0 != ";" }.trimmingCharacters(in: .whitespaces).lowercased()
        let parts = name.split(separator: ".", omittingEmptySubsequences: false)
        let ending = parts.count > 1 && !(parts.count == 2 && parts[0].isEmpty) ? parts[parts.count - 1].lowercased() : ""
        guard !ending.isEmpty, let named = types.first(where: { $0.extensions.contains(ending) }) else {
            return takesType(types.map(\.mime), mime) ? mime : nil
        }
        guard named.mime.hasSuffix("/*") else { return named.mime }
        return takesType([named.mime], mime) ? mime : "application/octet-stream"
    }

    private static func startsALink(_ word: some StringProtocol) -> Bool {
        let start = word.prefix(8).lowercased()
        return start.hasPrefix("http://") || start == "https://"
    }
}
