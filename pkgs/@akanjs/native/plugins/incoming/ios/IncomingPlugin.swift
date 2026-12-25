import UIKit
import UserNotifications

/// Reads what the share extension (native/ios/Share) put into the App Group. The extension cannot open the app, so an
/// item is heard of when the app comes to the front, or at once while both are on the screen of an iPad.
final class IncomingPlugin: IncomingPluginSpec {
    static let id = "incoming"
    private let context: AkanNativePluginContext
    private let inbox = IncomingInbox()
    private lazy var events = IncomingEvents(context)
    private var served: [URL: String] = [:]
    private var observer: (any NSObjectProtocol)?
    //? A Darwin notification callback is a C function and captures nothing, so it finds the plugin through this.
    private static weak var current: IncomingPlugin?

    init(context: AkanNativePluginContext) {
        self.context = context
        Self.current = self
        inbox?.clean()
        observer = NotificationCenter.default.addObserver(
            forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main
        ) { [weak self] _ in
            MainActor.assumeIsolated { self?.changed() }
        }
        AkanNativeNotifications.shared.register(Self.id, owner: context.owner, AkanNativeNotifications.Handler(
            claims: { $0.identifier.hasPrefix(IncomingInbox.notice) },
            willPresent: { _ in [] },
            didReceive: { [weak self] _ in
                self?.changed()
                return true
            }
        ))
        if let group = IncomingInbox.group() {
            CFNotificationCenterAddObserver(
                CFNotificationCenterGetDarwinNotifyCenter(), Unmanaged.passUnretained(self).toOpaque(),
                { _, _, _, _, _ in Task { @MainActor in IncomingPlugin.current?.changed() } },
                IncomingInbox.arrived(group), nil, .deliverImmediately
            )
        }
    }

    isolated deinit {
        if let observer { NotificationCenter.default.removeObserver(observer) }
        CFNotificationCenterRemoveEveryObserver(CFNotificationCenterGetDarwinNotifyCenter(), Unmanaged.passUnretained(self).toOpaque())
    }

    /// What changed between the page's first read and its listening would go unheard.
    func startListening(_ event: String) { changed() }

    func list(_ reply: AkanNativeReply<IncomingList>) {
        reply.resolve(IncomingList(items: (inbox?.list() ?? []).map(item), receiving: 0))
    }

    func done(_ args: IncomingDoneArgs, _ reply: AkanNativeReply<Void>) {
        inbox?.done(args.id)
        changed()
        reply.resolve()
    }

    func setAccount(_ args: IncomingSetAccountArgs, _ reply: AkanNativeReply<Void>) {
        do {
            if try inbox?.setAccount(args.account.flatMap { $0.isEmpty ? nil : $0 }) == true { changed() }
            reply.resolve()
        } catch {
            reply.reject(.internalError, "the inbox failed: \(error.localizedDescription)")
        }
    }

    func takeArrived(_ reply: AkanNativeReply<IncomingTakeArrivedResult>) {
        let count = inbox?.takeArrived() ?? 0
        if count > 0 { forgetNotices() }
        reply.resolve(IncomingTakeArrivedResult(count: Double(count)))
    }

    private func changed() { events.changed(IncomingChangedEvent()) }

    /// The page shows what they told of.
    private func forgetNotices() {
        UNUserNotificationCenter.current().getDeliveredNotifications { delivered in
            let ids = delivered.map(\.request.identifier).filter { $0.hasPrefix(IncomingInbox.notice) }
            if !ids.isEmpty { UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: ids) }
        }
    }

    private func item(_ stored: StoredItem) -> IncomingItem {
        IncomingItem(
            id: stored.id,
            kind: IncomingKind(rawValue: stored.kind) ?? .share,
            at: stored.at,
            title: stored.title,
            text: stored.text,
            url: stored.url,
            files: stored.files.map(file),
            skipped: stored.skipped.map { IncomingSkippedPart(name: $0.name, reason: IncomingSkipReason(rawValue: $0.reason) ?? .unreadable) }
        )
    }

    /// One address for a file however often the list is read, and a new one after the page released it.
    private func file(_ stored: StoredFile) -> IncomingFile {
        let size = (try? stored.file.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
        if let url = served[stored.file], context.file(url) != nil {
            return IncomingFile(url: url, mime: stored.mime, size: Double(size), name: stored.name)
        }
        let ref = context.fileRef(stored.file, mime: stored.mime)
        served[stored.file] = ref.url
        return IncomingFile(file: ref, name: stored.name)
    }
}
