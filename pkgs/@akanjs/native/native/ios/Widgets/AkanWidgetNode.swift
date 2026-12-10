// The view tree an app declares in TypeScript (plugins/widget/src/template.ts). A node of a type this renderer
// does not know draws nothing, so a page that ships a newer tree over the air never breaks an older extension.

import Foundation

struct AkanWidgetTemplate: Codable, Sendable {
    var `default`: AkanWidgetNode
    var small: AkanWidgetNode?
    var medium: AkanWidgetNode?
    var large: AkanWidgetNode?
    var circular: AkanWidgetNode?
    var rectangular: AkanWidgetNode?
    var inline: AkanWidgetNode?
    var background: String?
    var url: String?
}

/// A number, or the path of one in the data object.
enum AkanWidgetNumber: Codable, Sendable, Hashable {
    case value(Double)
    case path(String)

    init(from decoder: any Decoder) throws {
        let single = try decoder.singleValueContainer()
        if let n = try? single.decode(Double.self) { self = .value(n) } else { self = .path(try single.decode(String.self)) }
    }

    func encode(to encoder: any Encoder) throws {
        var single = encoder.singleValueContainer()
        switch self {
        case .value(let n): try single.encode(n)
        case .path(let p): try single.encode(p)
        }
    }

    func resolve(_ data: AkanWidgetData) -> Double? {
        switch self {
        case .value(let n): n
        case .path(let p): data.number(p)
        }
    }
}

struct AkanWidgetFrame: Codable, Sendable, Hashable {
    var width: Double?
    var height: Double?
    var maxWidth: AkanWidgetNumber?
    var maxHeight: AkanWidgetNumber?
}

struct AkanWidgetNode: Codable, Sendable, Hashable {
    var type: String
    var children: [AkanWidgetNode]?
    var spacing: Double?
    var minLength: Double?
    var text: String?
    var name: String?
    var value: AkanWidgetNumber?
    var total: AkanWidgetNumber?
    var label: String?
    var date: AkanWidgetNumber?
    var style: String?
    var font: String?
    var weight: String?
    var design: String?
    var color: String?
    var align: String?
    var padding: Double?
    var opacity: Double?
    var lineLimit: Int?
    var frame: AkanWidgetFrame?
    var when: String?
    var url: String?
    var action: String?
    var toggle: String?
}
