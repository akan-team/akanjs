import Foundation
import UIKit
import WidgetKit

/// Writes what the widget extension draws (native/ios/Widgets/AkanWidgetStore.swift reads the same suite and keys)
/// and asks WidgetKit to redraw the kind. The build puts the App Group and the declared kinds in Info.plist when the
/// config has `widgets`; without them every method answers UNSUPPORTED.
final class WidgetPlugin: WidgetPluginSpec {
    static let id = "widget"
    private let defaults: UserDefaults?
    private let kinds: [String]
    private let controls: [String]
    private lazy var events = WidgetEvents(context)
    private let context: AkanNativePluginContext
    private var listening = false
    private var observer: (any NSObjectProtocol)?

    init(context: AkanNativePluginContext) {
        self.context = context
        let group = Bundle.main.object(forInfoDictionaryKey: "AkanNativeAppGroup") as? String
        defaults = group.flatMap { UserDefaults(suiteName: $0) }
        kinds = Bundle.main.object(forInfoDictionaryKey: "AkanNativeWidgetKinds") as? [String] ?? []
        controls = Bundle.main.object(forInfoDictionaryKey: "AkanNativeControls") as? [String] ?? []
        guard context.hasWindow else { return }
        observer = NotificationCenter.default.addObserver(
            forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main
        ) { [weak self] _ in
            MainActor.assumeIsolated { self?.drain() }
        }
        Self.current = self
        if let group {
            CFNotificationCenterAddObserver(
                CFNotificationCenterGetDarwinNotifyCenter(), Unmanaged.passUnretained(self).toOpaque(),
                { _, _, _, _, _ in Task { @MainActor in WidgetPlugin.current?.drain() } },
                "\(group).akan.widget.action" as CFString, nil, .deliverImmediately
            )
        }
    }

    //? A Darwin notification callback is a C function and captures nothing, so it finds the plugin through this.
    @MainActor private static weak var current: WidgetPlugin?

    isolated deinit {
        if let observer { NotificationCenter.default.removeObserver(observer) }
        CFNotificationCenterRemoveEveryObserver(CFNotificationCenterGetDarwinNotifyCenter(), Unmanaged.passUnretained(self).toOpaque())
    }

    func startListening(_ event: String) {
        guard event == "action" else { return }
        listening = true
        drain()
    }

    func stopListening(_ event: String) {
        if event == "action" { listening = false }
    }

    func setControl(_ args: WidgetSetControlArgs, _ reply: AkanNativeReply<Void>) {
        guard let defaults else { return reply.reject(.unsupported, Self.noExtension) }
        guard controls.contains(args.id) else {
            return reply.reject(.invalidArgs, "control \(args.id) is not among widgets.controls (\(controls.joined(separator: ", ")))")
        }
        defaults.set(args.on, forKey: "akan.control.\(args.id).on")
        ControlCenter.shared.reloadControls(ofKind: "akan.control.\(args.id)")
        reply.resolve()
    }

    /// Hands the taps the extension queued (AkanWidgetStore.record, one key each) to the page, oldest first.
    private func drain() {
        guard listening, let defaults else { return }
        let queued = defaults.dictionaryRepresentation().compactMap { key, value in
            key.hasPrefix("akan.widget.action.") ? (value as? [String: Any]).map { (key, $0) } : nil
        }
        for (key, event) in queued.sorted(by: { ($0.1["at"] as? Double ?? 0) < ($1.1["at"] as? Double ?? 0) }) {
            defaults.removeObject(forKey: key)
            guard let kind = event["kind"] as? String, let action = event["action"] as? String else { continue }
            events.action(WidgetAction(
                kind: kind,
                action: action,
                at: event["at"] as? Double ?? 0,
                on: event["on"] as? Bool
            ))
        }
    }

    func setTemplate(_ args: WidgetSetTemplateArgs, _ reply: AkanNativeReply<Void>) {
        guard let template = args.template as? [String: Any] else {
            return reply.reject(.invalidArgs, "template must be an object")
        }
        store(args.kind, "template", template, reply)
    }

    func setData(_ args: WidgetSetDataArgs, _ reply: AkanNativeReply<Void>) {
        store(args.kind, "data", args.data, reply)
    }

    func reload(_ args: WidgetReloadArgs, _ reply: AkanNativeReply<Void>) {
        guard defaults != nil else { return reply.reject(.unsupported, Self.noExtension) }
        if let kind = args.kind {
            guard kinds.contains(kind) else { return reply.reject(.invalidArgs, unknownKind(kind)) }
            WidgetCenter.shared.reloadTimelines(ofKind: kind)
        } else {
            WidgetCenter.shared.reloadAllTimelines()
        }
        reply.resolve()
    }

    func getInstalled(_ reply: AkanNativeReply<WidgetGetInstalledResult>) {
        guard defaults != nil else { return reply.reject(.unsupported, Self.noExtension) }
        Task {
            do {
                let widgets = try await WidgetCenter.shared.currentConfigurations().compactMap { info in
                    Self.family(info.family).map { WidgetInstalledWidget(kind: info.kind, family: $0) }
                }
                reply.resolve(WidgetGetInstalledResult(widgets: widgets))
            } catch {
                reply.reject(.internalError, "reading the placed widgets failed: \(error.localizedDescription)")
            }
        }
    }

    func requestPin(_ args: WidgetRequestPinArgs, _ reply: AkanNativeReply<WidgetRequestPinResult>) {
        reply.reject(.unsupported, "iOS has no request to place a widget: the user adds it from the widget gallery")
    }

    private static let noExtension = "the app has no widget extension (declare widgets.kinds in the config)"

    private func unknownKind(_ kind: String) -> String {
        "kind \(kind) is not among widgets.kinds (\(kinds.joined(separator: ", ")))"
    }

    private func store(_ kind: String, _ part: String, _ value: [String: Any], _ reply: AkanNativeReply<Void>) {
        guard let defaults else { return reply.reject(.unsupported, Self.noExtension) }
        guard kinds.contains(kind) else { return reply.reject(.invalidArgs, unknownKind(kind)) }
        guard JSONSerialization.isValidJSONObject(value),
              let json = try? JSONSerialization.data(withJSONObject: value) else {
            return reply.reject(.invalidArgs, "\(part) must be JSON")
        }
        defaults.set(json, forKey: "akan.widget.\(kind).\(part)")
        WidgetCenter.shared.reloadTimelines(ofKind: kind)
        reply.resolve()
    }

    nonisolated private static func family(_ family: WidgetKit.WidgetFamily) -> WidgetFamily? {
        switch family {
        case .systemSmall: .small
        case .systemMedium: .medium
        case .systemLarge, .systemExtraLarge: .large
        case .accessoryCircular: .circular
        case .accessoryRectangular: .rectangular
        case .accessoryInline: .inline
        default: nil
        }
    }
}
