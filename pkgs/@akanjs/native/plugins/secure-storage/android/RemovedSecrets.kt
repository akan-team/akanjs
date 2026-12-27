package com.akanjs.plugins.securestorage

import java.io.File
import java.io.RandomAccessFile

/**
 * What a full disk keeps in the file of the plain secrets. SharedPreferences writes a new file beside the old one, and
 * where that has no room it takes the old one back at the app's next start, removed secrets included.
 */
internal class RemovedSecrets(private val file: File) {
    private val left = ArrayList<String>()

    /** [write] takes [values] out of the preferences and answers whether the file followed. Worker thread. */
    fun forget(values: Collection<String>, write: () -> Boolean) {
        left += values
        if (!write()) for (kept in listOf(file, File("${file.path}.bak"))) spoil(kept)
        left.clear()
    }

    /** In place, which takes no room: a value that cannot be decrypted reads as null. */
    private fun spoil(kept: File) {
        if (!kept.exists()) return
        RandomAccessFile(kept, "rw").use { out ->
            val text = String(ByteArray(out.length().toInt()).also(out::readFully), Charsets.ISO_8859_1)
            for (value in left) {
                val at = text.indexOf(value)
                if (at < 0) continue
                out.seek(at.toLong())
                out.write(ByteArray(value.length) { '0'.code.toByte() })
            }
            out.fd.sync()
        }
    }
}
