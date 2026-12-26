import UIKit

/// The app's transfers, whatever happens to its windows: one background URLSession, whose work the system does in a
/// process of its own. It lasts over a suspended or ended app; the app is started again, without a window, to hear how
/// it went (AkanNativeAppServices.sessionHandlers).
@MainActor
final class TransferCenter: NSObject, AccountKeeper {
    static let shared = TransferCenter()
    private static let patience: TimeInterval = 7 * 24 * 3600
    private static let maxAnswer = 64 * 1024
    private static let start: TimeInterval = 5
    private static let identifier = "\(Bundle.main.bundleIdentifier ?? "app").transfers"
    /// Errors of a network that may come back; the system tries most of them again without a word.
    private static let network: Set<Int> = [
        NSURLErrorTimedOut, NSURLErrorCannotFindHost, NSURLErrorCannotConnectToHost, NSURLErrorNetworkConnectionLost,
        NSURLErrorDNSLookupFailed, NSURLErrorNotConnectedToInternet, NSURLErrorBackgroundSessionWasDisconnected,
    ]

    private var records: [String: TransferRecord] = [:]
    private var isRead = false
    private var windows: [ObjectIdentifier: (TransfersTransferEnd) -> Bool] = [:]
    private var progress: [ObjectIdentifier: (TransfersTransferProgress) -> Void] = [:]
    /// Errors met while a finished download was put in its place, by record.
    private var misplaced: [String: String] = [:]
    private var answers: [String: Data] = [:]
    /// Bytes of the pieces under way, by their name.
    private var moving: [String: Int64] = [:]

    private lazy var session: URLSession = {
        let config = URLSessionConfiguration.background(withIdentifier: Self.identifier)
        config.sessionSendsLaunchEvents = true
        config.timeoutIntervalForResource = Self.patience
        config.httpCookieStorage = nil
        config.httpShouldSetCookies = false
        config.urlCache = nil
        return URLSession(configuration: config, delegate: self, delegateQueue: .main)
    }()

    /// Ends the background page is working on.
    private var handed: Set<String> = []
    private var late: Timer?

    private lazy var front = NotificationCenter.default.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { _ in
        MainActor.assumeIsolated {
            TransferCenter.shared.read()
            TransferCenter.shared.tell()
        }
    }

    /// At every start of the process, before the system hands over what ended without it.
    func launched() {
        AccountOwner.keeps(self)
        _ = front
        read()
    }

    /// Again when the app comes to the screen, if the phone was still locked at its start.
    private func read() {
        guard !isRead, let kept = TransferRecord.all() else { return }
        isRead = true
        for record in kept { records[record.id] = record }
        TransferRecord.dropStrayForms()
        // Without a record as well: the system may have started the app for one just forgotten, and waits for heardAll.
        _ = session
        // What ended meanwhile is told right after the session is made; only then is a transfer without a task a lost one.
        DispatchQueue.main.asyncAfter(deadline: .now() + 3) { MainActor.assumeIsolated { self.findLost() } }
    }

    private func findLost() {
        withTasks { tasks in
            for task in tasks.values where self.work(of: task) == nil { task.cancel() }
            for record in self.records.values where record.end == nil && !record.paused {
                for piece in record.left where tasks[piece.name] == nil { self.go(record, piece) }
            }
        }
    }

    // MARK: pages

    func listen(_ owner: ObjectIdentifier, end: @escaping (TransfersTransferEnd) -> Bool) {
        windows[owner] = end
        _ = front
        tell()
    }

    func listen(_ owner: ObjectIdentifier, progress listener: @escaping (TransfersTransferProgress) -> Void) { progress[owner] = listener }
    func unlistenEnd(_ owner: ObjectIdentifier) { windows[owner] = nil }
    func unlistenProgress(_ owner: ObjectIdentifier) { progress[owner] = nil }

