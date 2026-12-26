import CoreNFC
import Foundation

/// One sheet of the system. The page gets its answer once the session has ended: a new one fails as long as it is there.
final class TagSession: NSObject, TagDriver, @preconcurrency NFCNDEFReaderSessionDelegate {
    private let task: TagTask
    private let writing: NFCNDEFMessage?
    private let answer: (TagFailure?, [NFCNDEFPayload]) -> Void
    private var session: NFCNDEFReaderSession?
    private var tag: (any NFCNDEFTag)?
    private var capacity = 0
    private var records: [NFCNDEFPayload] = []
    private var outcome: TagFailure?
    private(set) var isClosing = false

    init(writing: NFCNDEFMessage?, answer: @escaping (TagFailure?, [NFCNDEFPayload]) -> Void) {
        self.writing = writing
        self.answer = answer
        task = TagTask(needed: writing?.length)
        super.init()
        task.driver = self
    }

    func start(_ message: String?) {
        let session = NFCNDEFReaderSession(delegate: self, queue: .main, invalidateAfterFirstRead: false)
        if let message { session.alertMessage = message }
        self.session = session
        session.begin()
    }

    func close() { task.ended(.closed) }

    // MARK: what the task asks for

    func again() {
        tag = nil
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in // as in Apple's sample
            MainActor.assumeIsolated { self?.session?.restartPolling() }
        }
    }

    func open() {
        guard let session, let tag else { return }
        session.connect(to: tag) { [weak self] error in
            MainActor.assumeIsolated {
                if let error { return self?.failed(error) ?? () }
                self?.query()
            }
        }
    }

    private func query() {
        tag?.queryNDEFStatus { [weak self] status, capacity, error in
            MainActor.assumeIsolated {
                if let error { return self?.failed(error) ?? () }
                let form: TagForm = switch status {
                case .readWrite: .writable
                case .readOnly: .readOnly
                default: .none
                }
                self?.capacity = capacity
                self?.task.opened(form, capacity)
            }
        }
    }

    func read() {
        tag?.readNDEF { [weak self] message, error in
            let records = message?.records ?? []
            let isEmpty = (error as? NFCReaderError)?.code == .ndefReaderSessionErrorZeroLengthMessage
            MainActor.assumeIsolated {
                if let error, !isEmpty { return self?.failed(error) ?? () }
                self?.records = records
                self?.task.moved()
            }
        }
    }

    func write() {
        guard let writing else { return }
        tag?.writeNDEF(writing) { [weak self] error in
            MainActor.assumeIsolated {
                if let error { self?.failed(error) } else { self?.task.moved() }
            }
        }
    }

    func done(_ failure: TagFailure?) {
        guard let session else { return answer(failure, records) }
        outcome = failure
        isClosing = true
        // The sheet shows a text beside its error sign: the app's own is in the person's language.
        if failure?.code == .notFound { session.invalidate(errorMessage: session.alertMessage) } else { session.invalidate() }
    }

    // MARK: what the system tells

    private func failed(_ error: any Error) {
        switch (error as? NFCReaderError)?.code {
        case .ndefReaderSessionErrorTagNotWritable: task.ended(.readOnly)
        case .ndefReaderSessionErrorTagSizeTooSmall: task.ended(.tooSmall(capacity, writing?.length ?? 0))
        default: task.lost()
        }
    }

    func readerSession(_ session: NFCNDEFReaderSession, didDetect tags: [any NFCNDEFTag]) {
        tag = tags.first
        task.found(tags.count)
    }

    func readerSession(_ session: NFCNDEFReaderSession, didInvalidateWithError error: any Error) {
        self.session = nil
        tag = nil
        if isClosing { answer(outcome, records) } else { task.ended(Self.end(error)) }
    }

    /// Not called: a delegate with didDetect(tags:) gets the tags instead.
    func readerSession(_ session: NFCNDEFReaderSession, didDetectNDEFs messages: [NFCNDEFMessage]) {}

    private static func end(_ error: any Error) -> TagFailure {
        switch (error as? NFCReaderError)?.code {
        case .readerSessionInvalidationErrorUserCanceled, .readerSessionInvalidationErrorSessionTerminatedUnexpectedly: .closed
        case .readerSessionInvalidationErrorSessionTimeout: .late
        case .readerErrorRadioDisabled: .off
        default: TagFailure(code: .failed, message: error.localizedDescription)
        }
    }
}
