package com.akanjs.plugins.push

import android.graphics.Bitmap
import android.graphics.BitmapShader
import android.graphics.Canvas
import android.graphics.ImageDecoder
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.Shader
import java.nio.ByteBuffer
import kotlin.math.ceil

/** A sender's photo by address, as the circle a notification shows. */
internal object SenderPhoto {
    /** What Firebase gives a picture of its own: the notification waits for it, and the next message for both. */
    private const val WAIT_MS = 5_000
    private const val MAX_BYTES = 4 * 1024 * 1024
    private const val PX = 192
    private const val LONGEST_PX = PX * 8

    /** null without one in time. Not on the main thread. */
    fun load(address: String): Bitmap? =
        runCatching { PhotoDownload.bytes(address, MAX_BYTES, WAIT_MS)?.let(::circle) }.getOrNull()

    private fun circle(file: ByteArray): Bitmap {
        val square = ImageDecoder.decodeBitmap(ImageDecoder.createSource(ByteBuffer.wrap(file))) { decoder, info, _ ->
            val scale = PX.toFloat() / minOf(info.size.width, info.size.height)
            val width = ceil(info.size.width * scale).toInt()
            val height = ceil(info.size.height * scale).toInt()
            require(maxOf(width, height) <= LONGEST_PX) { "a strip, whole in memory before it is cut" }
            decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
            decoder.setTargetSize(width, height)
            val left = (width - PX) / 2
            val top = (height - PX) / 2
            decoder.crop = Rect(left, top, left + PX, top + PX)
        }
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { shader = BitmapShader(square, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP) }
        return Bitmap.createBitmap(PX, PX, Bitmap.Config.ARGB_8888).also { Canvas(it).drawCircle(PX / 2f, PX / 2f, PX / 2f, paint) }
    }
}
