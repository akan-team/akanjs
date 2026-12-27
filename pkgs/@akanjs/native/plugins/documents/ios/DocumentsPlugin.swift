import Foundation
import UniformTypeIdentifiers

/// The person's own files, by the bookmarks only this side knows.
final class DocumentsPlugin: DocumentsPluginSpec, AccountKeeper {
    static let id = "documents"
    private let context: AkanNativePluginContext
    private let documents = KeptDocuments(folder: .applicationSupportDirectory.appendingPathComponent("akan-native-documents", isDirectory: true)) {
        UTType(filenameExtension: $0.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
    }

    init(context: AkanNativePluginContext) {
        self.context = context
        AccountOwner.keeps(self)
        AccountOwner.hears(Self.id) { [documents] account in documents.setAccount(account) }
        AkanNativeKeptFiles.keeper = documents
    }

    func left(_ answer: @escaping @MainActor ([String: Int]) -> Void) { answer([:]) }

    func forget() { documents.forget() }

    func open(_ args: DocumentsOpenArgs, _ reply: AkanNativeReply<DocumentsOpenedDocument>) {
        guard let kept = documents.find(args.id) else { return reply.resolve(DocumentsOpenedDocument(reason: .gone)) }
        let copy = context.temporaryFile((kept.path as NSString).pathExtension)
        Task {
            switch await reach({ [documents] in try documents.open(kept, into: copy) }) {
            case .success(let file):
                let ref = context.fileRef(copy, mime: kept.mime)
                reply.resolve(DocumentsOpenedDocument(file: DocumentsDocumentFile(file: ref, name: file.name, document: DocumentsReadDocument(file))))
            case .failure(let problem): reply.resolve(DocumentsOpenedDocument(reason: DocumentsDocumentProblem(problem)))
            }
        }
    }

    func save(_ args: DocumentsSaveArgs, _ reply: AkanNativeReply<DocumentsSavedDocument>) {
        guard let content = AkanNativeBase64.decode(args.data) else { return reply.reject(.invalidArgs, "data is not valid base64") }
        guard let kept = documents.find(args.id) else { return reply.resolve(DocumentsSavedDocument(reason: .gone)) }
        let version = args.version
        Task {
            switch await reach({ [documents] in try documents.save(kept, content, over: version) }) {
            case .success(let file): reply.resolve(DocumentsSavedDocument(document: DocumentsReadDocument(file)))
            case .failure(let problem): reply.resolve(DocumentsSavedDocument(reason: DocumentsDocumentProblem(problem)))
            }
        }
    }

    func recent(_ reply: AkanNativeReply<DocumentsRecentResult>) {
        Task {
            let kept = await offMain { [documents] in documents.recent() }
            reply.resolve(DocumentsRecentResult(documents: kept.map {
                DocumentsKeptDocument(id: $0.id, name: $0.name, writable: $0.writable, lasting: $0.lasting)
            }))
        }
    }

    private func reach(_ work: @escaping @Sendable () throws -> AkanNativeKeptFile) async -> Result<AkanNativeKeptFile, NoDocument> {
        await offMain {
            do { return .success(try work()) } catch {
                NSLog("[akan-native] documents: a file was not read or written: \(error)")
                return .failure(NoDocument.of(error))
            }
        }
    }

    //? A file coordinator holds its thread for as long as iCloud takes, and the threads of Task are few.
    private func offMain<T: Sendable>(_ work: @escaping @Sendable () -> T) async -> T {
        await withCheckedContinuation { done in DispatchQueue.global(qos: .userInitiated).async { done.resume(returning: work()) } }
    }
}

private extension DocumentsReadDocument {
    init(_ file: AkanNativeKeptFile) {
        self.init(id: file.id, name: file.name, writable: file.writable, lasting: file.lasting, version: file.version)
    }
}

private extension DocumentsDocumentProblem {
    init(_ problem: NoDocument) {
        self = switch problem {
        case .changed: .changed
        case .gone: .gone
        case .refused: .refused
        case .size: .size
        }
    }
}
