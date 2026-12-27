package com.akanjs.plugins.documents

import android.util.Log
import com.akanjs.runtime.AkanNativeBase64
import com.akanjs.runtime.AkanNativeErrorCode
import com.akanjs.runtime.AkanNativePluginContext
import com.akanjs.runtime.AkanNativeReply
import java.io.File
import java.util.UUID

/** The person's own files behind content:// addresses, which only this side knows. */
class DocumentsPlugin(private val context: AkanNativePluginContext) : DocumentsPluginSpec {
    private val documents = KeptDocuments.of(context.app)
    private val copies = File(context.app.cacheDir, "akan-native-documents")

    init {
        documents.onWorker { copies.deleteRecursively() } // the page that read them is gone
    }

    override fun open(args: DocumentsOpenArgs, reply: AkanNativeReply<DocumentsOpenedDocument>) {
        val kept = documents.find(args.id) ?: return reply.resolve(DocumentsOpenedDocument(reason = DocumentsDocumentProblem.GONE))
        answer(kept, reply, { DocumentsOpenedDocument(reason = it) }) {
            copies.mkdirs()
            val copy = File(copies, UUID.randomUUID().toString())
            val document = documents.open(kept, copy)
            val file = context.fileRef(copy, kept.mime)
            DocumentsOpenedDocument(file = DocumentsDocumentFile(file, name = document.name, document = document))
        }
    }

    override fun save(args: DocumentsSaveArgs, reply: AkanNativeReply<DocumentsSavedDocument>) {
        val content = AkanNativeBase64.decode(args.data) ?: return reply.reject(AkanNativeErrorCode.INVALID_ARGS, "data is not valid base64")
        val kept = documents.find(args.id) ?: return reply.resolve(DocumentsSavedDocument(reason = DocumentsDocumentProblem.GONE))
        answer(kept, reply, { DocumentsSavedDocument(reason = it) }) {
            DocumentsSavedDocument(document = documents.save(kept, args.version, content))
        }
    }

    override fun recent(reply: AkanNativeReply<DocumentsRecentResult>) = documents.onWorker {
        reply.resolve(DocumentsRecentResult(documents = documents.recent()))
    }

    private fun <T> answer(kept: Kept, reply: AkanNativeReply<T>, without: (DocumentsDocumentProblem) -> T, work: () -> T) = documents.onFile(kept.uri) {
        try {
            reply.resolve(work())
        } catch (e: NoDocument) {
            reply.resolve(without(e.reason))
        } catch (e: Exception) {
            Log.e("AkanNative", "documents: a call failed", e)
            reply.reject(AkanNativeErrorCode.INTERNAL, "the document failed: $e")
        }
    }
}
