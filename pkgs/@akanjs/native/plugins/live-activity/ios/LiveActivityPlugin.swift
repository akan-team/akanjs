import ActivityKit
import Foundation

/// Starts, updates and ends the app's Live Activities; the widget extension draws them from the kind's template, which
/// setTemplate writes to the App Group (native/ios/Widgets/AkanActivityDefinition.swift reads the same key).
final class LiveActivityPlugin: LiveActivityPluginSpec {
    static let id = "live-activity"
    private let context: AkanNativePluginContext
    private lazy var events = LiveActivityEvents(context)
    private let defaults: UserDefaults?
    private let kinds: [String]
    private var watched: Set<String> = []
    private var listening: Set<String> = []
    private var pushToStartToken: String?
    /// A push-to-start token no page heard yet: delivered to the first listener, the latest only.
    private var pendingPushToStart: String?
    private var tasks: [Task<Void, Never>] = []

    init(context: AkanNativePluginContext) {
        self.context = context
        let group = Bundle.main.object(forInfoDictionaryKey: "AkanNativeAppGroup") as? String
        defaults = group.flatMap { UserDefaults(suiteName: $0) }
        kinds = Bundle.main.object(forInfoDictionaryKey: "AkanNativeActivityKinds") as? [String] ?? []
        guard defaults != nil, !kinds.isEmpty else { return }
        for activity in Activity<AkanActivityAttributes>.activities { watch(activity) }
        pushToStartToken = Activity<AkanActivityAttributes>.pushToStartToken.map(Self.hex)
        tasks.append(Task { [weak self] in
            for await activity in Activity<AkanActivityAttributes>.activityUpdates {
                guard let self else { return }
                if self.watched.contains(activity.id) { continue }
                self.watch(activity)
                self.events.started(Self.describe(activity))
            }
        })
        tasks.append(Task { [weak self] in
            for await token in Activity<AkanActivityAttributes>.pushToStartTokenUpdates {
                guard let self else { return }
                let hex = Self.hex(token)
                self.pushToStartToken = hex
                if self.listening.contains("pushToStartToken") {
                    self.events.pushToStartToken(LiveActivityPushToStartTokenEvent(token: hex))
                } else {
                    self.pendingPushToStart = hex
                }
            }
        })
    }

    isolated deinit {
        for task in tasks { task.cancel() }
    }

    func setTemplate(_ args: LiveActivitySetTemplateArgs, _ reply: AkanNativeReply<Void>) {
        guard let defaults else { return reply.reject(.unsupported, Self.noExtension) }
        guard kinds.contains(args.kind) else { return reply.reject(.invalidArgs, unknownKind(args.kind)) }
        guard let template = args.template as? [String: Any], JSONSerialization.isValidJSONObject(template),
              let json = try? JSONSerialization.data(withJSONObject: template) else {
            return reply.reject(.invalidArgs, "template must be a JSON object")
        }
        defaults.set(json, forKey: "akan.activity.\(args.kind).template")
        reply.resolve()
    }

    func getStatus(_ reply: AkanNativeReply<LiveActivityStatus>) {
        let info = ActivityAuthorizationInfo()
        reply.resolve(LiveActivityStatus(
            enabled: info.areActivitiesEnabled,
            frequentPushes: info.frequentPushesEnabled,
            pushToStartToken: pushToStartToken
        ))
    }

    func start(_ args: LiveActivityStartArgs, _ reply: AkanNativeReply<LiveActivityStartResult>) {
        guard defaults != nil else { return reply.reject(.unsupported, Self.noExtension) }
        guard kinds.contains(args.kind) else { return reply.reject(.invalidArgs, unknownKind(args.kind)) }
        guard ActivityAuthorizationInfo().areActivitiesEnabled else {
            return reply.reject(.permissionDenied, "the user turned off this app's Live Activities")
        }
        guard let state = Self.state(args.data) else { return reply.reject(.invalidArgs, "data must be JSON") }
        let content = ActivityContent(
            state: state,
            staleDate: args.staleDate.map(Self.date),
            relevanceScore: args.relevanceScore ?? 0
        )
        do {
            let activity = try Activity.request(
                attributes: AkanActivityAttributes(kind: args.kind),
                content: content,
                pushType: args.push == true ? .token : nil
            )
            watch(activity)
            reply.resolve(LiveActivityStartResult(id: activity.id))
        } catch {
            reply.reject(.internalError, "starting the Live Activity failed: \(error.localizedDescription)")
        }
    }

