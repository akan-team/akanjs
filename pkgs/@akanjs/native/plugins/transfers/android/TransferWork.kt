package com.akanjs.plugins.transfers

import android.content.Context
import android.net.Network
import android.os.SystemClock
import android.security.NetworkSecurityPolicy
import com.akanjs.plugins.http.HttpPlugin
import com.akanjs.plugins.http.HttpUrl
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.HttpURLConnection
import java.net.URI
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import javax.net.ssl.SSLHandshakeException
import javax.net.ssl.SSLPeerUnverifiedException

/** One job's run of a transfer, on a thread of its own. */
class TransferWork(private val context: Context, val record: TransferRecord, network: Network?, private val moved: () -> Unit) {
    /** What another try would not change: a full disk, a file that is gone, a redirect out of the scope. */
    private class FinalFailure(message: String) : Exception(message)

    @Volatile private var network = network
    @Volatile private var stopped = false
    @Volatile private var connection: HttpURLConnection? = null
    private var told = 0L

    /** The system moved the job to another network: the connection on the old one is dead. It also calls for news of the same one. */
    fun moveTo(next: Network?) {
        if (next == network) return
        network = next
        drop()
    }

    fun stop() {
        stopped = true
        drop()
    }

    private fun drop() {
        val open = connection ?: return
        Thread { open.disconnect() }.start() // closing a TLS socket writes to it
    }

    /** Whether the job should come back later. */
    fun run(): Boolean {
        var idle = 0
        while (!stopped) {
            val before = record.bytes
            val sent = record.sent
            try {
                Transfers.finish(record, attempt())
                return false
            } catch (e: Exception) {
                if (stopped) break
                val hopeless = e !is IOException || e is SSLHandshakeException || e is SSLPeerUnverifiedException
                if (hopeless || System.currentTimeMillis() - record.created > PATIENCE) {
                    Transfers.finish(record, record.ended(TransfersTransferResult.FAILED, error = e.message ?: e.toString()))
                    return false
                }
                val gained = record.plan.kind == TransfersTransferKind.DOWNLOAD && record.bytes > before || record.sent > sent
                idle = if (gained) 0 else idle + 1
                if (record.state == TransfersTransferState.RUNNING) record.state = TransfersTransferState.WAITING
                if (idle == TRIES) return true
                SystemClock.sleep(1000L * idle)
            } finally {
                connection?.disconnect()
                connection = null
            }
        }
        return false
    }

    private fun attempt() = if (record.plan.kind == TransfersTransferKind.DOWNLOAD) download() else upload()

    private fun open(url: String, method: String, headers: List<Pair<String, String>>): HttpURLConnection {
        val target = URI(url).toURL()
        if (target.protocol == "http" && !NetworkSecurityPolicy.getInstance().isCleartextTrafficPermitted(target.host)) {
            throw FinalFailure("cleartext HTTP to ${target.host} is blocked by Android's network security policy: use https")
        }
        val next = (network?.openConnection(target) ?: target.openConnection()) as HttpURLConnection
        connection = next
        if (stopped) throw IOException("stopped")
        next.instanceFollowRedirects = false
        next.useCaches = false
        next.connectTimeout = 30_000
        next.readTimeout = 60_000
        next.requestMethod = method
        for ((name, value) in headers) next.setRequestProperty(name, value)
        return next
    }

    private fun get(extra: List<Pair<String, String>>): HttpURLConnection {
        var url = record.plan.url
        var hop = HttpUrl.Hop("GET", record.plan.headers, null)
        for (count in 0..HttpPlugin.MAX_REDIRECTS) {
            // Without it HttpURLConnection asks for gzip and hides the length.
            val response = open(url, "GET", hop.headers + extra + ("Accept-Encoding" to "identity"))
            val status = response.responseCode
            val location = (if (status in HttpPlugin.REDIRECTS) response.getHeaderField("Location") else null) ?: return response
            response.disconnect()
            val next = HttpUrl.redirectTarget(location, url) ?: throw FinalFailure("cannot follow the redirect from $url to $location")
            if (record.scope?.permits(mapOf("url" to next), urlFields = setOf("url")) == false) throw FinalFailure("redirect to $next is outside the app's capabilities")
            hop = HttpUrl.redirected(status, hop, url, next)
            url = next
        }
        throw FinalFailure("${record.plan.url} redirected more than ${HttpPlugin.MAX_REDIRECTS} times")
    }

