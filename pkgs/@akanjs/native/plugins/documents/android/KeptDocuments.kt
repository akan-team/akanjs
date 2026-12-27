package com.akanjs.plugins.documents

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.util.Log
import com.akanjs.plugins.account.AccountKeeper
import com.akanjs.plugins.account.AccountOwner
import com.akanjs.runtime.AkanNativeKeptFile
import com.akanjs.runtime.AkanNativeFileKeeper
import com.akanjs.runtime.AkanNativeKeptFiles
import java.io.File
import java.io.IOException
import java.util.UUID
import java.util.concurrent.Callable
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import org.json.JSONArray
import org.json.JSONObject

/** Why there is no document: DocumentProblem of ../src/common.ts. */
internal class NoDocument(val reason: DocumentsDocumentProblem) : Exception(reason.json)

/** A right to a file of the person. [lasting]: Android keeps it over a restart (takePersistableUriPermission). */
internal class Kept(val id: String, val uri: Uri, val mime: String, val lasting: Boolean, val account: String?)

/**
 * noBackupFilesDir/akan-native-documents/documents.json: the documents of who is signed in, the last one opened first. A
 * right to a file is good on this device alone, so no backup carries it. One for the process, as an activity made again
 * must not lose the rights that end with the app.
 */
internal class KeptDocuments private constructor(private val context: Context) : AkanNativeFileKeeper, AccountKeeper {
    private val folder = File(context.noBackupFilesDir, "akan-native-documents")
    private val list = File(folder, "documents.json")
    private val inPlace = InPlace(File(folder, "writing"))
    /** A thread for each file: a cloud drive may answer after minutes, or never. */
    private val workers = Executors.newCachedThreadPool { work -> Thread(work, "akan-native-documents").apply { isDaemon = true } }
    private val turns = ConcurrentHashMap<Uri, Any>()
    private var account: String? = null
    private var documents = emptyList<Kept>()

    init {
        read()
        AccountOwner.keeps(this)
        AccountOwner.hears("documents", ::setAccount)
        AkanNativeKeptFiles.keeper = this
        for ((address, waiting) in inPlace.left()) {
            val file = DocumentFile(context, Uri.parse(address))
            onFile(file.uri) { inPlace.settle(waiting, file) }
        }
    }

    /** Runs [work] off the main thread, one at a time for each file. */
    fun onFile(uri: Uri, work: () -> Unit) = workers.execute {
        synchronized(turns.getOrPut(uri) { Any() }) {
            try {
                work()
            } catch (e: Exception) {
                Log.e(TAG, "documents: a file could not be worked on", e)
            }
        }
    }

    fun onWorker(work: () -> Unit) = workers.execute(work)

    override val signedIn: String? @Synchronized get() = account

    @Synchronized
    fun find(id: String): Kept? = mine().firstOrNull { it.id == id }

    /** Those that still work, the last one opened first. */
    fun recent(): List<DocumentsKeptDocument> {
        val listed = synchronized(this) { mine().distinctBy { it.uri } }
        return listed.zip(factsOf(listed)).mapNotNull { (kept, facts) ->
            facts?.let { DocumentsKeptDocument(id = kept.id, name = it.name, writable = it.writable, lasting = kept.lasting) }
        }
    }

    /** null for one that is gone, or whose provider does not answer in time: that holds nothing else up. */
    private fun factsOf(kept: List<Kept>): List<Facts?> =
        workers.invokeAll(kept.map { Callable { DocumentFile(context, it.uri).facts() } }, ANSWERS_WITHIN_MS, TimeUnit.MILLISECONDS)
            .map { answer -> if (answer.isCancelled) null else runCatching { answer.get() }.getOrNull() }

    fun open(kept: Kept, copy: File): DocumentsReadDocument = telling {
        DocumentFile(context, kept.uri).open().use { content -> copy.outputStream().use { content.copyTo(it) } }
        replace { all -> all.find { it.id == kept.id }?.let { all.startingWith(it) } ?: all } // null: they signed out meanwhile
        readOf(kept, versionOf(copy.inputStream()))
    }

    /** [version] null: over whatever the file holds now. */
    fun save(kept: Kept, version: String?, content: ByteArray): DocumentsReadDocument = telling {
        val file = DocumentFile(context, kept.uri)
        val facts = file.facts() ?: throw NoDocument(DocumentsDocumentProblem.GONE)
        if (!facts.writable) {
            file.open().close() // the Downloads list still has the name of a file that was moved
            throw NoDocument(DocumentsDocumentProblem.REFUSED)
        }
        val saved = inPlace.write(file, content) { old -> version == null || versionOf(old.inputStream()) == version }
        if (!saved) throw NoDocument(DocumentsDocumentProblem.CHANGED)
        readOf(kept, versionOf(content.inputStream()))
    }

    private fun <T> telling(work: () -> T): T = try {
        work()
    } catch (e: NoDocument) {
        throw e
    } catch (e: Exception) {
        Log.w(TAG, "documents: a file was not read or written", e)
        throw NoDocument(if (isFull(e)) DocumentsDocumentProblem.SIZE else DocumentsDocumentProblem.REFUSED)
    }

