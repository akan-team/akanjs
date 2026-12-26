import CoreNFC
import Foundation

/// NFCNDEFReaderSession: the system draws the sheet, and ends it after 60 seconds or when the app leaves the screen.
final class NfcPlugin: NSObject, NfcPluginSpec {
    static let id = "nfc"

    private static let usage = "NFCReaderUsageDescription"
    private var current: TagSession?
    private var waiting: [() -> Void] = []

    init(context: AkanNativePluginContext) {}

    func getState(_ reply: AkanNativeReply<NfcGetStateResult>) {
        reply.resolve(NfcGetStateResult(state: NFCNDEFReaderSession.readingAvailable ? .on : .unsupported))
    }

    func readTag(_ args: NfcReadTagArgs, _ reply: AkanNativeReply<NfcReadTagResult>) {
        start(args.message, nil, reply) { records in reply.resolve(NfcReadTagResult(records: records)) }
    }

    func writeTag(_ args: NfcWriteTagArgs, _ reply: AkanNativeReply<Void>) {
        let records = args.records.compactMap(Self.payload)
        guard records.count == args.records.count else { return reply.reject(.invalidArgs, "no NDEF records") }
        start(args.message, NFCNDEFMessage(records: records), reply) { _ in reply.resolve() }
    }

    private func start<T>(_ message: String?, _ writing: NFCNDEFMessage?, _ reply: AkanNativeReply<T>, _ resolve: @escaping ([NfcRawRecord]) -> Void) {
        guard NFCNDEFReaderSession.readingAvailable else { return reply.reject(.unsupported, "this device has no NFC") }
        guard Bundle.main.object(forInfoDictionaryKey: Self.usage) != nil else { // the system ends the app without it
            return reply.reject(.internalError, "Info.plist has no \(Self.usage)")
        }
        if let current {
            guard current.isClosing else { return reply.reject(.cancelled, "another tag is being read or written") }
            waiting.append { [weak self] in if !reply.isCancelled { self?.start(message, writing, reply, resolve) } }
            return
        }
        let session = TagSession(message: message, writing: writing) { [weak self] failure, records in
            if let failure {
                reply.reject(AkanNativeErrorCode(rawValue: failure.code.rawValue) ?? .internalError, failure.message, data: failure.reason.map { ["reason": $0] })
            } else {
                resolve(records)
            }
            self?.ended()
        }
        current = session
        reply.onCancel { session.close() }
        session.start()
    }

    private func ended() {
        current = nil
        let calls = waiting
        waiting = []
        for call in calls { call() }
    }

    nonisolated static func raw(_ record: NFCNDEFPayload) -> NfcRawRecord {
        NfcRawRecord(format: Double(record.typeNameFormat.rawValue), type: record.type.base64EncodedString(), payload: record.payload.base64EncodedString())
    }

    private static func payload(_ record: NfcRawRecord) -> NFCNDEFPayload? {
        guard let format = UInt8(exactly: record.format).flatMap(NFCTypeNameFormat.init(rawValue:)), let type = Data(base64Encoded: record.type),
              let payload = Data(base64Encoded: record.payload)
        else { return nil }
        return NFCNDEFPayload(format: format, type: type, identifier: Data(), payload: payload)
    }
}