    /// A page off the screen is suspended and may be gone before it reads anything, so an end waits for the screen, or
    /// goes to the background page.
    private func tell() {
        guard UIApplication.shared.applicationState != .background else { return tellAway() }
        for record in ordered() where !record.lost && !handed.contains(record.id) {
            guard let end = record.end else { continue }
            var taken = false
            for (owner, window) in windows {
                if window(end) { taken = true } else { windows[owner] = nil }
            }
            guard taken else { return tellLater() }
            forget(record)
        }
    }

    /// Nobody listens, though a page that has just started may in a moment.
    private func tellLater() {
        late?.invalidate()
        late = Timer.scheduledTimer(withTimeInterval: Self.start, repeats: false) { _ in MainActor.assumeIsolated { TransferCenter.shared.tellAway() } }
    }

    /// To the app's background page, if that has a handler. What it cannot take waits for a page that listens.
    private func tellAway() {
        guard let page = AkanNativeBackground.pageFor("transfer") else { return }
        for record in ordered() where !record.lost && !handed.contains(record.id) {
            guard let end = record.end else { continue }
            handed.insert(record.id)
            page.run(AkanNativeBackgroundWork(kind: "transfer", data: end.akanNativeJSON)) { outcome in
                self.handed.remove(record.id)
                if outcome != .failed { self.forget(record) }
            }
        }
    }

    // MARK: calls

    func add(_ record: TransferRecord) {
        records[record.id] = record
        record.save()
        for piece in record.left { go(record, piece) }
    }

    func list() -> [TransfersTransfer] { ordered().filter { $0.end == nil || $0.lost }.map(\.listed) }

    /// Whether it was one that is kept only to be told.
    func forgetLost(_ id: String) -> Bool {
        guard let record = records[id], record.lost else { return false }
        forget(record)
        return true
    }

    func underWay(_ id: String) -> TransferRecord? { records[id].flatMap { $0.end == nil ? $0 : nil } }

    func pause(_ record: TransferRecord) {
        record.paused = true
        record.save()
        withTasks { tasks in for piece in record.left { tasks[piece.name]?.suspend() } }
    }

    func resume(_ record: TransferRecord) {
        record.paused = false
        record.save()
        withTasks { tasks in
            for piece in record.left { if let task = tasks[piece.name] { task.resume() } else { self.go(record, piece) } }
        }
    }

    func left(_ answer: @escaping @MainActor ([String: Int]) -> Void) { answer(["transfer": records.count]) }

    /// Counts the times everything was forgotten: an upload whose form is still being written belongs to who asked for it.
    private(set) var forgotten = 0

    /// No page is told of it: whom an end was for has left.
    func forget() {
        read()
        forgotten += 1
        for record in ordered() {
            if record.end == nil {
                stop(record)
                close(record, record.ended(.cancelled))
            }
            forget(record)
        }
    }

    func cancel(_ record: TransferRecord) {
        finish(record, record.ended(.cancelled))
        stop(record)
    }

    private func stop(_ record: TransferRecord) {
        withTasks { tasks in for piece in record.left { tasks[piece.name]?.cancel() } }
    }

    // MARK: work

    private func ordered() -> [TransferRecord] { records.values.sorted { $0.created < $1.created } }

    /// The record a task works for, while it has not ended, and the piece it carries.
    private func work(of task: URLSessionTask) -> (TransferRecord, TransferRecord.Piece)? {
        let name = task.taskDescription ?? ""
        guard let record = underWay(String(name.prefix { $0 != "#" })), let piece = record.left.first(where: { $0.name == name }) else { return nil }
        return (record, piece)
    }

    private func withTasks(_ work: @escaping @MainActor ([String: URLSessionTask]) -> Void) {
        session.getAllTasks { tasks in
            DispatchQueue.main.async {
                MainActor.assumeIsolated {
                    var byName: [String: URLSessionTask] = [:]
                    for task in tasks where task.state != .completed { if let name = task.taskDescription { byName[name] = task } }
                    work(byName)
                }
            }
        }
    }

