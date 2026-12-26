package com.akanjs.plugins.mediasession

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.Handler
import android.util.Base64
import android.util.Log
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/** The cover the media controls show, from a data: URL of the page or an address of another server. */
internal class MediaArtwork(private val main: Handler) {
    private val loader = Executors.newSingleThreadExecutor { Thread(it, "akan-native-artwork").apply { isDaemon = true } }
    private var source: String? = null

    /** null while it loads, and when it could not. Main thread only. */
    var bitmap: Bitmap? = null
        private set

    /** Loads [next] unless it is the one already there; [done] runs on the main thread once [bitmap] holds it. */
    fun load(next: String?, done: () -> Unit) {
        if (next == source) return
        source = next
        bitmap = null
        if (next == null) return
        loader.execute {
            val loaded = runCatching { decode(bytes(next)) }
                .onFailure { Log.w("akan-native", "media-session: the artwork ${next.take(200)} did not load: $it") }
                .getOrNull() ?: return@execute
            main.post {
                if (source != next) return@post
                bitmap = loaded
                done()
            }
        }
    }

    fun close() = loader.shutdown()

    private fun bytes(source: String): ByteArray {
        if (source.startsWith("data:")) return Base64.decode(source.substringAfter(','), Base64.DEFAULT)
        val connection = URL(source).openConnection() as HttpURLConnection
        try {
            connection.connectTimeout = TIMEOUT_MS
            connection.readTimeout = TIMEOUT_MS
            if (connection.responseCode != 200) throw IOException("HTTP ${connection.responseCode}")
            val body = ByteArrayOutputStream()
            val chunk = ByteArray(64 * 1024)
            connection.inputStream.use { input ->
                var read = input.read(chunk)
                while (read >= 0) {
                    body.write(chunk, 0, read)
                    if (body.size() > MAX_BYTES) throw IOException("larger than $MAX_BYTES bytes")
                    read = input.read(chunk)
                }
            }
            return body.toByteArray()
        } finally {
            connection.disconnect()
        }
    }

    private fun decode(bytes: ByteArray): Bitmap? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        var sample = 1
        while (maxOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= MAX_PIXELS) sample *= 2
        return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample })
            ?: throw IOException("not a picture Android reads")
    }

    private companion object {
        const val TIMEOUT_MS = 15_000
        const val MAX_BYTES = 8 * 1024 * 1024
        const val MAX_PIXELS = 512
    }
}
