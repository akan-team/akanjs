import Foundation

/// The background page's side of its work (BackgroundRunner), and a debug build's way to start it from the page in front.
final class BackgroundPlugin: BackgroundPluginSpec {
    static let id = "background"
    private let context: AkanNativePluginContext

    init(context: AkanNativePluginContext) { self.context = context }

    static func launched() {
        AkanNativeBackground.page = BackgroundRunner.shared
        AccountOwner.keeps(BackgroundRunner.shared, last: true)
    }

    func task(_ reply: AkanNativeReply<BackgroundTaskResult>) {
        guard !context.hasWindow else { return reply.reject(.unsupported, "only the background page is given work") }
        reply.resolve(BackgroundTaskResult(task: BackgroundRunner.shared.next()))
    }

    func done(_ args: BackgroundDoneArgs, _ reply: AkanNativeReply<Void>) {
        guard !context.hasWindow else { return reply.reject(.unsupported, "only the background page is given work") }
        BackgroundRunner.shared.finish(args.id, AkanNativeBackgroundOutcome(rawValue: args.outcome.rawValue) ?? .failed)
        reply.resolve()
    }

    func run(_ args: BackgroundRunArgs, _ reply: AkanNativeReply<BackgroundRunResult>) {
        guard AkanNativeShellConfig.load().dev else { return reply.reject(.unsupported, "background.run() is for debug builds") }
        guard let page = AkanNativeBackground.pageFor(args.kind) else {
            return reply.reject(.notFound, "this web bundle has no \"\(args.kind)\" handler in its background.ts")
        }
        let schedules = page.schedule().keys.sorted()
        if args.kind == "schedule", !schedules.contains(args.name ?? "") {
            return reply.reject(.notFound, "this web bundle has no schedule named \"\(args.name ?? "")\" in its background.ts, which has: \(schedules.joined(separator: ", "))")
        }
        let started = Date()
        page.run(AkanNativeBackgroundWork(kind: args.kind, name: args.name, data: args.data ?? [:])) { outcome in
            reply.resolve(BackgroundRunResult(outcome: BackgroundOutcome(rawValue: outcome.rawValue) ?? .failed, ms: Date().timeIntervalSince(started) * 1000))
        }
    }
}
