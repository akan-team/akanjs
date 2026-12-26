package com.akanjs.plugins.incoming

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.ImageDecoder
import android.graphics.Rect
import android.graphics.drawable.Icon
import android.util.Base64
import android.util.Log
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.nio.ByteBuffer
import kotlin.math.ceil

/** The picture of a target, cut to the square the share sheet rounds. */
internal object TargetPicture {
    private const val MAX_BYTES = 4 * 1024 * 1024
    private const val WAIT_MS = 5_000
    /** A mask shows the middle 72 of an adaptive icon's 108 units. */
    private const val SHOWN = 216
    private const val WHOLE = 324
    private const val LONGEST = SHOWN * 8

    /** null for one that does not load. [file]: the one [source] names, if it names one. Not on the main thread. */
    fun load(source: String, file: File?): Icon? = try {
        Icon.createWithAdaptiveBitmap(framed(square(file?.inputStream()?.use(::bytes) ?: bytes(source))))
    } catch (e: Exception) {
        Log.w("AkanNative", "incoming: the picture of a target did not load", e)
        null
    }

    private fun bytes(source: String): ByteArray {
        if (source.startsWith("data:")) return Base64.decode(source.substringAfter(','), Base64.DEFAULT)
        val connection = URL(source).openConnection() as? HttpURLConnection ?: throw IOException("no address of a server")
        try {
            connection.connectTimeout = WAIT_MS
            connection.readTimeout = WAIT_MS
            if (connection.responseCode != 200) throw IOException("HTTP ${connection.responseCode}")
            return connection.inputStream.use(::bytes)
        } finally {
            connection.disconnect()
        }
    }

    private fun bytes(input: InputStream): ByteArray {
        val out = ByteArrayOutputStream()
        val chunk = ByteArray(16 * 1024)
        while (true) {
            val read = input.read(chunk)
            if (read < 0) return out.toByteArray()
            out.write(chunk, 0, read)
            if (out.size() > MAX_BYTES) throw IOException("larger than $MAX_BYTES bytes")
        }
    }

    private fun square(bytes: ByteArray): Bitmap =
        ImageDecoder.decodeBitmap(ImageDecoder.createSource(ByteBuffer.wrap(bytes))) { decoder, info, _ ->
            val scale = SHOWN.toFloat() / minOf(info.size.width, info.size.height)
            val width = ceil(info.size.width * scale).toInt()
            val height = ceil(info.size.height * scale).toInt()
            require(maxOf(width, height) <= LONGEST) { "a strip, whole in memory before it is cut" }
            decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
            decoder.setTargetSize(width, height)
            val left = (width - SHOWN) / 2
            val top = (height - SHOWN) / 2
            decoder.crop = Rect(left, top, left + SHOWN, top + SHOWN)
        }

    private fun framed(picture: Bitmap): Bitmap {
        val edge = (WHOLE - SHOWN) / 2f
        return Bitmap.createBitmap(WHOLE, WHOLE, Bitmap.Config.ARGB_8888).also { Canvas(it).drawBitmap(picture, edge, edge, null) }
    }
}
