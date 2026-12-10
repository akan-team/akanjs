import SwiftUI
import WidgetKit

struct AkanWidgetEntry: TimelineEntry {
    let date: Date
    let kind: String
    let template: AkanWidgetTemplate?
    let data: Data?
}

/// One entry from what the app last stored. The app reloads the kind's timelines whenever it stores a template or
/// data, so the timeline never asks to be refreshed on its own.
struct AkanWidgetProvider: TimelineProvider {
    let kind: String

    func placeholder(in context: Context) -> AkanWidgetEntry { entry() }

    func getSnapshot(in context: Context, completion: @escaping (AkanWidgetEntry) -> Void) { completion(entry()) }

    func getTimeline(in context: Context, completion: @escaping (Timeline<AkanWidgetEntry>) -> Void) {
        completion(Timeline(entries: [entry()], policy: .never))
    }

    private func entry() -> AkanWidgetEntry {
        AkanWidgetEntry(date: .now, kind: kind, template: AkanWidgetStore.template(kind), data: AkanWidgetStore.data(kind))
    }
}

struct AkanWidgetEntryView: View {
    @Environment(\.widgetFamily) private var family
    let entry: AkanWidgetEntry
    let name: String

    var body: some View {
        let template = entry.template
        let data = AkanWidgetData(entry.data)
        let background = template?.background.map(AkanWidgetRender.color) ?? Color(uiColor: .systemBackground)
        Group {
            if let template {
                AkanWidgetNodeView(node: node(template), data: data, now: entry.date, kind: entry.kind)
            } else {
                Text(name).font(.headline).redacted(reason: .placeholder)
            }
        }
        .widgetURL(template?.url.map(data.interpolate).flatMap(URL.init(string:)))
        .containerBackground(for: .widget) { background }
    }

    private func node(_ t: AkanWidgetTemplate) -> AkanWidgetNode {
        let specific: AkanWidgetNode? = switch family {
        case .systemSmall: t.small
        case .systemMedium: t.medium
        case .systemLarge, .systemExtraLarge: t.large
        case .accessoryCircular: t.circular
        case .accessoryRectangular: t.rectangular
        case .accessoryInline: t.inline
        default: nil
        }
        return specific ?? t.default
    }
}

enum AkanWidgetFamilies {
    static func parse(_ names: [String]) -> [WidgetFamily] {
        names.compactMap {
            switch $0 {
            case "small": .systemSmall
            case "medium": .systemMedium
            case "large": .systemLarge
            case "circular": .accessoryCircular
            case "rectangular": .accessoryRectangular
            case "inline": .accessoryInline
            default: nil
            }
        }
    }
}

@MainActor
func akanWidgetConfiguration(kind: String, name: String, description: String, families: [String]) -> some WidgetConfiguration {
    StaticConfiguration(kind: kind, provider: AkanWidgetProvider(kind: kind)) { entry in
        AkanWidgetEntryView(entry: entry, name: name)
    }
    .configurationDisplayName(name)
    .description(description)
    .supportedFamilies(AkanWidgetFamilies.parse(families))
}
