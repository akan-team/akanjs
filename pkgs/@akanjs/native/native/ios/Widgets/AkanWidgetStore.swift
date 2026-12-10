// The widget extension's side of the App Group the widget and live-activity plugins write (plugins/*/ios):
// the same suite and keys, a template and a data object per kind, each a JSON document.

import Foundation

enum AkanWidgetStore {
    static let appGroupKey = "AkanNativeAppGroup"

    static var group: String? { Bundle.main.object(forInfoDictionaryKey: appGroupKey) as? String }

    static var defaults: UserDefaults? { group.flatMap { UserDefaults(suiteName: $0) } }

    static func templateKey(_ kind: String) -> String { "akan.widget.\(kind).template" }
    static func dataKey(_ kind: String) -> String { "akan.widget.\(kind).data" }

    static func template(_ kind: String) -> AkanWidgetTemplate? {
        guard let raw = defaults?.data(forKey: templateKey(kind)) else { return nil }
        return try? JSONDecoder().decode(AkanWidgetTemplate.self, from: raw)
    }

    static func data(_ kind: String) -> Data? { defaults?.data(forKey: dataKey(kind)) }

    static let actionPrefix = "akan.widget.action."

    //? One key per tap: the app removes what it delivered while this process may be adding, and a shared array would
    //? lose or repeat taps in that read-modify-write. The Darwin notification wakes an app that is already running.
    static func record(_ event: [String: Any]) {
        guard let defaults, let group else { return }
        defaults.set(event, forKey: actionPrefix + UUID().uuidString)
        let queued = defaults.dictionaryRepresentation().filter { $0.key.hasPrefix(actionPrefix) }
        for (key, _) in queued.sorted(by: { at($0.value) < at($1.value) }).dropLast(64) { defaults.removeObject(forKey: key) }
        CFNotificationCenterPostNotification(
            CFNotificationCenterGetDarwinNotifyCenter(), CFNotificationName("\(group).akan.widget.action" as CFString),
            nil, nil, true
        )
    }

    private static func at(_ event: Any) -> Double { (event as? [String: Any])?["at"] as? Double ?? 0 }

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
            out[key] = !AkanWidgetData.truthy(object[key])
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
            if let object = current as? [String: Any] {
                current = object[String(part)]
            } else if let array = current as? [Any], let index = Int(part), array.indices.contains(index) {
                current = array[index]
            } else {
                return nil
            }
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

    func truthy(_ path: String) -> Bool { Self.truthy(value(path)) }

    static func truthy(_ value: Any?) -> Bool {
        switch value {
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
