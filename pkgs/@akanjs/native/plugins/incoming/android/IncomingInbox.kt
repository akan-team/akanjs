package com.akanjs.plugins.incoming

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Log
import android.webkit.MimeTypeMap
import com.akanjs.plugins.account.AccountOwner
import com.akanjs.runtime.AkanNativeFileProvider
import com.akanjs.runtime.AkanNativeKeptFiles
import java.io.File
import java.io.InputStream
import java.util.UUID
import java.util.concurrent.CopyOnWriteArraySet
import java.util.concurrent.Executors
import org.json.JSONArray
import org.json.JSONObject

/** [document]: its id and version in the documents plugin. */
internal class StoredFile(val file: File, val name: String, val mime: String, val document: Pair<String, String>?)

internal class StoredItem(
    val id: String,
    val kind: String,
    val at: Long,
    val title: String?,
    val text: String?,
    val url: String?,
    val target: String?,
    val files: List<StoredFile>,
    val skipped: List<Skipped>,
)

/**
 * noBackupFilesDir/akan-native-inbox: a folder for each item with item.json, its files, `new` until the page heard of
 * it and `account` once it is somebody's, and beside them `account`, who is signed in. An item is written into a tmp-
 * folder and renamed, so a half-copied one is never read. One for the process: an activity made again must not take
 * the copy of the one before for a leftover.
 */
internal class IncomingInbox private constructor(private val context: Context) {
    private class Arrival(val account: String?, var announced: Boolean = false)

    private val root = File(context.noBackupFilesDir, "akan-native-inbox")
    /** A thread for each item: another app may answer for its file after minutes, or never. */
    private val copies = Executors.newCachedThreadPool { r -> thread(r, "akan-native-inbox-copy") }
    private val disk = Executors.newSingleThreadExecutor { r -> thread(r, "akan-native-inbox") }
    private val arriving = LinkedHashMap<String, Arrival>()
    private val listeners = CopyOnWriteArraySet<() -> Unit>()

    init {
        disk.execute { clean() }
        AccountOwner.hears("incoming") { account ->
            onDisk {
                try {
                    setAccount(account)
                } catch (e: Exception) {
                    Log.e(TAG, "incoming: the inbox does not know who is signed in", e)
                    changed()
                }
            }
        }
    }

    fun listen(listener: () -> Unit) = listeners.add(listener)

    fun unlisten(listener: () -> Unit) = listeners.remove(listener)

    fun onDisk(work: () -> Unit) = disk.execute(work)

    fun receive(share: IncomingShare) {
        val id = UUID.randomUUID().toString()
        val account = signedIn()
        synchronized(this) { arriving[id] = Arrival(account) }
        changed()
        copies.execute {
            val tmp = File(root, "$TMP$id")
            try {
                store(id, tmp, share, account)
            } catch (e: Exception) {
                Log.e(TAG, "incoming: a share could not be stored", e)
                tmp.deleteRecursively()
            } finally {
                synchronized(this) { arriving.remove(id) }
                changed()
            }
        }
    }

    @Synchronized
    fun list(): List<StoredItem> {
        val account = signedIn()
        return items().filter { ownerOf(it) == account }.mapNotNull { read(it, account) }.sortedBy { it.at }
    }

    val receiving: Int
        @Synchronized get() = arriving.size

    fun done(id: String) {
        val removed = synchronized(this) { File(root, id).takeIf { it.isDirectory }?.deleteRecursively() }
        if (removed != null) changed()
    }

    private fun setAccount(account: String?) {
        val moved = synchronized(this) {
            val before = signedIn()
            root.mkdirs()
            if (account != before) {
                File(root, ACCOUNT).delete() // first: on a full disk it is nobody's, not still that of the one before
                if (account != null) write(File(root, ACCOUNT), account)
            }
            val unclaimed = if (account == null) emptyList() else items().filter { ownerOf(it) == null }
            if (account != null) for (folder in unclaimed) {
                write(File(folder, ACCOUNT), account)
                File(folder, NEW).createNewFile() // its page may have led to the sign-in, so it opens again
            }
            account != before || unclaimed.isNotEmpty()
        }
        if (moved) changed()
    }

