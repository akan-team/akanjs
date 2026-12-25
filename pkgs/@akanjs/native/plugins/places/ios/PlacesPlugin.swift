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
        switch PlaceCenter.shared.status {
        case .authorizedAlways: PlacesPermission(location: .always)
        case .authorizedWhenInUse: PlacesPermission(location: .whileInUse)
        case .notDetermined: PlacesPermission(location: .prompt)
        default: PlacesPermission(location: .denied)
        }
    }

    func checkPermission(_ reply: AkanNativeReply<PlacesPermission>) { reply.resolve(state) }

    func requestPermission(_ reply: AkanNativeReply<PlacesPermission>) {
        guard context.hasWindow else { return reply.reject(.unsupported, "a permission question needs a window") }
        switch state.location {
        case .prompt: PlaceCenter.shared.requestOnScreen { [self] in reply.resolve(state) }
        case .whileInUse: PlaceCenter.shared.requestAlways { [self] in reply.resolve(state) }
        default: reply.resolve(state)
        }
    }

    func set(_ args: PlacesSetArgs, _ reply: AkanNativeReply<Void>) {
        if let wrong = problem(args.places) { return reply.reject(.invalidArgs, wrong) }
        guard args.places.isEmpty || state.location == .always else {
            return reply.reject(.permissionDenied, "places need the location permission \"always\", and it is \"\(state.location.rawValue)\"")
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
