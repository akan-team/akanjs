import Foundation
import SQLite3

/// Which statements the plugin refuses, read from their text: the same code as src/common.ts refusedStatement
/// (desktop) and android/SqlStatements.kt, over test/vectors/refused.json.
enum SqlStatements {
    private static func isLetter(_ c: UInt8) -> Bool { (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a) }

    /// SQLite's IdChar(): letters, digits, "_", "$" and every byte of a non-ASCII character.
    private static func isIdChar(_ c: UInt8) -> Bool { isLetter(c) || (c >= 0x30 && c <= 0x39) || c == 0x5f || c == 0x24 || c >= 0x80 }

    private static func find(_ needle: [UInt8], in b: ArraySlice<UInt8>, from: Int) -> Int? {
        guard from <= b.endIndex - needle.count else { return nil }
        return (from...(b.endIndex - needle.count)).first { b[$0..<$0 + needle.count].elementsEqual(needle) }
    }

    /// `sql` from its first word on: SQLite passes over white space, a byte order mark, comments and empty statements.
    private static func fromFirstWord(_ b: [UInt8]) -> ArraySlice<UInt8> {
        var rest = b[...]
        while let c = rest.first {
            if [0x20, 0x09, 0x0a, 0x0c, 0x0d, 0x3b].contains(c) { rest = rest.dropFirst() }
            else if rest.starts(with: [0xef, 0xbb, 0xbf]) { rest = rest.dropFirst(3) }
            else if rest.starts(with: [0x2f, 0x2a]) { rest = find([0x2a, 0x2f], in: rest, from: rest.startIndex + 2).map { rest[($0 + 2)...] } ?? [] }
            else if rest.starts(with: [0x2d, 0x2d]) { rest = find([0x0a], in: rest, from: rest.startIndex + 2).map { rest[($0 + 1)...] } ?? [] }
            else { break }
        }
        return rest
    }

    /// The bare words of `b` (keywords and unquoted names), lowercase, skipping quotes and comments.
    private static func words(_ b: ArraySlice<UInt8>) -> [String] {
        let n = b.endIndex
        var out: [String] = []
        var i = b.startIndex
        while i < n {
            let c = b[i]
            if c == 0x2f, i + 1 < n, b[i + 1] == 0x2a { i = find([0x2a, 0x2f], in: b, from: i + 2).map { $0 + 1 } ?? n }
            else if c == 0x2d, i + 1 < n, b[i + 1] == 0x2d { i = find([0x0a], in: b, from: i + 2) ?? n }
            else if c == 0x5b || c == 0x60 || c == 0x22 || c == 0x27 { i = find([c == 0x5b ? 0x5d : c], in: b, from: i + 1) ?? n }
            else if isIdChar(c) {
                var j = i + 1
                while j < n && isIdChar(b[j]) { j += 1 }
                out.append(String(decoding: b[i..<j], as: UTF8.self).lowercased())
                i = j - 1
            }
            i += 1
        }
        return out
    }

    /// Why `sql` is refused, or nil: ATTACH opens any SQLite file the app can reach and VACUUM INTO
    /// writes one anywhere, past the filesystem plugin's scopes.
    static func refused(_ sql: String) -> String? {
        let text = fromFirstWord(Array(sql.utf8))
        guard let first = text.first else { return nil }
        let w = words(text)
        let i = w.first != "explain" ? 0 : w.count > 2 && w[1] == "query" && w[2] == "plan" ? 3 : 1
        let word = i < w.count ? w[i] : "explain"
        guard isLetter(first), word.utf8.allSatisfy({ $0 >= 0x61 && $0 <= 0x7a }) else { return "sql must begin with a word" }
        if word == "attach" { return "ATTACH is not allowed: open every database with open()" }
        if word == "vacuum" && w.dropFirst(i + 1).contains(where: { $0 != "main" && $0 != "temp" }) { return "VACUUM INTO is not allowed: it writes a file outside the database" }
        return nil
    }

    /// SQLite's own refusal of ATTACH and VACUUM INTO, whatever `refused` read in the text. A plain VACUUM
    /// attaches a database without a name, so SQLITE_LIMIT_ATTACHED = 0 would refuse that too.
    static func keepToItsFile(_ db: OpaquePointer) {
        sqlite3_set_authorizer(db, { _, action, file, _, _, _ in
            action == SQLITE_ATTACH && file?.pointee != 0 ? SQLITE_DENY : SQLITE_OK
        }, nil)
    }
}