    /** One still being copied counts as arrived: its page opens at once and says so. */
    @Synchronized
    fun takeArrived(): Int {
        val account = signedIn()
        val coming = arriving.values.filter { !it.announced && (it.account == null || it.account == account) }
        coming.forEach { it.announced = true }
        return coming.size + items().count { ownerOf(it) == account && File(it, NEW).delete() }
    }

    private fun changed() = listeners.forEach { it() }

    private fun signedIn(): String? = markIn(root)

    private fun ownerOf(folder: File): String? = markIn(folder)

    private fun markIn(folder: File): String? = File(folder, ACCOUNT).takeIf { it.isFile }?.readText()?.ifEmpty { null }

    private fun items(): List<File> = root.listFiles()?.filter { it.isDirectory && !it.name.startsWith(TMP) } ?: emptyList()

    /** [account]: who reads it. A target is for whom it was set alone: an item nobody was signed in for may go to another. */
    private fun read(folder: File, account: String? = null): StoredItem? = try {
        val item = JSONObject(File(folder, ITEM).readText())
        val text = { key: String -> item.optString(key).ifEmpty { null } }
        StoredItem(
            id = folder.name,
            kind = item.getString("kind"),
            at = item.getLong("at"),
            title = text("title"),
            text = text("text"),
            url = text("url"),
            target = text("target").takeIf { text("targetOf") == account },
            files = item.getJSONArray("files").objects().map { StoredFile(File(folder, it.getString("file")), it.getString("name"), it.getString("mime"), documentOf(it)) },
            skipped = item.getJSONArray("skipped").objects().map { Skipped(it.getString("name"), it.getString("reason")) },
        )
    } catch (e: Exception) {
        Log.w(TAG, "incoming: ${folder.name} is unreadable", e)
        null
    }

    private fun documentOf(file: JSONObject) = file.optJSONObject("document")?.let { it.getString("id") to it.getString("version") }

    private fun JSONArray.objects() = (0 until length()).map { getJSONObject(it) }

    private fun store(id: String, tmp: File, share: IncomingShare, account: String?) {
        tmp.mkdirs()
        val files = JSONArray()
        val skipped = ArrayList(share.skipped)
        for (uri in share.uris) {
            val name = nameOf(uri)
            val reason = if (files.length() >= share.maxFiles) "count" else copy(uri, name, share, tmp, files, account)
            if (reason != null) skipped.add(Skipped(name, reason))
        }
        val item = JSONObject().put("v", 1).put("kind", share.kind).put("at", System.currentTimeMillis())
            .put("title", share.title).put("text", share.text).put("url", share.url).put("files", files)
            .put("target", share.target?.id).put("targetOf", share.target?.account)
            .put("skipped", JSONArray(skipped.map { JSONObject().put("name", it.name).put("reason", it.reason) }))
        File(tmp, ITEM).writeText(item.toString())
        synchronized(this) {
            val arrival = arriving[id]
            if (arrival?.announced != true) File(tmp, NEW).createNewFile()
            (arrival?.account ?: signedIn())?.let { write(File(tmp, ACCOUNT), it) }
            if (!tmp.renameTo(File(root, id))) throw java.io.IOException("cannot move $id into the inbox")
        }
    }

