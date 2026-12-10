import ActivityKit
import SwiftUI
import WidgetKit

struct AkanActivityTemplate: Codable, Sendable {
    var lockScreen: AkanWidgetNode
    var compactLeading: AkanWidgetNode?
    var compactTrailing: AkanWidgetNode?
    var minimal: AkanWidgetNode?
    var expandedLeading: AkanWidgetNode?
    var expandedTrailing: AkanWidgetNode?
    var expandedCenter: AkanWidgetNode?
    var expandedBottom: AkanWidgetNode?
    var background: String?
    var tint: String?
    var url: String?

    static func stored(_ kind: String) -> AkanActivityTemplate? {
        guard let raw = AkanWidgetStore.defaults?.data(forKey: "akan.activity.\(kind).template") else { return nil }
        return try? JSONDecoder().decode(AkanActivityTemplate.self, from: raw)
    }
}

struct AkanActivitySlot: View {
    let node: AkanWidgetNode?
    let data: AkanWidgetData

    var body: some View {
        if let node { AkanWidgetNodeView(node: node, data: data, now: .now) }
    }
}

struct AkanLiveActivityWidget: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: AkanActivityAttributes.self) { context in
            let template = AkanActivityTemplate.stored(context.attributes.kind)
            let data = AkanWidgetData(Data(context.state.data.utf8))
            AkanActivitySlot(node: template?.lockScreen, data: data)
                .padding(16)
                .activityBackgroundTint(template?.background.map(AkanWidgetRender.color))
                .widgetURL(Self.url(template, data))
        } dynamicIsland: { context in
            let template = AkanActivityTemplate.stored(context.attributes.kind)
            let data = AkanWidgetData(Data(context.state.data.utf8))
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) { AkanActivitySlot(node: template?.expandedLeading, data: data) }
                DynamicIslandExpandedRegion(.trailing) { AkanActivitySlot(node: template?.expandedTrailing, data: data) }
                DynamicIslandExpandedRegion(.center) { AkanActivitySlot(node: template?.expandedCenter, data: data) }
                DynamicIslandExpandedRegion(.bottom) { AkanActivitySlot(node: template?.expandedBottom, data: data) }
            } compactLeading: {
                AkanActivitySlot(node: template?.compactLeading, data: data)
            } compactTrailing: {
                AkanActivitySlot(node: template?.compactTrailing, data: data)
            } minimal: {
                AkanActivitySlot(node: template?.minimal, data: data)
            }
            .keylineTint(template?.tint.map(AkanWidgetRender.color))
            .widgetURL(Self.url(template, data))
        }
    }

    private static func url(_ template: AkanActivityTemplate?, _ data: AkanWidgetData) -> URL? {
        template?.url.map(data.interpolate).flatMap(URL.init(string:))
    }
}
