import UIKit

/// The half minute iOS gives an app that was left in the middle of something. One that keeps it any longer is ended.
@MainActor
final class TransfersAwake {
    private var id = UIBackgroundTaskIdentifier.invalid

    init() {
        id = UIApplication.shared.beginBackgroundTask(withName: "akan.transfers") { [weak self] in MainActor.assumeIsolated { self?.end() } }
    }

    func end() {
        UIApplication.shared.endBackgroundTask(id)
        id = .invalid
    }
}
