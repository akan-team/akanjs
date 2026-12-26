import StoreKit
import UIKit

final class StoreReviewPlugin: StoreReviewPluginSpec {
    static let id = "store-review"
    private let context: AkanNativePluginContext

    init(context: AkanNativePluginContext) {
        self.context = context
    }

    func request(_ reply: AkanNativeReply<StoreReviewResult>) {
        guard let scene = context.windowScene, scene.activationState == .foregroundActive else {
            return reply.resolve(StoreReviewResult(asked: false))
        }
        AppStore.requestReview(in: scene)
        reply.resolve(StoreReviewResult(asked: true))
    }
}
