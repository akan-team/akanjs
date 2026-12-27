import UIKit

/// Hands the background page one piece of work after the other. The page is made for the first and gone after the last, so
/// an app at rest has no second page.
@MainActor
final class BackgroundRunner: AkanNativeBackgroundPage, AccountKeeper {
    static let shared = BackgroundRunner()
    /// Left of the system's time for the answers, and for putting away what did not get its turn.
    private static let reserve: TimeInterval = 3
    private static let kept = 20
    /// The system's time for a woken app holds a handler of this many seconds.
    private static let ordinary: TimeInterval = 25

    private final class Item {
        let id = UUID().uuidString
        let work: AkanNativeBackgroundWork
        let done: @MainActor (AkanNativeBackgroundOutcome) -> Void

        init(_ work: AkanNativeBackgroundWork, _ done: @escaping @MainActor (AkanNativeBackgroundOutcome) -> Void) {
            self.work = work
            self.done = done
        }
    }

    private var waiting: [Item] = []
    private var running: Item?
    private var page: BackgroundPage?
    private var timer: Timer?
    private var deadline = Date.distantPast
    /// The page is loading, on the time of the first item.
    private var loading = false
    private var awake = UIBackgroundTaskIdentifier.invalid

    private var bundle: URL? {
        #if AKAN_NATIVE_UPDATES
        AkanNativeUpdates.confirmedRoot()
        #else
        nil
        #endif
    }

    private func listed() -> [String: Any] {
        let list = (bundle ?? AkanNativeResources.url("app")).appendingPathComponent("_akan/background.json")
        guard let data = try? Data(contentsOf: list) else { return [:] }
        return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
    }

    func handles(_ kind: String) -> Bool { (listed()["handlers"] as? [String])?.contains(kind) == true }

    func schedule() -> [String: [String: Any]] { listed()["schedule"] as? [String: [String: Any]] ?? [:] }

    func run(_ work: AkanNativeBackgroundWork, _ done: @escaping @MainActor (AkanNativeBackgroundOutcome) -> Void) {
        waiting.append(Item(work, done))
        if page == nil { open(work) }
    }

    private func open(_ work: AkanNativeBackgroundWork) {
        if awake == .invalid, work.limit <= Self.ordinary {
            awake = UIApplication.shared.beginBackgroundTask(withName: "akan.background") { MainActor.assumeIsolated { BackgroundRunner.shared.rest() } }
        }
        loading = true
        allow(work.limit)
        page = BackgroundPage(bundle: bundle) { [weak self] why in self?.broken(why) }
    }

    private func allow(_ limit: TimeInterval) {
        timer?.invalidate()
        let time = limit > Self.ordinary ? limit : max(0, min(limit, UIApplication.shared.backgroundTimeRemaining - Self.reserve))
        deadline = Date(timeIntervalSinceNow: time)
        timer = Timer.scheduledTimer(withTimeInterval: time, repeats: false) { _ in MainActor.assumeIsolated { BackgroundRunner.shared.broken("its time was over") } }
    }

    // MARK: the page

    func next() -> BackgroundTask? {
        if running != nil {
            broken("its page started over")
            return nil
        }
        guard !waiting.isEmpty else {
            leave()
            return nil
        }
        let item = waiting.removeFirst()
        running = item
        if loading { loading = false } else { allow(item.work.limit) }
        return BackgroundTask(id: item.id, kind: item.work.kind, name: item.work.name, data: item.work.data, limit: max(0, deadline.timeIntervalSinceNow * 1000))
    }

    func finish(_ id: String, _ outcome: AkanNativeBackgroundOutcome) {
        guard let item = running, item.id == id else { return }
        running = nil
        timer?.invalidate()
        AkanNativeLog.info("background: \(item.work.kind) \(outcome.rawValue)")
        item.done(outcome)
    }

    // MARK: ends

    private func broken(_ why: String) {
        let item = running ?? (waiting.isEmpty ? nil : waiting.removeFirst())
        running = nil
        leave()
        if let item {
            AkanNativeLog.info("background: \(item.work.kind) failed, \(why)")
            item.done(.failed)
        }
        guard let next = waiting.first, page == nil else { return }
        if UIApplication.shared.backgroundTimeRemaining > 2 * Self.reserve { open(next.work) } else { rest() }
    }

    func giveUp(_ work: AkanNativeBackgroundWork) {
        if running?.work.id == work.id { return broken("its task was stopped") }
        guard let index = waiting.firstIndex(where: { $0.work.id == work.id }) else { return }
        waiting.remove(at: index).done(.failed)
    }

    /// The system wants the app to rest now.
    private func rest() {
        let left = [running].compactMap { $0 } + waiting
        running = nil
        waiting = []
        leave()
        // Before the callers hear of it: work they come with next asks the system for time of its own.
        let id = awake
        awake = .invalid
        for item in left { item.done(.failed) }
        if id != .invalid { UIApplication.shared.endBackgroundTask(id) }
    }

    /// After this turn of the loop: the page's last question is being answered.
    private func leave() {
        timer?.invalidate()
        let old = page
        page = nil
        loading = false
        DispatchQueue.main.async {
            MainActor.assumeIsolated {
                old?.close()
                guard self.page == nil, self.awake != .invalid else { return }
                let id = self.awake
                self.awake = .invalid
                UIApplication.shared.endBackgroundTask(id)
            }
        }
    }

    // MARK: the account

    func left(_ answer: @escaping @MainActor ([String: Int]) -> Void) {
        answer(Dictionary(uniqueKeysWithValues: Self.keptKinds.map { ($0, UserDefaults.standard.stringArray(forKey: Self.key($0))?.count ?? 0) }))
    }

    /// The page is signed in as them, so it goes too. A schedule is the app's: its next turn comes by itself.
    func forget() {
        for kind in Self.keptKinds { UserDefaults.standard.removeObject(forKey: Self.key(kind)) }
        let theirs = [running].compactMap { $0 } + waiting
        running = nil
        waiting = []
        leave()
        for item in theirs { item.done(item.work.kind == "schedule" ? .failed : .none) }
    }

    // MARK: kept events

    private static let keptOf = "akan-native.background.kept."
    private static func key(_ kind: String) -> String { keptOf + kind }
    private static var keptKinds: [String] {
        UserDefaults.standard.dictionaryRepresentation().keys.filter { $0.hasPrefix(keptOf) }.map { String($0.dropFirst(keptOf.count)) }
    }

    func keep(_ kind: String, _ data: [String: Any]) {
        guard let text = AkanNativeBridge.encode(data) else { return }
        UserDefaults.standard.set(Array(((UserDefaults.standard.stringArray(forKey: Self.key(kind)) ?? []) + [text]).suffix(Self.kept)), forKey: Self.key(kind))
    }

    func takeKept(_ kind: String) -> [[String: Any]] {
        let kept = UserDefaults.standard.stringArray(forKey: Self.key(kind)) ?? []
        UserDefaults.standard.removeObject(forKey: Self.key(kind))
        return kept.compactMap { (try? JSONSerialization.jsonObject(with: Data($0.utf8))) as? [String: Any] }
    }
}
