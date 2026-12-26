package com.akanjs.plugins.track

import android.content.Context
import android.location.Location
import com.akanjs.plugins.geolocation.Locations
import java.io.File
import java.io.IOException
import java.io.RandomAccessFile

/** The points of the last track, one line each in a file no backup takes. Main thread. */
internal class TrackStore(context: Context) {
    private val file = File(context.noBackupFilesDir, "akan-native-track.csv")
    private val state = context.getSharedPreferences("akan-native.track", Context.MODE_PRIVATE)

    init {
        cutBack()
    }

    val since: Long? get() = state.getLong("since", 0).takeIf { it > 0 }
    var count = if (file.exists()) file.useLines { it.count() } else 0
        private set
    /** How many the background page has had. */
    var handed: Int
        get() = state.getInt("handed", 0)
        set(value) = state.edit().putInt("handed", value).apply()

    init {
        // A phone set up from another one has this number, and not the points: new ones would count as handed over.
        if (handed > count) handed = count
    }

    fun begin(since: Long) {
        clear()
        state.edit().putLong("since", since).apply()
    }

    fun clear() {
        file.delete()
        count = 0
        state.edit().clear().apply()
    }

    fun add(location: Location): TrackPoint {
        val p = Locations.position(location)
        val point = TrackPoint(p.latitude, p.longitude, p.accuracy, p.altitude, p.altitudeAccuracy, p.heading, p.speed, p.timestamp)
        try {
            file.appendText(listOf(p.timestamp, p.latitude, p.longitude, p.accuracy, p.altitude, p.altitudeAccuracy, p.heading, p.speed).joinToString(",") { it?.toString() ?: "" } + "\n")
        } catch (e: IOException) {
            cutBack()
            throw e
        }
        count++
        return point
    }

    fun points(from: Int = 0, after: Double = 0.0, limit: Int): List<TrackPoint> {
        if (!file.exists()) return emptyList()
        return file.useLines { lines -> lines.drop(from).mapNotNull(::read).filter { it.timestamp > after }.take(limit).toList() }
    }

    /** Drops a line that a crash or a full disk cut short: the next point would go on in it, and both were lost. */
    private fun cutBack() {
        if (!file.exists()) return
        val whole = file.readBytes().lastIndexOf('\n'.code.toByte()) + 1L
        if (whole < file.length()) RandomAccessFile(file, "rw").use { it.setLength(whole) }
    }

    private fun read(line: String): TrackPoint? {
        val n = line.split(",").map(String::toDoubleOrNull)
        if (n.size != 8) return null
        return TrackPoint(n[1] ?: return null, n[2] ?: return null, n[3] ?: return null, n[4], n[5], n[6], n[7], n[0] ?: return null)
    }
}
