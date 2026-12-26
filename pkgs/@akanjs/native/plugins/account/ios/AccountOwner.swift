import Foundation

/// A plugin that keeps something on the phone for the person signed in.
@MainActor
protocol AccountKeeper: AnyObject {
    /// How much, by the kind of its handler.
    func left(_ answer: @escaping @MainActor ([String: Int]) -> Void)
    /// They signed out, or somebody else signed in: delete it.
    func forget()
}

/// Whose the kept things are: the last person who signed in, also after their session ended by itself.
@MainActor
enum AccountOwner {
    private static let key = "akan-native.account.owner"
    private static var keepers: [any AccountKeeper] = []
    private static var listeners: [String: @MainActor (String?) -> Void] = [:]

    /// `last`: the hidden page, which ends what the others gave it. Deleted by then, they come with no more of it.
    static func keeps(_ keeper: any AccountKeeper, last: Bool = false) {
        if !keepers.contains(where: { $0 === keeper }) { keepers.insert(keeper, at: last ? keepers.count : 0) }
    }

    /// Tells a plugin who is signed in, nil when nobody is, each time the page does: the same person again, too.
    static func hears(_ plugin: String, _ listener: @escaping @MainActor (String?) -> Void) {
        listeners[plugin] = listener
    }

    private(set) static var mark: String? {
        get { UserDefaults.standard.string(forKey: key) }
        set { UserDefaults.standard.set(newValue, forKey: key) }
    }

    static func set(_ account: String?, signedOut: Bool) {
        let owner = mark
        let left = owner != nil && (signedOut || account != nil && account != owner)
        // The owner is written last: what an ended process left of theirs is deleted at the next sign-in.
        if left { for keeper in keepers { keeper.forget() } }
        if account != nil || left { mark = account }
        for listener in listeners.values { listener(account) }
    }

    static func left(_ answer: @escaping @MainActor ([String: Int]) -> Void) {
        var all: [String: Int] = [:]
        var open = keepers.count
        guard open > 0 else { return answer(all) }
        for keeper in keepers {
            keeper.left { some in
                for (kind, count) in some where count > 0 { all[kind] = count }
                open -= 1
                if open == 0 { answer(all) }
            }
        }
    }
}
