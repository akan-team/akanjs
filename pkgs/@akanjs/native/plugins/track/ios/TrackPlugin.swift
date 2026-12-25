import Foundation

/// The page's door to TrackRecorder, which goes on without it.
final class TrackPlugin: TrackPluginSpec {
    static let id = "track"
    private static let most = 5000.0
    private let context: AkanNativePluginContext
    private let events: TrackEvents

    init(context: AkanNativePluginContext) {
        self.context = context
        events = TrackEvents(context)
        if context.hasWindow { TrackRecorder.shared.handOver() } // what failed after the last stop()
    }

    func start(_ args: TrackOptions, _ reply: AkanNativeReply<Void>) {
        guard context.hasWindow else { return reply.reject(.unsupported, "a track starts on the screen") }
        let distance = args.distance ?? TrackRecorder.distance
        guard distance >= 0, distance <= 100_000 else { return reply.reject(.invalidArgs, "distance must be meters from 0 to 100000") }
        guard !args.title.trimmingCharacters(in: .whitespaces).isEmpty else { return reply.reject(.invalidArgs, "title says what the user started") }
        TrackRecorder.shared.authorize { allowed in
            guard allowed else { return reply.reject(.permissionDenied, "location access was denied") }
            TrackRecorder.shared.start(distance: distance, append: args.append ?? false)
            reply.resolve()
        }
    }

    func stop(_ reply: AkanNativeReply<Void>) {
        TrackRecorder.shared.stop()
        reply.resolve()
    }

    func getState(_ reply: AkanNativeReply<TrackState>) {
        let recorder = TrackRecorder.shared
        reply.resolve(TrackState(recording: recorder.recording, since: recorder.store.since.map { ($0.timeIntervalSince1970 * 1000).rounded() }, count: Double(recorder.store.count)))
    }

    func points(_ args: TrackPointsOptions, _ reply: AkanNativeReply<TrackPointsResult>) {
        let limit = Int(min(Self.most, max(1, args.limit ?? Self.most)))
        reply.resolve(TrackPointsResult(points: TrackRecorder.shared.store.points(after: args.after ?? 0, limit: limit)))
    }

    func startListening(_ event: String) {
        guard event == "point" else { return }
        TrackRecorder.shared.onPoint = { [events] in events.point($0) }
    }

    func stopListening(_ event: String) {
        if event == "point" { TrackRecorder.shared.onPoint = nil }
    }
}
