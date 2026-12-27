package com.akanjs.plugins.incoming

import android.content.Intent
import android.util.Log
import com.akanjs.plugins.account.AccountOwner
import com.akanjs.runtime.AkanNativeErrorCode
import com.akanjs.runtime.AkanNativeKeptFiles
import com.akanjs.runtime.AkanNativePluginContext
import com.akanjs.runtime.AkanNativeReply
import com.akanjs.runtime.AkanNativeVoidReply
import java.util.concurrent.ConcurrentHashMap

/**
 * ACTION_SEND, ACTION_SEND_MULTIPLE and, for a file opened with the app, ACTION_VIEW reach the activity: as its first
 * intent, or through onNewIntent while the app runs (singleTask). The address of a file is readable only for a while, so
 * it is copied at once.
 */
class IncomingPlugin(private val context: AkanNativePluginContext) : IncomingPluginSpec {
    private val inbox = IncomingInbox.of(context.activity)
    private val targets = ShareTargets.of(context.app)
    private val rules = ShareRules.of(context.activity)
    private val types = OpenedTypes.of(context.activity)
    private val served = ConcurrentHashMap<String, String>()
    private val events = IncomingEvents(context)
    private val changed: () -> Unit = { events.changed(IncomingChangedEvent()) }

    init {
        inbox.listen(changed)
        AccountOwner.keeps(targets)
        context.activity.intent?.let(::take)
    }

    override fun destroy() {
        inbox.unlisten(changed)
    }

    /** What changed between the page's first read and its listening would go unheard. */
    override fun startListening(event: String) = changed()

    override fun onNewIntent(intent: Intent) = take(intent)

    private fun take(intent: Intent) {
        if (context.isReplay(intent)) return
        val share = try {
            rules?.let { IncomingShare.of(intent, it, targets::picked) } ?: types?.let { IncomingShare.opened(intent, it) }
        } catch (e: RuntimeException) { // an extra of a class this app does not have
            Log.w("AkanNative", "incoming: a share is unreadable", e)
            null
        }
        if (share != null) inbox.receive(share)
    }

    override fun list(reply: AkanNativeReply<IncomingList>) = answer(reply) {
        val receiving = inbox.receiving
        IncomingList(items = inbox.list().map(::itemOf), receiving = receiving.toDouble())
    }

    override fun done(args: IncomingDoneArgs, reply: AkanNativeVoidReply) {
        if (!ID.matches(args.id)) return reply.reject(AkanNativeErrorCode.INVALID_ARGS, "id must be the id of an item")
        answer(reply) { inbox.done(args.id) }
    }

    override fun takeArrived(reply: AkanNativeReply<IncomingTakeArrivedResult>) = answer(reply) { IncomingTakeArrivedResult(count = inbox.takeArrived().toDouble()) }

    override fun setTargets(args: IncomingSetTargetsArgs, reply: AkanNativeVoidReply) {
        val refusal = if (rules == null) "native.incoming.share is not set, so the app is in no share sheet" else refusalOf(args.targets)
        if (refusal != null) return reply.reject(AkanNativeErrorCode.INVALID_ARGS, refusal)
        targets.set(args.targets, { context.file(it)?.first }) { reply.resolve() }
    }

    private fun refusalOf(entries: List<IncomingTarget>): String? {
        if (entries.any { it.id.isEmpty() } || entries.distinctBy { it.id }.size < entries.size) return "each target needs an id of its own"
        return entries.find { it.title.isBlank() }?.let { "target ${it.id} needs a title" }
    }

    private fun <T> answer(reply: AkanNativeReply<T>, work: () -> T) = inbox.onDisk {
        try {
            reply.resolve(work())
        } catch (e: Exception) {
            Log.e("AkanNative", "incoming: the inbox failed", e)
            reply.reject(AkanNativeErrorCode.INTERNAL, "the inbox failed: $e")
        }
    }

    private fun itemOf(item: StoredItem) = IncomingItem(
        id = item.id,
        kind = IncomingKind.from(item.kind) ?: IncomingKind.SHARE,
        at = item.at.toDouble(),
        title = item.title,
        text = item.text,
        url = item.url,
        target = item.target,
        files = item.files.map(::fileOf),
        skipped = item.skipped.map { part ->
            IncomingSkippedPart(part.name, IncomingSkipReason.from(part.reason) ?: IncomingSkipReason.UNREADABLE)
        },
    )

    /** One address for a file however often the list is read, and a new one after the page released it. */
    private fun fileOf(stored: StoredFile): IncomingFile {
        val path = stored.file.path
        val url = served[path]?.takeIf { context.file(it) != null } ?: context.fileRef(stored.file, stored.mime).url.also { served[path] = it }
        val kept = stored.document?.let { (id, version) -> AkanNativeKeptFiles.keeper?.read(id, version) }
        val document = kept?.let { IncomingReadDocument(id = it.id, name = it.name, writable = it.writable, lasting = it.lasting, version = it.version) }
        return IncomingFile(url = url, mime = stored.mime, size = stored.file.length().toDouble(), name = stored.name, document = document)
    }

    private companion object {
        val ID = Regex("^[A-Za-z0-9-]{1,64}$")
    }
}
