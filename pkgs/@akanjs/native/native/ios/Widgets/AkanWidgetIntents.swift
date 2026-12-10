import AppIntents
import SwiftUI
import WidgetKit

//? Intents run in this extension, so the app need not be running: each records the tap in the App Group, where the
//? widget plugin picks it up. Their metadata comes from appintentsmetadataprocessor, which the build runs.
struct AkanWidgetActionIntent: AppIntent {
    static let title: LocalizedStringResource = "Widget action"
    static let isDiscoverable = false

    @Parameter(title: "Kind") var kind: String
    @Parameter(title: "Action") var action: String
    @Parameter(title: "Toggle") var toggle: String?

    init() {}

    init(kind: String, action: String, toggle: String?) {
        self.kind = kind
        self.action = action
        self.toggle = toggle
    }

    func perform() async throws -> some IntentResult {
        if let toggle, !toggle.isEmpty { AkanWidgetStore.flip(kind, toggle) }
        AkanWidgetStore.record(["kind": kind, "action": action, "at": Date().timeIntervalSince1970 * 1000])
        return .result()
    }
}

struct AkanControlPressIntent: AppIntent {
    static let title: LocalizedStringResource = "Control"
    static let isDiscoverable = false

    @Parameter(title: "Control") var id: String

    init() {}

    init(id: String) { self.id = id }

    func perform() async throws -> some IntentResult {
        AkanWidgetStore.record(["kind": id, "action": "press", "at": Date().timeIntervalSince1970 * 1000])
        return .result()
    }
}

struct AkanControlToggleIntent: SetValueIntent {
    static let title: LocalizedStringResource = "Control"
    static let isDiscoverable = false

    @Parameter(title: "Control") var id: String
    @Parameter(title: "On") var value: Bool

    init() {}

    init(id: String) { self.id = id }

    func perform() async throws -> some IntentResult {
        AkanWidgetStore.defaults?.set(value, forKey: AkanControls.stateKey(id))
        AkanWidgetStore.record(["kind": id, "action": "toggle", "on": value, "at": Date().timeIntervalSince1970 * 1000])
        return .result()
    }
}

struct AkanControlValue: ControlValueProvider {
    let id: String

    var previewValue: Bool { false }

    func currentValue() async throws -> Bool { AkanWidgetStore.defaults?.bool(forKey: AkanControls.stateKey(id)) ?? false }
}

enum AkanControls {
    static func kind(_ id: String) -> String { "akan.control.\(id)" }
    static func stateKey(_ id: String) -> String { "akan.control.\(id).on" }
}

@MainActor
func akanControlButton(id: String, name: String, symbol: String) -> some ControlWidgetConfiguration {
    StaticControlConfiguration(kind: AkanControls.kind(id)) {
        ControlWidgetButton(action: AkanControlPressIntent(id: id)) { Label(name, systemImage: symbol) }
    }
    .displayName("\(name)")
}

@MainActor
func akanControlLink(id: String, name: String, symbol: String, url: String) -> some ControlWidgetConfiguration {
    StaticControlConfiguration(kind: AkanControls.kind(id)) {
        ControlWidgetButton(action: OpenURLIntent(URL(string: url) ?? URL(fileURLWithPath: "/"))) {
            Label(name, systemImage: symbol)
        }
    }
    .displayName("\(name)")
}

@MainActor
func akanControlToggle(id: String, name: String, symbol: String) -> some ControlWidgetConfiguration {
    StaticControlConfiguration(kind: AkanControls.kind(id), provider: AkanControlValue(id: id)) { isOn in
        ControlWidgetToggle(name, isOn: isOn, action: AkanControlToggleIntent(id: id)) { _ in
            Label(name, systemImage: symbol)
        }
    }
    .displayName("\(name)")
}