    private fun readOf(kept: Kept, version: String): DocumentsReadDocument {
        val facts = DocumentFile(context, kept.uri).facts() ?: throw NoDocument(DocumentsDocumentProblem.GONE)
        return DocumentsReadDocument(id = kept.id, name = facts.name, writable = facts.writable, lasting = kept.lasting, version = version)
    }

    override fun keep(uri: Uri, grants: Int, copy: File, mime: String, account: String?): AkanNativeKeptFile? {
        val lasting = persist(uri, grants)
        val kept = synchronized(this) {
            val owner = this.account
            if (account != null && account != owner) null
            else {
                val known = documents.firstOrNull { it.uri == uri && it.account == owner }
                Kept(known?.id ?: UUID.randomUUID().toString(), uri, mime, lasting || known?.lasting == true, owner).also(::putFirst)
            }
        }
        if (kept == null && synchronized(this) { documents.none { it.uri == uri } }) release(uri)
        return kept?.let { read(it.id, versionOf(copy.inputStream())) }
    }

    override fun read(id: String, version: String): AkanNativeKeptFile? {
        val kept = find(id) ?: return null
        val facts = factsOf(listOf(kept)).single() ?: return null
        return AkanNativeKeptFile(id, facts.name, facts.writable, kept.lasting, version)
    }

    override fun left(answer: (Map<String, Int>) -> Unit) = answer(emptyMap())

    /** What came while nobody was signed in stays for who signs in next. */
    override fun forget() {
        val theirs = synchronized(this) { documents.filter { it.account != null } }
        try {
            synchronized(this) {
                documents = documents - theirs.toSet()
                //? A full disk still deletes: a shorter list written there would leave the last person's.
                if (!list.delete() && list.exists()) throw IOException("cannot delete $list")
                if (documents.isNotEmpty()) write()
            }
        } finally {
            val kept = synchronized(this) { documents.map { it.uri }.toSet() }
            (theirs.map { it.uri }.toSet() - kept).forEach(::release)
        }
    }

    private fun setAccount(next: String?) {
        synchronized(this) {
            if (next == account && (next == null || documents.none { it.account == null })) return
            account = next
        }
        replace { all -> if (next == null) all else all.map { if (it.account == null) Kept(it.id, it.uri, it.mime, it.lasting, next) else it } }
    }

    private fun mine() = documents.filter { it.account == account }

    private fun putFirst(kept: Kept) = replace { it.startingWith(kept) }

    private fun List<Kept>.startingWith(kept: Kept) = (listOf(kept) + filter { it.id != kept.id }).take(KEPT)

    private fun replace(change: (List<Kept>) -> List<Kept>) {
        val dropped = synchronized(this) {
            val before = documents
            documents = change(before)
            write()
            before.map { it.uri } - documents.map { it.uri }.toSet()
        }
        dropped.toSet().forEach(::release)
    }

    private fun persist(uri: Uri, grants: Int): Boolean {
        if (grants and Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION == 0) return false
        return listOf(grants and READ_WRITE, Intent.FLAG_GRANT_READ_URI_PERMISSION).any { modes ->
            try {
                context.contentResolver.takePersistableUriPermission(uri, modes)
                true
            } catch (e: RuntimeException) { // SecurityException: not offered; IllegalArgumentException: no mode at all
                false
            }
        }
    }

    private fun release(uri: Uri) {
        for (held in context.contentResolver.persistedUriPermissions) if (held.uri == uri) {
            val modes = (if (held.isReadPermission) Intent.FLAG_GRANT_READ_URI_PERMISSION else 0) or (if (held.isWritePermission) Intent.FLAG_GRANT_WRITE_URI_PERMISSION else 0)
            runCatching { context.contentResolver.releasePersistableUriPermission(uri, modes) }
        }
    }

    private fun read() {
        folder.mkdirs()
        if (!list.isFile) return
        try {
            val stored = JSONObject(list.readText())
            val rows = stored.getJSONArray("documents")
            account = stored.optString("account").ifEmpty { null }
            documents = (0 until rows.length()).map(rows::getJSONObject).map {
                Kept(it.getString("id"), Uri.parse(it.getString("uri")), it.getString("mime"), true, it.optString("account").ifEmpty { null })
            }
        } catch (e: Exception) {
            Log.w(TAG, "documents: the list is unreadable, starting empty", e)
        }
    }

    /** One that ends with the app is not written down. */
    private fun write() {
        val rows = documents.filter { it.lasting }.map { JSONObject().put("id", it.id).put("uri", it.uri.toString()).put("mime", it.mime).put("account", it.account) }
        val next = File(list.path + ".next")
        next.writeText(JSONObject().put("v", 1).put("account", account).put("documents", JSONArray(rows)).toString())
        if (!next.renameTo(list)) Log.e(TAG, "documents: the list could not be written")
    }

    companion object {
        private const val TAG = "AkanNative"
        /** KEPT_DOCUMENTS of ../src/common.ts. */
        private const val KEPT = 100
        private const val ANSWERS_WITHIN_MS = 3000L
        private const val READ_WRITE = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION

        private var instance: KeptDocuments? = null

        @Synchronized
        fun of(context: Context): KeptDocuments = instance ?: KeptDocuments(context.applicationContext).also { instance = it }
    }
}
