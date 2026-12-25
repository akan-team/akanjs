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

    private static func startsALink(_ word: some StringProtocol) -> Bool {
        let start = word.prefix(8).lowercased()
        return start.hasPrefix("http://") || start == "https://"
    }
}
