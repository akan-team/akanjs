// What happens while nobody looks at the app goes to its background page, if it has one (background plugin). The shell
// knows the plugin only through this: an app without it carries no code for such a page, and has no taker.

import Foundation

/// One thing that happened, for the handler of its kind in the app's background.ts.
struct AkanNativeBackgroundWork {
    let id = UUID()
    let kind: String
    var name: String?
    let data: [String: Any]
    /// How long the handler may take, in seconds. Past 25 the caller has a task of the system that lasts as long.
    var limit: TimeInterval = 25
}

enum AkanNativeBackgroundOutcome: String {
    case new, none, failed
}

@MainActor
protocol AkanNativeBackgroundPage: AnyObject {
    /// Whether the web bundle that would run has a handler for `kind`.
    func handles(_ kind: String) -> Bool
    /// Its `schedule` handlers: by name, `every` in minutes and `charging`.
    func schedule() -> [String: [String: Any]]
    /// Runs it once the work before it is done. `done` is called in any case.
    func run(_ work: AkanNativeBackgroundWork, _ done: @escaping @MainActor (AkanNativeBackgroundOutcome) -> Void)
    /// The system wants back the time it gave for `work`, running or waiting: it fails, and nothing else with it.
    func giveUp(_ work: AkanNativeBackgroundWork)
    /// Keeps what no handler could take, the last twenty of a kind, for the next page that listens.
    func keep(_ kind: String, _ data: [String: Any])
    func takeKept(_ kind: String) -> [[String: Any]]
}

@MainActor
enum AkanNativeBackground {
    /// Set at launch by the background plugin.
    static var page: (any AkanNativeBackgroundPage)?
    static func pageFor(_ kind: String) -> (any AkanNativeBackgroundPage)? { page.flatMap { $0.handles(kind) ? $0 : nil } }
}