    private func go(_ record: TransferRecord, _ piece: TransferRecord.Piece, after delay: TimeInterval = 0, from resumeData: Data? = nil) {
        guard let request = record.plan.request(boundary: record.boundary) else { return finish(record, record.ended(.failed, error: "\(record.plan.url) is no URL")) }
        let task: URLSessionTask
        if record.plan.kind == .download {
            task = resumeData.map { session.downloadTask(withResumeData: $0) } ?? session.downloadTask(with: request)
        } else {
            guard FileManager.default.fileExists(atPath: piece.body.path) else {
                return finish(record, record.ended(.failed, error: "\(record.plan.file.path) is gone"))
            }
            task = session.uploadTask(with: request, fromFile: piece.body)
        }
        task.taskDescription = piece.name
        if delay > 0 { task.earliestBeginDate = Date(timeIntervalSinceNow: delay) }
        if !record.paused { task.resume() }
    }

    private func finish(_ record: TransferRecord, _ end: TransfersTransferEnd) {
        guard record.end == nil else { return }
        close(record, end)
        if record.plan.forget, !record.lost { return forget(record) }
        record.save()
        tell()
    }

    private func close(_ record: TransferRecord, _ end: TransfersTransferEnd) {
        record.end = end
        record.dropBodies()
        misplaced[record.id] = nil
        for piece in record.pieces { drop(piece) }
        if record.plan.forget, !record.plan.isFolder { try? FileManager.default.removeItem(at: record.plan.location) }
    }

    private func drop(_ piece: TransferRecord.Piece) {
        answers[piece.name] = nil
        moving[piece.name] = nil
    }

    private func forget(_ record: TransferRecord) {
        records[record.id] = nil
        record.forget()
    }

    fileprivate func moved(_ task: URLSessionTask, _ bytes: Int64, _ total: Int64) {
        guard let (record, piece) = work(of: task) else { return }
        if piece.cut == nil {
            record.bytes = Double(bytes)
            record.total = total > 0 ? Double(total) : nil
        } else {
            moving[piece.name] = bytes
            count(record)
        }
        tellProgress(record)
    }

    /// The form around a part is not counted.
    private func count(_ record: TransferRecord) {
        record.total = Double(record.pieces.reduce(0) { $0 + ($1.cut?.count ?? 0) })
        record.bytes = Double(record.pieces.reduce(0) { sum, piece in
            let size = piece.cut?.count ?? 0
            return sum + (record.sent.contains(piece.index) ? size : min(size, Int(moving[piece.name] ?? 0)))
        })
    }

    private func tellProgress(_ record: TransferRecord) {
        for listener in progress.values { listener(TransfersTransferProgress(id: record.id, bytes: record.bytes, total: record.total)) }
    }

    fileprivate func answered(_ task: URLSessionTask, _ data: Data) {
        guard let name = task.taskDescription, answers[name, default: Data()].count < Self.maxAnswer else { return }
        answers[name, default: Data()].append(data)
    }

    /// The system deletes its copy once this returns.
    fileprivate func arrived(_ task: URLSessionTask, _ copy: URL) {
        guard let record = underWay(task.taskDescription ?? ""), Self.succeeded(task), stayedInside(task, record) else { return }
        guard !record.plan.isFolder else { return misplaced[record.id] = "\(record.plan.file.path) is a folder" }
        let files = FileManager.default
        let place = record.plan.location
        do {
            try files.createDirectory(at: place.deletingLastPathComponent(), withIntermediateDirectories: true)
            if files.fileExists(atPath: place.path) { try files.removeItem(at: place) }
            try files.moveItem(at: copy, to: place)
        } catch {
            misplaced[record.id] = error.localizedDescription
        }
    }

