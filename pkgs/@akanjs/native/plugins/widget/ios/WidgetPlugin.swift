import Foundation
import WidgetKit

/// Writes what the widget extension draws (native/ios/Widgets/AkanWidgetStore.swift reads the same suite and keys)
/// and asks WidgetKit to redraw the kind. The build puts the App Group and the declared kinds in Info.plist when the
/// config has `widgets`; without them every method answers UNSUPPORTED.
final class WidgetPlugin: WidgetPluginSpec {
    static let id = "widget"
    private let defaults: UserDefaults?
    private let kinds: [String]

    init(context: AkanNativePluginContext) {
        let group = Bundle.main.object(forInfoDictionaryKey: "AkanNativeAppGroup") as? String
        defaults = group.flatMap { UserDefaults(suiteName: $0) }
        kinds = Bundle.main.object(forInfoDictionaryKey: "AkanNativeWidgetKinds") as? [String] ?? []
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