    /** Copies one file into [folder] and adds it to [files], or tells why not. */
    private fun copy(uri: Uri, name: String, share: IncomingShare, folder: File, files: JSONArray, account: String?): String? {
        if (!isForeign(uri)) return "unreadable"
        try {
            val resolver = context.contentResolver
            val reported = resolver.getType(uri) ?: share.type?.takeIf { '*' !in it } ?: mimeOf(name) ?: "application/octet-stream"
            val known = if (reported == "text/comma-separated-values") "text/csv" else reported // Android's old name for CSV
            val mime = share.typeOf(name, known) ?: return "type"
            val ext = name.substringAfterLast('.', "").filter { it.isLetterOrDigit() && it.code < 128 }.take(8)
                .ifEmpty { MimeTypeMap.getSingleton().getExtensionFromMimeType(mime) ?: "" }
            val target = File(folder, "${files.length()}" + if (ext.isEmpty()) "" else ".$ext")
            val input = resolver.openInputStream(uri) ?: return "unreadable"
            if (!input.use { copy(it, target) }) {
                target.delete()
                return "size"
            }
            val kept = share.grants?.let { AkanNativeKeptFiles.keeper?.keep(uri, it, target, mime, account) }
            val document = kept?.let { JSONObject().put("id", it.id).put("version", it.version) }
            files.put(JSONObject().put("file", target.name).put("name", name).put("mime", mime).put("document", document))
            return null
        } catch (e: Exception) { // SecurityException, FileNotFoundException and whatever the provider throws
            Log.w(TAG, "incoming: a shared file is unreadable", e)
            return "unreadable"
        }
    }

    private fun copy(input: InputStream, target: File): Boolean {
        val buffer = ByteArray(1 shl 16)
        var left = 0L
        target.outputStream().use { output ->
            while (true) {
                val read = input.read(buffer)
                if (read < 0) return true
                if (left < read) left = minOf(room(), COUNTED_EVERY) // other items are copied meanwhile
                if (left < read) return false
                output.write(buffer, 0, read)
                left -= read
            }
        }
    }

    private fun room(): Long = minOf(MAX_BYTES - root.walk().filter { it.isFile }.sumOf { it.length() }, context.noBackupFilesDir.usableSpace - KEPT_FREE)

    /** Only another app's content:// address. This app can read its own private files, and a sender could name one. */
    private fun isForeign(uri: Uri): Boolean {
        // "0@authority" names a user of the device before the authority.
        val authority = uri.authority?.substringAfterLast('@') ?: return false
        if (uri.scheme != "content" || authority == AkanNativeFileProvider.authority(context)) return false
        return context.packageManager.resolveContentProvider(authority, 0)?.packageName != context.packageName
    }

    /** DISPLAY_NAME as a plain name: the last segment, no control characters. Shown only, never part of a path. */
    private fun nameOf(uri: Uri): String {
        val raw = try {
            if (!isForeign(uri)) null else context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
                if (c.moveToFirst() && !c.isNull(0)) c.getString(0) else null
            }
        } catch (e: Exception) {
            null
        }
        val name = (raw ?: uri.lastPathSegment ?: "file").substringAfterLast('/').filter { it >= ' ' && it != '\u007f' }.trim()
        return if (name.isEmpty() || name == "." || name == "..") "file" else name.take(255)
    }

    private fun mimeOf(name: String): String? =
        MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substringAfterLast('.', "").lowercase())

    /** What a killed process left half copied, and what nobody asked for in seven days. */
    @Synchronized
    private fun clean() {
        root.listFiles()?.filter { it.name.startsWith(TMP) && it.name.removePrefix(TMP) !in arriving }?.forEach { it.deleteRecursively() }
        val oldest = System.currentTimeMillis() - KEPT_MS
        for (folder in items()) if ((read(folder)?.at ?: folder.lastModified()) < oldest) folder.deleteRecursively()
    }

    private fun write(file: File, text: String) {
        val next = File(file.path + ".next")
        next.writeText(text)
        if (!next.renameTo(file)) throw java.io.IOException("cannot write ${file.name}")
    }

    companion object {
        private const val TAG = "AkanNative"
        private const val TMP = "tmp-"
        private const val ITEM = "item.json"
        private const val NEW = "new"
        private const val ACCOUNT = "account"
        private const val KEPT_MS = 7L * 24 * 60 * 60 * 1000
        private const val MAX_BYTES = 500L * 1024 * 1024
        private const val KEPT_FREE = 100L * 1024 * 1024
        private const val COUNTED_EVERY = 8L * 1024 * 1024

        private var instance: IncomingInbox? = null

        @Synchronized
        fun of(context: Context): IncomingInbox = instance ?: IncomingInbox(context.applicationContext).also { instance = it }

        private fun thread(work: Runnable, name: String) = Thread(work, name).apply { isDaemon = true }
    }
}