    private fun download(): TransfersTransferEnd {
        val part = record.part
        val validator = record.validator
        val had = if (validator != null) part.length() else 0
        val range = if (validator != null && had > 0) listOf("Range" to "bytes=$had-", "If-Range" to validator) else emptyList()
        val response = get(range)
        val status = response.responseCode
        if (status == 416 && range.isNotEmpty()) {
            record.validator = null
            throw IOException("the server has another file by now")
        }
        if (status !in 200..299) return record.ended(TransfersTransferResult.FAILED, status)
        val goesOn = status == 206
        record.validator = response.getHeaderField("ETag")?.takeIf { !it.startsWith("W/") } ?: response.getHeaderField("Last-Modified")
        record.bytes = if (goesOn) had else 0
        val length = response.contentLengthLong
        record.total = if (length < 0) null else record.bytes + length
        record.state = TransfersTransferState.RUNNING
        record.save()
        onDisk { FileOutputStream(part, goesOn) }.use { out -> response.inputStream.use { copy(it, out, true) } }
        val total = record.total
        if (total != null && record.bytes != total) throw IOException("the connection ended early")
        record.total = record.bytes
        onDisk { put(part) }
        return record.ended(TransfersTransferResult.DONE, status)
    }

    private fun put(part: File) {
        val place = record.plan.location(context)
        if (place.isDirectory) throw IOException("${record.plan.file.path} is a folder") // an empty one would be replaced
        place.parentFile?.mkdirs()
        Files.move(part.toPath(), place.toPath(), StandardCopyOption.REPLACE_EXISTING)
    }

    private fun upload(): TransfersTransferEnd {
        val source = record.plan.location(context)
        if (!source.isFile) throw FinalFailure("${record.plan.file.path} is gone")
        val length = source.length()
        val size = record.plan.partSize
        if (size == null) {
            val (head, tail) = record.plan.formEnds(record.id, 0)
            record.total = head.size + length + tail.size
            return send(source, 0, length, head, tail, counted = true)
        }
        record.total = length
        while (true) {
            val from = record.sent * size
            record.bytes = from
            val (head, tail) = record.plan.formEnds(record.id, record.sent)
            val end = send(source, from, minOf(size, length - from), head, tail, counted = false)
            val status = end.status?.toInt() ?: 0
            if (status in EarlyAnswer.AGAIN || status >= 500) throw IOException("the server answered $status")
            if (end.result != TransfersTransferResult.DONE || from + size >= length) return end
            record.sent += 1
            record.save()
        }
    }

    /** `counted`: whether the form around the bytes counts as sent. */
    private fun send(source: File, from: Long, length: Long, head: ByteArray, tail: ByteArray, counted: Boolean): TransfersTransferEnd {
        val headers = record.plan.headers.toMutableList()
        if (record.plan.form != null) {
            headers.add("Content-Type" to "multipart/form-data; boundary=${record.id}")
        } else if (headers.none { it.first.equals("Content-Type", ignoreCase = true) }) {
            headers.add("Content-Type" to "application/octet-stream")
        }
        val request = open(record.plan.url, record.plan.method, headers)
        request.doOutput = true
        request.setFixedLengthStreamingMode(head.size + length + tail.size)
        record.bytes = from
        record.state = TransfersTransferState.RUNNING
        val status = try {
            request.outputStream.use { out ->
                out.write(head)
                onDisk { FileInputStream(source) }.use { file ->
                    onDisk { file.channel.position(from) }
                    copy(file, out, false, length)
                }
                out.write(tail)
            }
            record.bytes = if (counted) record.total ?: 0 else from + length
            tell(true)
            request.responseCode
        } catch (e: IOException) {
            val refusal = if (stopped) null else EarlyAnswer(request.url, network).refusal(record.plan.method, headers, head.size + length + tail.size)
            return record.ended(TransfersTransferResult.FAILED, refusal ?: throw e)
        }
        val answer = (if (status >= 400) request.errorStream else request.inputStream)?.use(::start).orEmpty()
        return record.ended(if (status in 200..299) TransfersTransferResult.DONE else TransfersTransferResult.FAILED, status, body = answer)
    }

    private fun copy(from: InputStream, to: OutputStream, toDisk: Boolean, most: Long = Long.MAX_VALUE) {
        val buffer = ByteArray(64 * 1024)
        var left = most
        while (left > 0) {
            val n = from.read(buffer, 0, minOf(left, buffer.size.toLong()).toInt())
            if (n < 0) break
            left -= n
            if (stopped) throw IOException("stopped")
            if (toDisk) onDisk { to.write(buffer, 0, n) } else to.write(buffer, 0, n)
            record.bytes += n
            tell(false)
        }
        if (toDisk) tell(true)
    }

    private fun start(answer: InputStream): String {
        val bytes = ByteArray(MAX_ANSWER)
        var size = 0
        while (size < bytes.size) {
            val n = answer.read(bytes, size, bytes.size - size)
            if (n < 0) break
            size += n
        }
        return String(bytes, 0, size)
    }

    private fun tell(now: Boolean) {
        val at = SystemClock.elapsedRealtime()
        if (!now && at - told < PROGRESS_EVERY) return
        told = at
        moved()
        Transfers.moved(record)
    }

    private fun <T> onDisk(work: () -> T): T = try { work() } catch (e: IOException) { throw FinalFailure(e.message ?: e.toString()) }

    private companion object {
        const val PATIENCE = 7 * 24 * 3600_000L
        const val MAX_ANSWER = 64 * 1024
        const val PROGRESS_EVERY = 250L
        const val TRIES = 3
    }
}
