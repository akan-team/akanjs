import UIKit

/// The page's own quick actions, after those of the Info.plist. The system keeps both, each with the page it opens.
final class ShortcutsPlugin: ShortcutsPluginSpec {
    static let id = "shortcuts"

    init(context: AkanNativePluginContext) {
        AccountOwner.keeps(PageShortcuts.shared)
    }

    func set(_ args: ShortcutsSetArgs, _ reply: AkanNativeReply<Void>) {
        var ids = Set<String>()
        for entry in args.shortcuts {
            guard !entry.id.isEmpty, ids.insert(entry.id).inserted else {
                return reply.reject(.invalidArgs, "each shortcut needs an id of its own")
            }
            guard !entry.title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
                return reply.reject(.invalidArgs, "shortcut \(entry.id) needs a title")
            }
            guard entry.url.range(of: #"^/(?![/\\])\S*$"#, options: .regularExpression) != nil else {
                return reply.reject(.invalidArgs, "the url of shortcut \(entry.id) must be a page of the app, such as \"/chat/42\"")
            }
        }
        UIApplication.shared.shortcutItems = args.shortcuts.map { entry in
            UIApplicationShortcutItem(
                type: "page:\(entry.id)", localizedTitle: entry.title, localizedSubtitle: nil,
                icon: entry.icon?.symbol.map { UIApplicationShortcutIcon(systemImageName: $0) }, userInfo: ["url": entry.url as NSString]
            )
        }
        reply.resolve()
    }
}

@MainActor
private final class PageShortcuts: AccountKeeper {
    static let shared = PageShortcuts()

    func left(_ answer: @escaping @MainActor ([String: Int]) -> Void) { answer([:]) }

    func forget() { UIApplication.shared.shortcutItems = [] }
}

/// A chosen shortcut goes the way of a deep link.
@MainActor
enum ShortcutTaps {
    static func open(_ page: String) {
        if let url = URL(string: page) { AkanNativeLinks.shared.open(url) }
    }

    /// One of the page's counts as it is now: a menu that was open while the person signed out still offers what is gone.
    static func open(_ item: UIApplicationShortcutItem) -> Bool {
        let current = item.type.hasPrefix("app:") ? item : UIApplication.shared.shortcutItems?.first { $0.type == item.type }
        guard let page = current?.userInfo?["url"] as? String else { return false }
        open(page)
        return true
    }
}

extension AkanNativeSceneDelegate {
    @objc(windowScene:performActionForShortcutItem:completionHandler:)
    func windowScene(_ windowScene: UIWindowScene, performActionFor item: UIApplicationShortcutItem, completionHandler: @escaping (Bool) -> Void) {
        completionHandler(ShortcutTaps.open(item))
    }
}
