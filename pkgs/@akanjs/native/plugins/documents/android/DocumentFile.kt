package com.akanjs.plugins.documents

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.os.Process
import android.provider.DocumentsContract
import android.provider.OpenableColumns
import android.system.ErrnoException
import android.system.OsConstants
import java.io.File
import java.io.FileNotFoundException
import java.io.InputStream
import java.security.MessageDigest

/** What a provider says of a file now. */
internal class Facts(val name: String, val writable: Boolean)

/** A provider's times are often missing, or another one once a cloud has the file, so the content itself is compared. */
internal fun versionOf(content: InputStream): String {
    val digest = MessageDigest.getInstance("SHA-256")
    content.use {
        val buffer = ByteArray(64 * 1024)
        generateSequence { it.read(buffer).takeIf { read -> read >= 0 } }.forEach { read -> digest.update(buffer, 0, read) }
    }
    return digest.digest().take(16).joinToString("") { "%02x".format(it) }
}

internal fun isFull(error: Throwable): Boolean = generateSequence(error) { it.cause }.any {
    it is ErrnoException && (it.errno == OsConstants.ENOSPC || it.errno == OsConstants.EDQUOT || it.errno == OsConstants.EFBIG)
}

/** A file behind another app's content:// address. */
internal class DocumentFile(private val context: Context, val uri: Uri) : InPlace.Target {
    private val resolver = context.contentResolver
    override val address = uri.toString()

    /** null: it is gone, or the app has no right to it any more. A provider throws whatever it likes for either. */
    fun facts(): Facts? = try {
        val isDocument = DocumentsContract.isDocumentUri(context, uri)
        val columns = arrayOf(OpenableColumns.DISPLAY_NAME) + if (isDocument) arrayOf(DocumentsContract.Document.COLUMN_FLAGS) else emptyArray()
        resolver.query(uri, columns, null, null, null)?.use { row ->
            if (!row.moveToFirst()) return@use null
            val takes = !isDocument || row.getInt(1) and DocumentsContract.Document.FLAG_SUPPORTS_WRITE != 0
            Facts(cleanName(row.getString(0) ?: uri.lastPathSegment ?: "file"), takes && mayWrite())
        }
    } catch (e: Exception) {
        null
    }

    override fun open(): InputStream = try {
        resolver.openInputStream(uri)
    } catch (e: Exception) {
        val isGone = e is FileNotFoundException || e is SecurityException || e is IllegalArgumentException
        throw NoDocument(if (isGone) DocumentsDocumentProblem.GONE else DocumentsDocumentProblem.REFUSED)
    } ?: throw NoDocument(DocumentsDocumentProblem.GONE)

    override fun write(content: File) {
        // "w" alone leaves the end of a longer old content on some providers.
        val file = resolver.openFileDescriptor(uri, "wt") ?: throw FileNotFoundException(address)
        ParcelFileDescriptor.AutoCloseOutputStream(file).use { output ->
            content.inputStream().use { it.copyTo(output) }
            runCatching { file.fileDescriptor.sync() } // a pipe has none
            if (file.canDetectErrors()) file.checkError()
        }
    }

    private fun mayWrite() =
        context.checkUriPermission(uri, Process.myPid(), Process.myUid(), Intent.FLAG_GRANT_WRITE_URI_PERMISSION) == PackageManager.PERMISSION_GRANTED

    /** DISPLAY_NAME as a plain name: the last segment, no control characters. Shown only, never part of a path. */
    private fun cleanName(raw: String): String {
        val name = raw.substringAfterLast('/').filter { it >= ' ' && it != '\u007f' }.trim()
        return if (name.isEmpty() || name == "." || name == "..") "file" else name.take(255)
    }
}
