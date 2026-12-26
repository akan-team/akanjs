package com.akanjs.plugins.push

import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.FutureTask
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

/** A file by address, without cookies. */
internal object PhotoDownload {
    /**
     * null when the answer is no file or holds more than [maxBytes]; throws when it is not there after [waitMs]. That is
     * one limit for all of it: a connection's own read timeout starts again with every packet.
     */
    fun bytes(address: String, maxBytes: Int, waitMs: Int): ByteArray? {
        val connection = URL(address).openConnection() as HttpURLConnection
        connection.connectTimeout = waitMs
        connection.readTimeout = waitMs
        val file = FutureTask { read(connection, maxBytes) }
        thread(isDaemon = true, name = "akan-push-photo", block = file::run)
        try {
            return file.get(waitMs.toLong(), TimeUnit.MILLISECONDS)
        } finally {
            file.cancel(true) // not connection.disconnect(), which may wait for the read it is to end
        }
    }

    private fun read(connection: HttpURLConnection, maxBytes: Int): ByteArray? {
        try {
            if (connection.responseCode != 200 || connection.contentLengthLong > maxBytes) return null
            val input = connection.inputStream
            val out = ByteArrayOutputStream()
            val chunk = ByteArray(16 * 1024)
            while (!Thread.currentThread().isInterrupted) {
                val read = input.read(chunk)
                if (read < 0) return out.toByteArray()
                out.write(chunk, 0, read)
                if (out.size() > maxBytes) return null
            }
            return null
        } finally {
            connection.disconnect()
        }
    }
}
