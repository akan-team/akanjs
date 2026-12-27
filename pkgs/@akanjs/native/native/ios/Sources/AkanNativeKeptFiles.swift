import Foundation

/// A file of the person as the documents plugin keeps it (plugins/documents/src/common.ts, ReadDocument).
struct AkanNativeKeptFile: Sendable {
    let id: String
    let name: String
    let writable: Bool
    let lasting: Bool
    let version: String
}

/// The documents plugin, for the plugins that are handed a file of the person. Not on the main thread.
protocol AkanNativeFileKeeper: Sendable {
    /// Who is signed in: ask before a copy that may take minutes, and hand it to `keep`.
    var signedIn: String? { get }

    /// Between start- and stopAccessingSecurityScopedResource of `url`. `copy`: what the page reads. `account`: who was
    /// signed in then, nil for nobody, and then it is for who is now or signs in next. nil when it is not kept.
    func keep(_ url: URL, copy: URL, for account: String?) -> AkanNativeKeptFile?

    /// The file with this id for who is signed in, as the page read it at `version`.
    func read(_ id: String, version: String) -> AkanNativeKeptFile?
}

/// An app without the documents plugin has no keeper, and keeps nothing.
@MainActor
enum AkanNativeKeptFiles {
    static var keeper: (any AkanNativeFileKeeper)?
}
