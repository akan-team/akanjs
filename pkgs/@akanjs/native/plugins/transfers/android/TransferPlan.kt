package com.akanjs.plugins.transfers

import android.content.Context
import com.akanjs.plugins.http.HttpPlugin
import com.akanjs.plugins.http.HttpUrl
import java.io.File

class InvalidTransfer(message: String) : Exception(message)

/** A checked transfer (src/common.ts checkPlan has the same rules). */
class TransferPlan private constructor(
    val kind: TransfersTransferKind,
    url: String,
    val method: String,
    headers: Map<String, String>?,
    file: TransfersTransferFile,
    val form: TransfersTransferForm?,
    network: TransfersTransferNetwork?,
    val title: String?,
    private val parts: TransfersTransferParts? = null,
    val forget: Boolean = false,
) {
    constructor(args: TransfersDownloadOptions) :
        this(TransfersTransferKind.DOWNLOAD, args.url, "GET", args.headers, args.to, null, args.network, args.title)

    constructor(args: TransfersUploadOptions) :
        this(TransfersTransferKind.UPLOAD, args.url, args.method?.json ?: "POST", args.headers, args.from, args.form, args.network, args.title, args.parts, args.forget == true)

    val url: String = HttpUrl.canonical(url) ?: refuse("$url is not an http or https URL akan-native can request")
    val headers: List<Pair<String, String>> = HttpPlugin.headers(headers, ::refuse)
    val file: TransfersTransferFile = inside(file)
    val unmetered = network == TransfersTransferNetwork.UNMETERED
    /** Bytes of every part but the last; null for a file that goes in one piece. */
    val partSize: Long? = parts?.size?.toLong()

    init {
        val names = this.headers.map { it.first.lowercase() }
        if ("range" in names) refuse("header Range is set by the transfer")
        if (form != null && "content-type" in names) refuse("header Content-Type is set by the form")
        if (form?.field?.isEmpty() == true) refuse("form.field must be a text")
        if (parts != null) {
            if (form == null) refuse("parts need a form")
            if (parts.size < 1 || parts.size % 1 != 0.0) refuse("parts.size must be a number of bytes")
            if (parts.field.isEmpty()) refuse("parts.field must be a text")
        }
        if (title?.isBlank() == true) refuse("title must be a text")
    }

    /** Where the file is; the folders are the filesystem plugin's. */
    fun location(context: Context): File =
        File(if (file.base == TransfersTransferBase.DATA) context.filesDir else File(context.cacheDir, "files"), file.path)

    /** What stands before and after the file in a form, as a browser writes it. */
    fun checkParts(length: Long) {
        if (partSize != null && length > partSize * MAX_PARTS) refuse("parts of $partSize bytes make more than $MAX_PARTS parts of ${file.path}")
    }

    fun formEnds(boundary: String, index: Int): Pair<ByteArray, ByteArray> {
        val form = form ?: return ByteArray(0) to ByteArray(0)
        val name = { text: String -> text.replace("\n", "%0A").replace("\r", "%0D").replace("\"", "%22") }
        val head = StringBuilder()
        for ((key, value) in form.fields.orEmpty() + parts?.let { mapOf(it.field to "$index") }.orEmpty()) head.append("--$boundary\r\nContent-Disposition: form-data; name=\"${name(key)}\"\r\n\r\n$value\r\n")
        val fileName = form.fileName ?: file.path.substringAfterLast('/')
        val type = (form.type ?: "application/octet-stream").filter { it != '\r' && it != '\n' }
        head.append("--$boundary\r\nContent-Disposition: form-data; name=\"${name(form.field)}\"; filename=\"${name(fileName)}\"\r\nContent-Type: $type\r\n\r\n")
        return head.toString().toByteArray() to "\r\n--$boundary--\r\n".toByteArray()
    }

    private companion object {
        const val MAX_PARTS = 1000

        fun refuse(message: String): Nothing = throw InvalidTransfer(message)

        fun inside(file: TransfersTransferFile): TransfersTransferFile {
            if (file.path.startsWith("/") || '\\' in file.path || '\u0000' in file.path) refuse("path must be a path inside its base, with \"/\" between the folders")
            val parts = file.path.split('/').filter { it.isNotEmpty() && it != "." }
            if (parts.isEmpty() || ".." in parts) refuse("path must name a file inside its base (got ${file.path})")
            return file.copy(path = parts.joinToString("/"))
        }
    }
}
