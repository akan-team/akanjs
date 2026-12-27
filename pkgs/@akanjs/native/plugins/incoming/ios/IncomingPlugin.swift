import UIKit
import UniformTypeIdentifiers
import UserNotifications

/// Reads what the share extension (native/ios/Share) put into the App Group, and takes in the files the app is opened
/// with. The extension cannot open the app, so its item is heard of when the app comes to the front, or at once while
/// both are on the screen of an iPad.
final class IncomingPlugin: IncomingPluginSpec {
    static let id = "incoming"
    private let context: AkanNativePluginContext
    /// native.incoming.documents, as the build put it into the Info.plist.
    private let types: [(mime: String, extensions: [String])]
    private let inbox: IncomingInbox?
    private var receiving = 0
    private lazy var events = IncomingEvents(context)
    private var served: [URL: String] = [:]
    private var observer: (any NSObjectProtocol)?
    //? A Darwin notification callback is a C function and captures nothing, so it finds the plugin through this.
    private static weak var current: IncomingPlugin?

    init(context: AkanNativePluginContext) {
        self.context = context
        let listed = Bundle.main.object(forInfoDictionaryKey: "AkanNativeFileTypes") as? [[String: Any]] ?? []
        types = listed.compactMap { type in
            guard let mime = type["mime"] as? String, let extensions = type["extensions"] as? [String] else { return nil }
            return (mime, extensions)
        }
        inbox = IncomingInbox.ofApp(opensFiles: !types.isEmpty)
        Self.current = self
        inbox?.clean()
        AccountOwner.hears(Self.id) { [weak self] account in self?.signIn(account) }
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

    /// A file is no link: the page finds it in the inbox.
    func claimsLink(_ url: URL) -> Bool {
        guard url.isFileURL, !types.isEmpty, let root = inbox?.root else { return false }
        let reported = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? ""
        let mime = SharedText.openedType(types, name: url.lastPathComponent, reported: reported)
        let account = inbox?.signedIn
        let keeper = AkanNativeKeptFiles.keeper
        receiving += 1
        changed()
        Task.detached(priority: .userInitiated) { [weak self] in
            let keep = { (url: URL, copy: URL) in
                keeper?.keep(url, copy: copy, for: account).map { StoredDocument(id: $0.id, version: $0.version) }
            }
            do { try IncomingInbox(root: root).open(url, as: mime, for: account, keep: keep) } catch { NSLog("[akan-native] incoming: a file could not be stored: \(error)") }
            await self?.received()
        }
        return true
    }

    private func received() {
        receiving -= 1
        changed()
    }

    func list(_ reply: AkanNativeReply<IncomingList>) {
        reply.resolve(IncomingList(items: (inbox?.list() ?? []).map(item), receiving: Double(receiving)))
    }

    func setTargets(_ args: IncomingSetTargetsArgs, _ reply: AkanNativeReply<Void>) {
        reply.reject(.unsupported, "the share sheet of iOS takes no targets from an app")
    }

    func done(_ args: IncomingDoneArgs, _ reply: AkanNativeReply<Void>) {
        inbox?.done(args.id)
        changed()
        reply.resolve()
    }

    private func signIn(_ account: String?) {
        do {
            if try inbox?.setAccount(account) == true { changed() }
        } catch {
            NSLog("[akan-native] incoming: the inbox does not know who is signed in: \(error)")
            changed()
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
        let document = stored.document.flatMap(document)
        if let url = served[stored.file], context.file(url) != nil {
            return IncomingFile(url: url, mime: stored.mime, size: Double(size), name: stored.name, document: document)
        }
        let ref = context.fileRef(stored.file, mime: stored.mime)
        served[stored.file] = ref.url
        return IncomingFile(file: ref, name: stored.name, document: document)
    }

    private func document(_ stored: StoredDocument) -> IncomingReadDocument? {
        AkanNativeKeptFiles.keeper?.read(stored.id, version: stored.version).map {
            IncomingReadDocument(id: $0.id, name: $0.name, writable: $0.writable, lasting: $0.lasting, version: $0.version)
        }
    }
}
