package com.akanjs.plugins.documents

import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream
import java.util.UUID

/**
 * A provider has no way to put a new file in the place of the old one, so the content is written into the file itself
 * (../src/desktopInPlace.ts). The old and the new content wait in the app's folder until the write is through: a file
 * that an ended app left half written is made whole at the next start.
 */
internal class InPlace(private val folder: File) {
    interface Target {
        /** What finds the target again after a restart. */
        val address: String
        fun open(): InputStream
        fun write(content: File)
    }

    private enum class Content { SAME, TORN, OTHER }

    /** False when [isWanted] refuses the old content. Throws what [Target.write] threw, with the old content back. */
    fun write(target: Target, next: ByteArray, isWanted: (old: File) -> Boolean): Boolean {
        val waiting = File(folder, UUID.randomUUID().toString())
        val old = File(waiting, OLD)
        try {
            if (!waiting.mkdirs()) throw IOException("cannot make $waiting")
            store(File(waiting, ADDRESS)) { it.write(target.address.toByteArray()) }
            target.open().use { content -> store(old) { content.copyTo(it) } }
            if (!isWanted(old)) return false.also { waiting.deleteRecursively() }
            store(File(waiting, NEXT)) { it.write(next) }
        } catch (e: Exception) {
            waiting.deleteRecursively()
            throw e
        }
        try {
            target.write(File(waiting, NEXT))
        } catch (e: Exception) {
            File(waiting, NEXT).renameTo(File(waiting, FAILED)) // the page is told that it is not saved
            if (runCatching { putBack(target, old) }.isSuccess) waiting.deleteRecursively()
            throw e
        }
        waiting.deleteRecursively()
        return true
    }

    /** What an app that was ended did not get through, by the address of its file. */
    fun left(): List<Pair<String, File>> = folder.listFiles().orEmpty().filter { it.isDirectory }.mapNotNull { waiting ->
        val address = File(waiting, ADDRESS).takeIf { it.length() > 0 }?.readText()
        if (address == null) waiting.deleteRecursively()
        address?.let { it to waiting }
    }

    /** Throws while the file is out of reach, for seven days. */
    fun settle(waiting: File, target: Target, now: Long = System.currentTimeMillis()) {
        try {
            makeWhole(waiting, target)
        } catch (e: Exception) {
            if (now - waiting.lastModified() < KEPT_MS) throw e
        }
        waiting.deleteRecursively()
    }

    private fun makeWhole(waiting: File, target: Target) {
        val old = File(waiting, OLD)
        val next = File(waiting, NEXT)
        val failed = File(waiting, FAILED)
        if (!next.isFile && !failed.isFile || holds(target, old) == Content.SAME) return
        if (failed.isFile) {
            if (holds(target, failed) == Content.TORN || holds(target, old) == Content.TORN) target.write(old)
        } else if (holds(target, next) == Content.TORN) target.write(next)
    }

    private fun putBack(target: Target, old: File) {
        if (runCatching { holds(target, old) }.getOrNull() != Content.SAME) target.write(old)
    }

    /** TORN: a write of [content] stopped halfway. */
    private fun holds(target: Target, content: File): Content = target.open().buffered().use { now ->
        content.inputStream().buffered().use { whole ->
            var byte = now.read()
            var expected = whole.read()
            while (byte == expected && byte != END) {
                byte = now.read()
                expected = whole.read()
            }
            if (byte == expected) Content.SAME else if (byte == END) Content.TORN else Content.OTHER
        }
    }

    private fun store(file: File, write: (FileOutputStream) -> Unit) = FileOutputStream(file).use {
        write(it)
        it.fd.sync()
    }

    companion object {
        private const val ADDRESS = "address"
        private const val OLD = "old"
        private const val NEXT = "next"
        private const val FAILED = "failed"
        private const val END = -1
        private const val KEPT_MS = 7L * 24 * 60 * 60 * 1000
    }
}
