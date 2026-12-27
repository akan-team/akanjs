package com.akanjs.plugins.bluetoothbackground

import java.io.File
import java.io.IOException

/** [of]: which of the device's characteristics, by its place in the list of them. [value]: base64. */
internal class KeptValue(val at: Long, val of: Int, val value: String)

/**
 * What a device sent and nobody had yet, the oldest first: `<at>,<of>,<value>` a line, after `-<lost>` once some were
 * dropped. A full file drops its oldest quarter. The same as ios/KeptValues.swift, over the same steps of
 * test/vectors/reports.json (scripts/bluetooth-background-vectors.ts).
 */
internal class KeptValues(private val file: File, private val most: Int = 1_000_000) {
    var count = 0
        private set
    /** Dropped since the last that were [taken]. */
    var lost = 0
        private set
    private var size = 0L
    /** On their way to somebody: this many lines at the start, and the number of lost ones told with them. */
    private var given = 0
    private var givenLost = 0

    init {
        val text = if (file.exists()) file.readText() else ""
        // A line that a crash or a full disk cut short: the next value would go on in it, and both were lost.
        val lines = text.split("\n").dropLast(1)
        lost = lines.firstOrNull()?.takeIf { it.startsWith("-") }?.drop(1)?.toIntOrNull() ?: 0
        if (text.isEmpty() || text.endsWith("\n")) counted(lines) else write(lines.filterNot { it.startsWith("-") })
    }

    private fun counted(lines: List<String>) {
        count = lines.count { !it.startsWith("-") }
        size = file.length()
    }

    private fun lines() = if (file.exists()) file.readLines().filterNot { it.startsWith("-") } else emptyList()

    fun add(value: KeptValue) {
        val line = "${value.at},${value.of},${value.value}\n"
        if (size + line.length > most) makeRoom()
        try {
            file.appendText(line)
            count++
            size += line.length
        } catch (_: IOException) { // the disk is full
            lost++
            write(lines().take(count))
        }
    }

    private fun makeRoom() {
        val lines = lines()
        var left = size
        var first = given
        while (first < lines.size && left > most / 4 * 3) left -= lines[first++].length + 1
        lost += first - given
        write(lines.take(given) + lines.drop(first))
    }

    /** Puts them in the file's place at once. A full disk leaves the old file: its values come twice then. */
    private fun write(lines: List<String>) {
        val all = if (lost > 0) listOf("-$lost") + lines else lines
        val next = File(file.path + ".new")
        try {
            if (all.isEmpty()) {
                file.delete()
            } else {
                next.writeText(all.joinToString("\n", postfix = "\n"))
                next.renameTo(file)
            }
        } catch (_: IOException) {
            next.delete()
        }
        counted(if (file.exists()) file.readLines() else emptyList())
    }

    /** The oldest, until they are [taken] or [refused]. */
    fun give(most: Int): List<KeptValue> {
        val lines = if (count == 0) emptyList() else lines().take(most)
        given = lines.size
        givenLost = lost
        return lines.mapNotNull(::read)
    }

    /** Whether they are gone: not from a full disk. */
    fun taken(): Boolean {
        val left = count - given
        lost -= givenLost
        if (given > 0 || givenLost > 0) write(lines().drop(given))
        refused()
        return count <= left
    }

    fun refused() {
        given = 0
        givenLost = 0
    }

    fun clear() {
        refused()
        lost = 0
        write(emptyList())
    }

    private fun read(line: String): KeptValue? {
        val (at, of, value) = line.split(",").takeIf { it.size == 3 } ?: return null
        return KeptValue(at.toLongOrNull() ?: return null, of.toIntOrNull() ?: return null, value)
    }
}
