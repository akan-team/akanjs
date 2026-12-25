import CoreLocation
import Foundation

/// Writes the way down and hands it to the background page. The updates started on the screen keep the app running behind
/// another one, with the system's location mark; they end with the app.
@MainActor
final class TrackRecorder: NSObject, CLLocationManagerDelegate, AccountKeeper {
    static let shared = TrackRecorder()
    static let distance = 10.0
    private static let handEvery: TimeInterval = 60
    private static let atOnce = 500
    private static let kind = "positions"

    let store = TrackStore()
    var onPoint: ((TrackPoint) -> Void)?
    private(set) var recording = false
    private let manager = CLLocationManager()
    private var asked: [@MainActor (Bool) -> Void] = []
    private var startedAt = Date.distantPast
    private var handedAt = Date.distantPast
    private var handing = false
    private var told: [@MainActor () -> Void] = []

    override private init() {
        super.init()
        manager.delegate = self
        AccountOwner.keeps(self)
    }

    func authorize(_ then: @escaping @MainActor (Bool) -> Void) {
        guard manager.authorizationStatus == .notDetermined else { return then(allowed) }
        asked.append(then)
        manager.requestWhenInUseAuthorization()
    }

    private var allowed: Bool { [.authorizedWhenInUse, .authorizedAlways].contains(manager.authorizationStatus) }

    func start(distance: Double, append: Bool) {
        if !append || store.since == nil { store.begin() }
        startedAt = Date()
        handedAt = startedAt
        manager.desiredAccuracy = kCLLocationAccuracyBest
        manager.distanceFilter = distance > 0 ? distance : kCLDistanceFilterNone
        manager.pausesLocationUpdatesAutomatically = false
        manager.allowsBackgroundLocationUpdates = true // throws without the background mode, which this plugin brings
        manager.showsBackgroundLocationIndicator = true
        manager.startUpdatingLocation()
        recording = true
    }

    func stop() {
        guard recording else { return }
        silence()
        handOver()
    }

    private func silence() {
        recording = false
        manager.stopUpdatingLocation()
        manager.allowsBackgroundLocationUpdates = false
    }

    func left(_ answer: @escaping @MainActor ([String: Int]) -> Void) {
        guard AkanNativeBackground.pageFor(Self.kind) != nil else { return answer([:]) }
        handOver { [store] in answer([Self.kind: store.points(from: store.handed, limit: .max).count]) }
    }

    func forget() {
        silence()
        store.clear()
    }

    private func moved(_ points: [TrackPoint]) {
        guard recording else { return }
        // CoreLocation begins with the last place it knows, which may be hours old.
        let oldest = (startedAt.timeIntervalSince1970 - 30) * 1000
        for point in points where point.timestamp >= oldest {
            do { try store.add(point) } catch { return AkanNativeLog.info("track: a point was not written: \(error.localizedDescription)") }
            onPoint?(point)
        }
        if Date().timeIntervalSince(handedAt) >= Self.handEvery { handOver() }
    }

    /// What the page has not had yet. It stays in the file, so what fails goes with the next ones. `then`: all is taken, or one failed.
    func handOver(_ then: (@MainActor () -> Void)? = nil) {
        if let then { told.append(then) }
        guard !handing else { return }
        guard let page = AkanNativeBackground.pageFor(Self.kind) else { return over() }
        let from = store.handed
        let since = store.since
        let points = store.points(from: from, limit: Self.atOnce)
        guard !points.isEmpty else { return over() }
        handing = true
        handedAt = Date()
        page.run(AkanNativeBackgroundWork(kind: Self.kind, data: ["points": points.map(\.akanNativeJSON)])) { [self] outcome in
            handing = false
            guard outcome != .failed, store.since == since else { return over() }
            store.handed = from + points.count
            if points.count == Self.atOnce || !recording || !told.isEmpty { handOver() }
        }
    }

    private func over() {
        let waiting = told
        told = []
        for then in waiting { then() }
    }

    // MARK: CLLocationManagerDelegate

    nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        MainActor.assumeIsolated {
            guard self.manager.authorizationStatus != .notDetermined else { return }
            let asked = asked
            self.asked = []
            for then in asked { then(allowed) }
        }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        let points = locations.filter { $0.horizontalAccuracy >= 0 }.map { location in
            let p = GeolocationPosition(location)
            return TrackPoint(latitude: p.latitude, longitude: p.longitude, accuracy: p.accuracy, altitude: p.altitude, altitudeAccuracy: p.altitudeAccuracy, heading: p.heading, speed: p.speed, timestamp: p.timestamp)
        }
        MainActor.assumeIsolated { moved(points) }
    }

    /// It keeps trying: a tunnel, or a permission the user gives back.
    nonisolated func locationManager(_ manager: CLLocationManager, didFailWithError error: any Error) {
        let message = error.localizedDescription
        MainActor.assumeIsolated { AkanNativeLog.info("track: \(message)") }
    }
}
