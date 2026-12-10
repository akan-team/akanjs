// The widget extension's side of the App Group the widget and live-activity plugins write (plugins/*/ios):
// the same suite and keys, a template and a data object per kind, each a JSON document.

import Foundation

enum AkanWidgetStore {
    static let appGroupKey = "AkanNativeAppGroup"

    static var defaults: UserDefaults? {
        guard let group = Bundle.main.object(forInfoDictionaryKey: appGroupKey) as? String else { return nil }
        return UserDefaults(suiteName: group)
    }

    static func templateKey(_ kind: String) -> String { "akan.widget.\(kind).template" }
    static func dataKey(_ kind: String) -> String { "akan.widget.\(kind).data" }

    static func template(_ kind: String) -> AkanWidgetTemplate? {
        guard let raw = defaults?.data(forKey: templateKey(kind)) else { return nil }
        return try? JSONDecoder().decode(AkanWidgetTemplate.self, from: raw)
    }

    static func data(_ kind: String) -> Data? { defaults?.data(forKey: dataKey(kind)) }

    static let actionsKey = "akan.widget.actions"

    /// Queues a tap for the widget plugin, which hands the queue to the page when it listens or the app comes back.
    static func record(_ event: [String: Any]) {
        guard let defaults else { return }
        let queue = (defaults.array(forKey: actionsKey) as? [[String: Any]]) ?? []
        defaults.set(Array((queue + [event]).suffix(64)), forKey: actionsKey)
    }

    static func flip(_ kind: String, _ path: String) {
        guard let defaults else { return }
        let raw = defaults.data(forKey: dataKey(kind))
        var root = raw.flatMap { (try? JSONSerialization.jsonObject(with: $0)) as? [String: Any] } ?? [:]
        root = flipped(root, path.split(separator: ".").map(String.init)[...])
        if let json = try? JSONSerialization.data(withJSONObject: root) { defaults.set(json, forKey: dataKey(kind)) }
    }

    private static func flipped(_ object: [String: Any], _ path: ArraySlice<String>) -> [String: Any] {
        guard let key = path.first else { return object }
        var out = object
        if path.count == 1 {
            out[key] = !((object[key] as? Bool) ?? false)
        } else {
            out[key] = flipped(object[key] as? [String: Any] ?? [:], path.dropFirst())
        }
        return out
    }
}

struct AkanWidgetData {
    let root: [String: Any]

    init(_ raw: Data?) {
        root = raw.flatMap { (try? JSONSerialization.jsonObject(with: $0)) as? [String: Any] } ?? [:]
    }

    func value(_ path: String) -> Any? {
        var current: Any? = root
        for part in path.split(separator: ".") {
            guard let object = current as? [String: Any] else { return nil }
            current = object[String(part)]
        }
        return current is NSNull ? nil : current
    }

    func number(_ path: String) -> Double? {
        switch value(path) {
        case let n as NSNumber: n.doubleValue
        case let s as String: Double(s)
        default: nil
        }
    }

    func text(_ path: String) -> String {
        switch value(path) {
        case nil: ""
        case let s as String: s
        case let n as NSNumber where CFGetTypeID(n) == CFBooleanGetTypeID(): n.boolValue ? "true" : "false"
        case let n as NSNumber:
            n.doubleValue.rounded() == n.doubleValue && abs(n.doubleValue) < 1e15
                ? String(Int64(n.doubleValue)) : String(n.doubleValue)
        case let v?: "\(v)"
        }
    }

    func truthy(_ path: String) -> Bool {
        switch value(path) {
        case nil: false
        case let n as NSNumber: n.doubleValue != 0
        case let s as String: !s.isEmpty
        case let a as [Any]: !a.isEmpty
        default: true
        }
    }

    func interpolate(_ template: String) -> String {
        var out = ""
        var rest = Substring(template)
        while let open = rest.range(of: "{{") {
            out += rest[..<open.lowerBound]
            guard let close = rest[open.upperBound...].range(of: "}}") else {
                rest = rest[open.lowerBound...]
                break
            }
            out += text(rest[open.upperBound..<close.lowerBound].trimmingCharacters(in: .whitespaces))
            rest = rest[close.upperBound...]
        }
        return out + rest
    }
}