    func update(_ args: LiveActivityUpdateArgs, _ reply: AkanNativeReply<Void>) {
        guard let state = Self.state(args.data) else { return reply.reject(.invalidArgs, "data must be JSON") }
        let content = ActivityContent(
            state: state,
            staleDate: args.staleDate.map(Self.date),
            relevanceScore: args.relevanceScore ?? 0
        )
        let alert = args.alert.map {
            AlertConfiguration(title: "\($0.title)", body: "\($0.body)", sound: .default)
        }
        let id = args.id
        Task.detached {
            guard let activity = Self.find(id) else { return reply.reject(.notFound, Self.gone(id)) }
            await activity.update(content, alertConfiguration: alert)
            reply.resolve()
        }
    }

    func end(_ args: LiveActivityEndArgs, _ reply: AkanNativeReply<Void>) {
        var content: ActivityContent<AkanActivityAttributes.ContentState>?
        if let data = args.data {
            guard let state = Self.state(data) else { return reply.reject(.invalidArgs, "data must be JSON") }
            content = ActivityContent(state: state, staleDate: nil)
        }
        let policy: ActivityUIDismissalPolicy = if let at = args.dismissAt {
            .after(Self.date(at))
        } else if args.dismissal == .immediate {
            .immediate
        } else {
            .default
        }
        let id = args.id
        let ending = content
        Task.detached {
            guard let activity = Self.find(id) else { return reply.reject(.notFound, Self.gone(id)) }
            await activity.end(ending, dismissalPolicy: policy)
            reply.resolve()
        }
    }

    func list(_ reply: AkanNativeReply<LiveActivityListResult>) {
        reply.resolve(LiveActivityListResult(activities: Activity<AkanActivityAttributes>.activities.map(Self.describe)))
    }

    func startListening(_ event: String) {
        listening.insert(event)
        if event == "pushToStartToken", let token = pendingPushToStart {
            pendingPushToStart = nil
            events.pushToStartToken(LiveActivityPushToStartTokenEvent(token: token))
        }
    }

    func stopListening(_ event: String) {
        listening.remove(event)
    }

    private func watch(_ activity: Activity<AkanActivityAttributes>) {
        guard watched.insert(activity.id).inserted else { return }
        let id = activity.id
        let kind = activity.attributes.kind
        tasks.append(Task { [weak self] in
            for await token in activity.pushTokenUpdates {
                self?.events.pushToken(LiveActivityPushTokenEvent(id: id, kind: kind, token: Self.hex(token)))
            }
        })
        tasks.append(Task { [weak self] in
            for await state in activity.activityStateUpdates {
                self?.events.state(LiveActivityStateEvent(id: id, kind: kind, state: Self.state(state)))
            }
        })
    }

    private static let noExtension = "the app has no Live Activities (declare widgets.liveActivities in the config)"

    private func unknownKind(_ kind: String) -> String {
        "kind \(kind) is not among widgets.liveActivities.kinds (\(kinds.joined(separator: ", ")))"
    }

    nonisolated private static func gone(_ id: String) -> String { "no Live Activity \(id): it ended or was dismissed" }

    nonisolated private static func find(_ id: String) -> Activity<AkanActivityAttributes>? {
        Activity<AkanActivityAttributes>.activities.first { $0.id == id }
    }

    private static func describe(_ activity: Activity<AkanActivityAttributes>) -> LiveActivity {
        let raw = Data(activity.content.state.data.utf8)
        let data = (try? JSONSerialization.jsonObject(with: raw)) as? [String: Any] ?? [:]
        return LiveActivity(
            id: activity.id,
            kind: activity.attributes.kind,
            state: state(activity.activityState),
            data: data,
            pushToken: activity.pushToken.map(hex)
        )
    }

    private static func state(_ data: [String: Any]) -> AkanActivityAttributes.ContentState? {
        guard JSONSerialization.isValidJSONObject(data),
              let json = try? JSONSerialization.data(withJSONObject: data) else { return nil }
        return AkanActivityAttributes.ContentState(data: String(decoding: json, as: UTF8.self))
    }

    nonisolated private static func state(_ state: ActivityState) -> LiveActivityState {
        switch state {
        case .active: .active
        case .stale: .stale
        case .ended: .ended
        case .dismissed: .dismissed
        case .pending: .pending
        @unknown default: .active
        }
    }

    nonisolated private static func date(_ ms: Double) -> Date { Date(timeIntervalSince1970: ms / 1000) }

    nonisolated private static func hex(_ data: Data) -> String {
        data.map { String(format: "%02x", $0) }.joined()
    }
}