    fileprivate func completed(_ task: URLSessionTask, _ error: NSError?) {
        guard let (record, piece) = work(of: task) else { return }
        guard let error else { return answered(task, record, piece) }
        let reason = error.userInfo[NSURLErrorBackgroundTaskCancelledReasonKey] as? Int
        if error.code == NSURLErrorCancelled, reason == nil { return }
        record.tries += 1
        let again = reason != nil || Self.network.contains(error.code) || record.tries < 3
        guard again, Date().timeIntervalSince(record.created) < Self.patience else {
            return finish(record, record.ended(.failed, error: error.localizedDescription))
        }
        record.save()
        let wait = reason == NSURLErrorCancelledReasonUserForceQuitApplication ? 0 : min(pow(2, Double(record.tries)) * 5, 600)
        go(record, piece, after: wait, from: error.userInfo[NSURLSessionDownloadTaskResumeData] as? Data)
    }

    private func answered(_ task: URLSessionTask, _ record: TransferRecord, _ piece: TransferRecord.Piece) {
        guard piece.cut != nil, stayedInside(task, record) else { return finish(record, outcome(task, record, piece)) }
        let status = (task.response as? HTTPURLResponse)?.statusCode ?? 0
        if [408, 425, 429].contains(status) || status >= 500, Date().timeIntervalSince(record.created) < Self.patience {
            drop(piece)
            record.tries += 1
            record.save()
            return go(record, piece, after: min(pow(2, Double(min(record.tries, 7))) * 5, 600))
        }
        guard Self.succeeded(task), record.left.count > 1 else {
            let end = outcome(task, record, piece)
            finish(record, end)
            if end.result != .done { stop(record) }
            return
        }
        record.sent.insert(piece.index)
        record.tries = 0
        record.dropBody(piece)
        count(record)
        record.save()
        drop(piece)
    }

    private func outcome(_ task: URLSessionTask, _ record: TransferRecord, _ piece: TransferRecord.Piece) -> TransfersTransferEnd {
        let status = (task.response as? HTTPURLResponse)?.statusCode
        if let wrong = misplaced[record.id] { return record.ended(.failed, status: status, error: wrong) }
        guard stayedInside(task, record) else {
            return record.ended(.failed, error: "redirect to \(task.currentRequest?.url?.absoluteString ?? "?") is outside the app's capabilities")
        }
        let body = record.plan.kind == .upload ? String(decoding: (answers[piece.name] ?? Data()).prefix(Self.maxAnswer), as: UTF8.self) : nil
        return record.ended(Self.succeeded(task) ? .done : .failed, status: status, body: body)
    }

    private static func succeeded(_ task: URLSessionTask) -> Bool {
        (200..<300).contains((task.response as? HTTPURLResponse)?.statusCode ?? 0)
    }

    private func stayedInside(_ task: URLSessionTask, _ record: TransferRecord) -> Bool {
        guard let url = task.currentRequest?.url.flatMap({ HttpUrl.canonical($0.absoluteString) }) else { return false }
        return record.scope?.permits(["url": url], urlFields: ["url"]) ?? true
    }

    fileprivate func heardAll() {
        AkanNativeAppServices.shared.sessionHandlers.removeValue(forKey: Self.identifier)?()
    }
}

/// The session's delegate queue is the main queue.
extension TransferCenter: URLSessionDownloadDelegate, URLSessionDataDelegate {
    nonisolated func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didWriteData bytesWritten: Int64, totalBytesWritten: Int64, totalBytesExpectedToWrite: Int64) {
        MainActor.assumeIsolated { moved(downloadTask, totalBytesWritten, totalBytesExpectedToWrite) }
    }

    nonisolated func urlSession(_ session: URLSession, task: URLSessionTask, didSendBodyData bytesSent: Int64, totalBytesSent: Int64, totalBytesExpectedToSend: Int64) {
        MainActor.assumeIsolated { moved(task, totalBytesSent, totalBytesExpectedToSend) }
    }

    nonisolated func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didFinishDownloadingTo location: URL) {
        MainActor.assumeIsolated { arrived(downloadTask, location) }
    }

    nonisolated func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        MainActor.assumeIsolated { answered(dataTask, data) }
    }

    nonisolated func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: (any Error)?) {
        let failure = error.map { $0 as NSError }
        MainActor.assumeIsolated { completed(task, failure) }
    }

    nonisolated func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) {
        MainActor.assumeIsolated { heardAll() }
    }
}
