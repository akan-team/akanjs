import CoreNFC
import Foundation

/// One sheet of the system. The page gets its answer once the session has ended: a new one fails as long as it is there.
final class TagSession: NSObject, TagDriver, @preconcurrency NFCNDEFReaderSessionDelegate {
    private static let patience = 8

    private let task: TagTask
    private let message: String?
    private let writing: NFCNDEFMessage?
    private let answer: (TagFailure?, [NfcRawRecord]) -> Void
    private var session: NFCNDEFReaderSession?
    private var tag: (any NFCNDEFTag)?
    private var capacity = 0
    private var records: [NfcRawRecord] = []
    private var outcome: TagFailure?
    private var isWriting = false
    private var waits = 0
    private(set) var isClosing = false

    init(message: String?, writing: NFCNDEFMessage?, answer: @escaping (TagFailure?, [NfcRawRecord]) -> Void) {
        self.message = message
        self.writing = writing
        self.answer = answer
        task = TagTask(needed: writing?.length)
        super.init()
        task.driver = self
    }

    func start() {
        let session = NFCNDEFReaderSession(delegate: self, queue: .main, invalidateAfterFirstRead: false)
        if let message { session.alertMessage = message }
        self.session = session
        session.begin()
    }

    func close() { task.ended(.closed) }

    // MARK: what the task asks for

    func again() {
        tag = nil
        after(0.5) { $0.session?.restartPolling() } // as in Apple's sample
    }

    func open() {
        guard let session, let tag else { return task.lost() }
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
            let records = message?.records.map(NfcPlugin.raw) ?? []
            let isEmpty = (error as? NFCReaderError)?.code == .ndefReaderSessionErrorZeroLengthMessage
            MainActor.assumeIsolated {
                if let error, !isEmpty { return self?.failed(error) ?? () }
                self?.records = records
                self?.task.moved()
            }
        }
    }

    func write() {
        guard let writing, let tag else { return task.lost() }
        isWriting = true
        tag.writeNDEF(writing) { [weak self] error in
            MainActor.assumeIsolated {
                guard let self else { return }
                self.isWriting = false
                if self.isClosing { return self.finish() }
                if let error { self.failed(error) } else { self.task.moved() }
            }
        }
    }

    func done(_ failure: TagFailure?) {
        outcome = failure
        isClosing = true
        if session == nil { return answer(failure, records) }
        if !isWriting { finish() } // a write under way ends first: cut off, it leaves a tag nobody can read
    }

    private func finish() {
        guard let session else { return }
        // The sheet shows a text beside its error sign: the app's own is in the person's language.
        if outcome?.code == .notFound { session.invalidate(errorMessage: session.alertMessage) } else { session.invalidate() }
    }

    // MARK: what the system tells

    private func failed(_ error: any Error) {
        switch (error as? NFCReaderError)?.code {
        case .ndefReaderSessionErrorTagNotWritable: task.ended(.readOnly)
        case .ndefReaderSessionErrorTagSizeTooSmall: task.ended(.tooSmall(capacity, writing?.length ?? 0))
        default: after(0.3) { $0.tag?.isAvailable == true ? $0.task.refused() : $0.task.lost() }
        }
    }

    func readerSession(_ session: NFCNDEFReaderSession, didDetect tags: [any NFCNDEFTag]) {
        tag = tags.first
        task.found(tags.count)
    }

    func readerSession(_ session: NFCNDEFReaderSession, didInvalidateWithError error: any Error) {
        self.session = nil
        tag = nil
        if isClosing { return answer(outcome, records) }
        // The sheet of the session before is still on its way out.
        if (error as? NFCReaderError)?.code == .readerSessionInvalidationErrorSystemIsBusy, waits < Self.patience {
            waits += 1
            return after(0.5) { $0.start() }
        }
        task.ended(Self.end(error))
    }

    /// Not called: a delegate with didDetect(tags:) gets the tags instead.
    func readerSession(_ session: NFCNDEFReaderSession, didDetectNDEFs messages: [NFCNDEFMessage]) {}

    private func after(_ seconds: Double, _ step: @escaping @MainActor (TagSession) -> Void) {
        DispatchQueue.main.asyncAfter(deadline: .now() + seconds) { [weak self] in
            MainActor.assumeIsolated {
                if let self, !self.isClosing { step(self) }
            }
        }
    }

    private static func end(_ error: any Error) -> TagFailure {
        switch (error as? NFCReaderError)?.code {
        case .readerSessionInvalidationErrorUserCanceled, .readerSessionInvalidationErrorSessionTerminatedUnexpectedly: .closed
        case .readerSessionInvalidationErrorSessionTimeout: .late
        case .readerErrorRadioDisabled: .off
        case .readerErrorSecurityViolation:
            TagFailure(code: .failed, message: "the app is signed without NFC Tag Reading: turn it on for its App ID")
        default: TagFailure(code: .failed, message: error.localizedDescription)
        }
    }
}
