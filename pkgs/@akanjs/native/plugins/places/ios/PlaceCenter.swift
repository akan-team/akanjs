import CoreLocation
import UIKit

/// The places the app watches, as regions of the system, which starts the app for them. Region monitoring rather than
/// CLMonitor: the oldest iOS here has only that, and one way serves all.
@MainActor
final class PlaceCenter: NSObject, CLLocationManagerDelegate, AccountKeeper {
    static let shared = PlaceCenter()
    static let kind = "place"
    private static let key = "akan-native.places"

    struct Watched: Codable, Equatable {
        let latitude: Double
        let longitude: Double
        let radius: Double
        var inside = false
    }

    /// The page on the screen, while it listens.
    var onPlace: ((PlacesPlaceEvent) -> Void)?
    private let manager = CLLocationManager()
    private var asked: [@MainActor () -> Void] = []

    override private init() {
        super.init()
        AccountOwner.keeps(self)
        // Told by a backup of another phone: this one has not asked anything yet.
        if askedAlways, status == .notDetermined { askedAlways = false }
        manager.delegate = self // the events of a start in the background come to it
    }

    var status: CLAuthorizationStatus { manager.authorizationStatus }
    var precise: Bool { manager.accuracyAuthorization == .fullAccuracy }
    private(set) var askedAlways: Bool {
        get { UserDefaults.standard.bool(forKey: "\(Self.key).asked") }
        set { UserDefaults.standard.set(newValue, forKey: "\(Self.key).asked") }
    }

    // MARK: permission

    func requestOnScreen(_ then: @escaping @MainActor () -> Void) {
        asked.append(then)
        manager.requestWhenInUseAuthorization()
    }

    /// iOS asks once and says nothing when it does not ask: a question takes the app out of "active" until it is answered.
    func requestAlways(_ then: @escaping @MainActor () -> Void) {
        askedAlways = true
        manager.requestAlwaysAuthorization()
        Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(700))
            while UIApplication.shared.applicationState != .active { try? await Task.sleep(for: .milliseconds(200)) }
            then()
        }
    }

    // MARK: places

    private(set) var watched: [String: Watched] {
        get { UserDefaults.standard.data(forKey: Self.key).flatMap { try? JSONDecoder().decode([String: Watched].self, from: $0) } ?? [:] }
        set { UserDefaults.standard.set(try? JSONEncoder().encode(newValue), forKey: Self.key) }
    }

    func set(_ places: [PlacesPlace]) {
        let old = watched
        var next: [String: Watched] = [:]
        for place in places {
            let new = Watched(latitude: place.latitude, longitude: place.longitude, radius: place.radius)
            let known = old[place.id].flatMap { $0.latitude == new.latitude && $0.longitude == new.longitude && $0.radius == new.radius ? $0 : nil }
            next[place.id] = known ?? new
        }
        watched = next
        for region in manager.monitoredRegions where next[region.identifier] == nil { manager.stopMonitoring(for: region) }
        for (id, place) in next { watch(id, place) }
    }

    /// Takes the place of the one with the same name.
    private func watch(_ id: String, _ place: Watched) {
        let center = CLLocationCoordinate2D(latitude: place.latitude, longitude: place.longitude)
        manager.startMonitoring(for: CLCircularRegion(center: center, radius: min(place.radius, manager.maximumRegionMonitoringDistance), identifier: id))
    }

    /// A backup brings the places to a new phone, and not the regions of the system.
    private func watchLost() {
        guard status == .authorizedAlways else { return }
        let regions = Set(manager.monitoredRegions.map(\.identifier))
        for (id, place) in watched where !regions.contains(id) { watch(id, place) }
    }

    /// Nothing: what no handler took of them waits with the hidden page.
    func left(_ answer: @escaping @MainActor ([String: Int]) -> Void) { answer([:]) }

    func forget() { set([]) }

    private func crossed(_ id: String, _ entered: Bool) {
        guard var place = watched[id], place.inside != entered else { return } // told twice: as a crossing and as a state
        place.inside = entered
        watched[id] = place
        tell(PlacesPlaceEvent(id: id, event: entered ? .enter : .leave, at: (Date().timeIntervalSince1970 * 1000).rounded(), late: nil))
    }

    private func tell(_ event: PlacesPlaceEvent) {
        if let onPlace, UIApplication.shared.applicationState != .background { return onPlace(event) }
        guard let page = AkanNativeBackground.pageFor(Self.kind) else { return AkanNativeBackground.page?.keep(Self.kind, event.akanNativeJSON) ?? () }
        page.run(AkanNativeBackgroundWork(kind: Self.kind, data: event.akanNativeJSON)) { outcome in
            if outcome == .failed { page.keep(Self.kind, event.akanNativeJSON) }
        }
    }

    /// What nothing could take, for the page that listens now.
    func takeKept() -> [PlacesPlaceEvent] {
        (AkanNativeBackground.page?.takeKept(Self.kind) ?? []).compactMap { json in
            guard let id = json["id"] as? String, let event = (json["event"] as? String).flatMap(PlacesPlaceEventKind.init(rawValue:)), let at = (json["at"] as? NSNumber)?.doubleValue else { return nil }
            return PlacesPlaceEvent(id: id, event: event, at: at, late: true)
        }
    }

    // MARK: CLLocationManagerDelegate

    nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        MainActor.assumeIsolated {
            guard status != .notDetermined else { return }
            let asked = asked
            self.asked = []
            for then in asked { then() }
            watchLost()
        }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didStartMonitoringFor region: CLRegion) {
        manager.requestState(for: region)
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didDetermineState state: CLRegionState, for region: CLRegion) {
        let id = region.identifier
        guard state != .unknown else { return }
        MainActor.assumeIsolated { crossed(id, state == .inside) }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didEnterRegion region: CLRegion) {
        let id = region.identifier
        MainActor.assumeIsolated { crossed(id, true) }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didExitRegion region: CLRegion) {
        let id = region.identifier
        MainActor.assumeIsolated { crossed(id, false) }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, monitoringDidFailFor region: CLRegion?, withError error: any Error) {
        let what = "\(region?.identifier ?? "all"): \(error.localizedDescription)"
        MainActor.assumeIsolated { AkanNativeLog.info("places: \(what)") }
    }
}
