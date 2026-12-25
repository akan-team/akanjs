import CoreLocation
import UIKit

/// The page's door to PlaceCenter, which watches without it.
final class PlacesPlugin: PlacesPluginSpec {
    static let id = "places"
    private static let most = 20
    private let context: AkanNativePluginContext
    private let events: PlacesEvents
    private var foreground: (any NSObjectProtocol)?

    static func launched() { _ = PlaceCenter.shared }

    init(context: AkanNativePluginContext) {
        self.context = context
        events = PlacesEvents(context)
    }

    private var state: PlacesPermission {
        let center = PlaceCenter.shared
        switch center.status {
        case .authorizedAlways: return PlacesPermission(location: .granted, precise: center.precise, always: .granted)
        case .authorizedWhenInUse: return PlacesPermission(location: .granted, precise: center.precise, always: center.askedAlways ? .denied : .prompt)
        case .notDetermined: return PlacesPermission(location: .prompt, precise: nil, always: .prompt)
        default: return PlacesPermission(location: .denied, precise: nil, always: .denied)
        }
    }

    func checkPermission(_ reply: AkanNativeReply<PlacesPermission>) { reply.resolve(state) }

    func requestPermission(_ reply: AkanNativeReply<PlacesPermission>) {
        guard context.hasWindow else { return reply.reject(.unsupported, "a permission question needs a window") }
        let now = state
        if now.location == .prompt {
            PlaceCenter.shared.requestOnScreen { [self] in reply.resolve(state) }
        } else if now.location == .granted, now.always == .prompt {
            PlaceCenter.shared.requestAlways { [self] in reply.resolve(state) }
        } else {
            reply.resolve(now)
        }
    }

    func set(_ args: PlacesSetArgs, _ reply: AkanNativeReply<Void>) {
        if let wrong = problem(args.places) { return reply.reject(.invalidArgs, wrong) }
        let now = state
        guard args.places.isEmpty || (now.always == .granted && now.precise == true) else {
            return reply.reject(.permissionDenied, "places need the precise location at all times: see requestPermission()")
        }
        PlaceCenter.shared.set(args.places)
        reply.resolve()
    }

    private func problem(_ places: [PlacesPlace]) -> String? {
        if places.count > Self.most { return "a phone watches at most \(Self.most) places" }
        if Set(places.map(\.id)).count != places.count { return "two places have the same id" }
        let wrong = places.first { $0.id.isEmpty || !(-90...90).contains($0.latitude) || !(-180...180).contains($0.longitude) || !(100...100_000).contains($0.radius) }
        return wrong.map { "the place \"\($0.id)\" needs an id, a latitude, a longitude and a radius from 100 to 100000 meters" }
    }

    func list(_ reply: AkanNativeReply<PlacesListResult>) {
        reply.resolve(PlacesListResult(places: PlaceCenter.shared.watched.map { id, place in
            PlacesPlace(id: id, latitude: place.latitude, longitude: place.longitude, radius: place.radius)
        }))
    }

    // MARK: events

    func startListening(_ event: String) {
        guard event == "place", context.hasWindow else { return }
        PlaceCenter.shared.onPlace = { [events] in events.place($0) }
        tellKept()
        foreground = NotificationCenter.default.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.tellKept() }
        }
    }

    private func tellKept() {
        guard UIApplication.shared.applicationState != .background else { return }
        for event in PlaceCenter.shared.takeKept() { events.place(event) }
    }

    func stopListening(_ event: String) {
        guard event == "place", context.hasWindow else { return }
        PlaceCenter.shared.onPlace = nil
        if let foreground { NotificationCenter.default.removeObserver(foreground) }
        foreground = nil
    }
}
