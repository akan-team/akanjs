import Foundation

/// Files that travel in the system's own process (TransferCenter); this is one window's door to them.
final class TransfersPlugin: TransfersPluginSpec {
    static let id = "transfers"
    private let events: TransfersEvents
    private let owner: ObjectIdentifier

    init(context: AkanNativePluginContext) {
        events = TransfersEvents(context)
        owner = context.owner
    }

    static func launched() { TransferCenter.shared.launched() }

    func download(_ args: TransfersDownloadOptions, _ reply: AkanNativeReply<TransfersDownloadResult>) {
        guard let plan = checked(reply.call, "download from", { try TransferPlan(args) }) else { return }
        guard !plan.isFolder else { return reply.reject(.invalidArgs, "\(plan.file.path) is a folder in \(plan.file.base.rawValue)") }
        let record = TransferRecord(plan: plan, options: args.akanNativeJSON, scope: reply.call.scope)
        TransferCenter.shared.add(record)
        reply.resolve(TransfersDownloadResult(id: record.id))
    }

    func upload(_ args: TransfersUploadOptions, _ reply: AkanNativeReply<TransfersUploadResult>) {
        guard let plan = checked(reply.call, "upload to", { try TransferPlan(args) }) else { return }
        var folder: ObjCBool = false
        guard FileManager.default.fileExists(atPath: plan.location.path, isDirectory: &folder), !folder.boolValue else {
            return reply.reject(.notFound, "\(plan.file.path) is no file in \(plan.file.base.rawValue)")
        }
        let length = (try? FileManager.default.attributesOfItem(atPath: plan.location.path)[.size] as? Int) ?? 0
        do { _ = try plan.cuts(of: length) } catch { return reply.reject(.invalidArgs, (error as? HttpFailure)?.message ?? error.localizedDescription) }
        let record = TransferRecord(plan: plan, options: args.akanNativeJSON, scope: reply.call.scope, length: length)
        let (pieces, boundary) = (record.pieces, record.boundary)
        let awake = TransfersAwake()
        let forgotten = TransferCenter.shared.forgotten
        Task { @MainActor in
            defer { awake.end() }
            do {
                // All at once: only what the system already has goes on while the app sleeps.
                try await Task.detached {
                    for piece in pieces { try plan.writeForm(to: piece.body, boundary: boundary, index: piece.index, cut: piece.cut) }
                    if plan.forget, plan.isForm { try FileManager.default.removeItem(at: plan.location) }
                }.value
                guard forgotten == TransferCenter.shared.forgotten else { throw CancellationError() }
                TransferCenter.shared.add(record)
                reply.resolve(TransfersUploadResult(id: record.id))
            } catch is CancellationError {
                record.forget()
                if plan.forget { try? FileManager.default.removeItem(at: plan.location) }
                reply.reject(.cancelled, "who asked for it has signed out")
            } catch {
                record.forget()
                reply.reject(.internalError, "the form could not be written: \(error.localizedDescription)")
            }
        }
    }

    private func checked(_ call: AkanNativeCall, _ what: String, _ plan: () throws -> TransferPlan) -> TransferPlan? {
        do {
            let plan = try plan()
            return call.inScope(["url": plan.url], urlFields: ["url"], what: "\(what) \(plan.url)") ? plan : nil
        } catch {
            let failure = error as? HttpFailure
            call.reject(failure?.code ?? .invalidArgs, failure?.message ?? error.localizedDescription)
            return nil
        }
    }

    func list(_ reply: AkanNativeReply<TransfersListResult>) {
        reply.resolve(TransfersListResult(transfers: TransferCenter.shared.list()))
    }

    func pause(_ args: TransfersPauseArgs, _ reply: AkanNativeReply<Void>) { with(args.id, reply) { TransferCenter.shared.pause($0) } }
    func resume(_ args: TransfersResumeArgs, _ reply: AkanNativeReply<Void>) { with(args.id, reply) { TransferCenter.shared.resume($0) } }
    func cancel(_ args: TransfersCancelArgs, _ reply: AkanNativeReply<Void>) {
        if TransferCenter.shared.forgetLost(args.id) { reply.resolve() } else { with(args.id, reply) { TransferCenter.shared.cancel($0) } }
    }

    private func with(_ id: String, _ reply: AkanNativeReply<Void>, _ work: (TransferRecord) -> Void) {
        guard let record = TransferCenter.shared.underWay(id) else { return reply.reject(.notFound, "no transfer \(id) is under way") }
        work(record)
        reply.resolve()
    }

    func startListening(_ event: String) {
        if event == "progress" {
            TransferCenter.shared.listen(owner, progress: { [weak self] in self?.events.progress($0) })
        } else if event == "end" {
            TransferCenter.shared.listen(owner, end: { [weak self] end in
                self?.events.end(end)
                return self != nil
            })
        }
    }

    func stopListening(_ event: String) {
        if event == "progress" { TransferCenter.shared.unlistenProgress(owner) } else { TransferCenter.shared.unlistenEnd(owner) }
    }
}
